import { describe, expect, test } from "vitest";

import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import { renderSnapshot } from "../postgres-schema";
import {
  conflictId,
  createSemanticEngine,
  mergeConflictId,
  objectId,
  type ColumnObject,
  type ObjectId,
  type SchemaSnapshot,
  type TableObject,
} from ".";

const tableCustomers = objectId("table_customers");
const columnEmail = objectId("column_email");
const indexEmail = objectId("index_email");

function columnAt(snapshot: SchemaSnapshot, id: ObjectId): ColumnObject {
  const object = snapshot.objects[id];
  if (object?.kind !== "column") throw new Error("Expected column fixture");
  return object;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function withColumn(
  snapshot: SchemaSnapshot,
  patch: Partial<ColumnObject>,
): SchemaSnapshot {
  return {
    formatVersion: 1,
    objects: {
      ...snapshot.objects,
      [columnEmail]: { ...columnAt(snapshot, columnEmail), ...patch },
    },
  };
}

function withoutIndex(snapshot: SchemaSnapshot, id: ObjectId): SchemaSnapshot {
  const objects = { ...snapshot.objects };
  delete objects[id];
  return { formatVersion: 1, objects };
}

const base: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    [tableCustomers]: {
      id: tableCustomers,
      kind: "table",
      namespace: "public",
      name: "customers",
      columnIds: [columnEmail],
    },
    [columnEmail]: {
      id: columnEmail,
      kind: "column",
      namespace: "public",
      name: "email",
      parentId: tableCustomers,
      dataType: "text",
      nullable: false,
      position: 0,
    },
  },
};

const renamedEmail: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    ...base.objects,
    [columnEmail]: { ...columnAt(base, columnEmail), name: "email_address" },
  },
};

const indexedEmail: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    ...base.objects,
    [indexEmail]: {
      id: indexEmail,
      kind: "index",
      namespace: "public",
      name: "customers_email_idx",
      parentId: tableCustomers,
      columnIds: [columnEmail],
      unique: false,
    },
  },
};

describe("proof-based three-way merge", () => {
  test("automatically combines a rename with an index that references the same identity", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.analyzeMerge({
      base,
      left: renamedEmail,
      right: indexedEmail,
      resolutions: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.conflicts).toEqual([]);
    expect(result.value.proposedSnapshot.objects[columnEmail]).toMatchObject({
      name: "email_address",
    });
    expect(result.value.proposedSnapshot.objects[indexEmail]).toBeDefined();
    expect(result.value.proofs).toContainEqual(
      expect.objectContaining({
        outcome: "automatic",
        objectIds: [columnEmail, indexEmail],
        rule: {
          code: "rename-with-dependent-addition",
          summary: "Both intentions can survive.",
        },
        dependencyPath: [indexEmail, columnEmail],
      }),
    );
  });

  test("does not let the signature rule hide another change to the renamed identity", () => {
    const right: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...indexedEmail.objects,
        [columnEmail]: {
          ...columnAt(indexedEmail, columnEmail),
          nullable: true,
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: renamedEmail,
      right,
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: {
            [columnEmail]: { name: "email_address", nullable: true },
            [indexEmail]: { name: "customers_email_idx" },
          },
        },
      },
    });
  });

  test("uses the one-sided, identical, and disjoint-property rules", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const oneSided = engine.analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: base,
      resolutions: [],
    });
    const identical = engine.analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: withColumn(base, { nullable: true }),
      resolutions: [],
    });
    const disjoint = engine.analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: withColumn(base, { dataType: "bigint" }),
      resolutions: [],
    });

    expect(oneSided).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { nullable: true } },
        },
        conflicts: [],
        proofs: [{ rule: { code: "one-sided-change" } }],
      },
    });
    expect(identical).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { nullable: true } },
        },
        conflicts: [],
        proofs: [{ rule: { code: "identical-two-sided-change" } }],
      },
    });
    expect(disjoint).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: {
            [columnEmail]: { nullable: true, dataType: "bigint" },
          },
        },
        conflicts: [],
        proofs: [{ rule: { code: "disjoint-property-changes" } }],
      },
    });
  });

  test("delegates existing-object property merging to its registered handler", () => {
    let calls = 0;
    const registry = {
      ...objectKindRegistry,
      column: {
        ...objectKindRegistry.column,
        merge: (baseColumn, _leftColumn, _rightColumn) => {
          calls += 1;
          return {
            object: { ...baseColumn, nullable: true, dataType: "bigint" },
            leftOnlyProperties: ["nullable"],
            rightOnlyProperties: ["dataType"],
            identicalProperties: [],
            conflictingProperties: [],
          };
        },
      },
    } satisfies ObjectKindRegistry;
    const result = createSemanticEngine(registry).analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: withColumn(base, { dataType: "bigint" }),
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: {
            [columnEmail]: { nullable: true, dataType: "bigint" },
          },
        },
      },
    });
    expect(calls).toBe(1);
  });

  test("keeps Base for incompatible property edits and supports semantic choices", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const input = {
      base,
      left: withColumn(base, { dataType: "bigint" as const }),
      right: withColumn(base, { dataType: "uuid" as const }),
      resolutions: [],
    };
    const unresolved = engine.analyzeMerge(input);
    expect(unresolved).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { dataType: "text" } },
        },
        conflicts: [
          {
            id: mergeConflictId("same-property", [columnEmail]),
            rule: { code: "same-property" },
          },
        ],
        proofs: [{ outcome: "conflict", rule: { code: "same-property" } }],
      },
    });

    const useRight = engine.analyzeMerge({
      ...input,
      resolutions: [
        {
          kind: "use-right",
          conflictId: mergeConflictId("same-property", [columnEmail]),
        },
      ],
    });
    expect(useRight).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { dataType: "uuid" } },
        },
        conflicts: [],
      },
    });
  });

  test("supports keep-base and guided operations for a competing rename", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const conflict = mergeConflictId("competing-rename", [columnEmail]);
    const input = {
      base,
      left: withColumn(base, { name: "primary_email" }),
      right: withColumn(base, { name: "login_email" }),
    };

    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [{ kind: "keep-base", conflictId: conflict }],
      }),
    ).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: { objects: { [columnEmail]: { name: "email" } } },
      },
    });
    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [
          {
            kind: "guided",
            conflictId: conflict,
            operations: [
              {
                kind: "rename-object",
                objectId: columnEmail,
                name: "contact_email",
              },
            ],
          },
        ],
      }),
    ).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: { [columnEmail]: { name: "contact_email" } },
        },
      },
    });
  });

  test("rejects stale and duplicate conflict resolutions", () => {
    const stale = conflictId("conflict|stale");
    const engine = createSemanticEngine(objectKindRegistry);
    expect(
      engine.analyzeMerge({ base, left: renamedEmail, right: base, resolutions: [
        { kind: "keep-base", conflictId: stale },
      ] }),
    ).toEqual({
      ok: false,
      problems: [
        { kind: "invalid-conflict-resolution", conflictId: stale, reason: "stale-conflict" },
      ],
    });

    const competing = mergeConflictId("competing-rename", [columnEmail]);
    expect(
      engine.analyzeMerge({
        base,
        left: withColumn(base, { name: "one" }),
        right: withColumn(base, { name: "two" }),
        resolutions: [
          { kind: "keep-base", conflictId: competing },
          { kind: "use-left", conflictId: competing },
        ],
      }),
    ).toEqual({
      ok: false,
      problems: [
        { kind: "invalid-conflict-resolution", conflictId: competing, reason: "duplicate-resolution" },
      ],
    });
  });

  test("conflicts on drop-versus-modify", () => {
    const indexBase = indexedEmail;
    const left = withoutIndex(indexBase, indexEmail);
    const right: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...indexBase.objects,
        [indexEmail]: {
          ...indexBase.objects[indexEmail]!,
          name: "customers_email_lookup_idx",
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base: indexBase,
      left,
      right,
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: { objects: { [indexEmail]: { name: "customers_email_idx" } } },
        conflicts: [{ rule: { code: "drop-versus-modify" } }],
      },
    });
  });

  test("conflicts on a drop opposed by a new dependency and shows its shortest path", () => {
    const droppingColumn: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...(base.objects[tableCustomers] as TableObject),
          columnIds: [],
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: droppingColumn,
      right: indexedEmail,
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: {
            [columnEmail]: { name: "email" },
          },
        },
        conflicts: [
          {
            objectIds: [columnEmail, indexEmail],
            rule: { code: "drop-versus-new-dependency" },
          },
        ],
        proofs: [
          expect.objectContaining({
            outcome: "conflict",
            dependencyPath: [indexEmail, columnEmail],
          }),
        ],
      },
    });
    if (result.ok) expect(result.value.proposedSnapshot.objects[indexEmail]).toBeUndefined();

    const conflict = mergeConflictId("drop-versus-new-dependency", [
      columnEmail,
      indexEmail,
    ]);
    const useLeft = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: droppingColumn,
      right: indexedEmail,
      resolutions: [{ kind: "use-left", conflictId: conflict }],
    });
    const useRight = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: droppingColumn,
      right: indexedEmail,
      resolutions: [{ kind: "use-right", conflictId: conflict }],
    });
    expect(useLeft).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: { [tableCustomers]: { columnIds: [] } },
        },
      },
    });
    if (useLeft.ok) {
      expect(useLeft.value.proposedSnapshot.objects[columnEmail]).toBeUndefined();
      expect(useLeft.value.proposedSnapshot.objects[indexEmail]).toBeUndefined();
    }
    expect(useRight).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: {
            [columnEmail]: { name: "email" },
            [indexEmail]: { name: "customers_email_idx" },
          },
        },
      },
    });
  });

  test("conflicts when independent creations claim one address", () => {
    const leftId = objectId("index_left");
    const rightId = objectId("index_right");
    const addIndex = (id: ObjectId): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        ...base.objects,
        [id]: {
          id,
          kind: "index",
          namespace: "public",
          name: "customers_email_idx",
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    });
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: addIndex(leftId),
      right: addIndex(rightId),
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [
          {
            objectIds: [leftId, rightId],
            rule: { code: "independent-creations-same-address" },
          },
        ],
      },
    });
    if (result.ok) {
      expect(result.value.proposedSnapshot.objects[leftId]).toBeUndefined();
      expect(result.value.proposedSnapshot.objects[rightId]).toBeUndefined();
    }
  });

  test("turns whole-proposal validation failures into explicit conflicts", () => {
    const leftId = objectId("index_left_invalid_combination");
    const rightId = objectId("index_right_invalid_combination");
    const withIndex = (id: ObjectId, name: string): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        ...base.objects,
        [id]: {
          id,
          kind: "index",
          namespace: "public",
          name,
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    });
    const registry = {
      ...objectKindRegistry,
      table: {
        ...objectKindRegistry.table,
        validateDependencies: (table, snapshot) => {
          const indexCount = Object.values(snapshot.objects).filter(
            (object) => object.kind === "index",
          ).length;
          return indexCount > 1
            ? [{ kind: "invalid-reference" as const, objectId: table.id, referencedId: leftId }]
            : [];
        },
      },
    } satisfies ObjectKindRegistry;
    const result = createSemanticEngine(registry).analyzeMerge({
      base,
      left: withIndex(leftId, "left_idx"),
      right: withIndex(rightId, "right_idx"),
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [{ ok: false, code: "proposed-snapshot-invalid" }],
      },
    });
  });

  test("keeps supported PostgreSQL invariants inside the proof gate", () => {
    const leftKey = objectId("primary_key_left");
    const rightKey = objectId("primary_key_right");
    const withPrimaryKey = (id: ObjectId, name: string): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        ...base.objects,
        [id]: {
          id,
          kind: "primary-key",
          namespace: "public",
          name,
          parentId: tableCustomers,
          columnIds: [columnEmail],
        },
      },
    });
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({
      base,
      left: withPrimaryKey(leftKey, "customers_left_pkey"),
      right: withPrimaryKey(rightKey, "customers_right_pkey"),
      resolutions: [],
    });
    const validationConflict = mergeConflictId("invalid-proposed-snapshot", [
      leftKey,
      rightKey,
      tableCustomers,
    ]);

    expect(unresolved).toMatchObject({
      ok: true,
      value: {
        conflicts: [
          {
            id: validationConflict,
            rule: { code: "invalid-proposed-snapshot" },
          },
        ],
        validation: [
          {
            ok: false,
            problems: [
              {
                kind: "invalid-schema-invariant",
                rule: "multiple-primary-keys",
              },
            ],
          },
        ],
      },
    });

    const resolved = engine.analyzeMerge({
      base,
      left: withPrimaryKey(leftKey, "customers_left_pkey"),
      right: withPrimaryKey(rightKey, "customers_right_pkey"),
      resolutions: [
        { kind: "keep-base", conflictId: validationConflict },
      ],
    });
    expect(resolved).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        validation: [{ ok: true }],
      },
    });
    if (resolved.ok) {
      expect(
        resolved.value.proofs.map((proof) => [
          proof.outcome,
          proof.rule.code,
        ]),
      ).toEqual([
        ["automatic", "one-sided-change"],
        ["automatic", "one-sided-change"],
        ["conflict", "invalid-proposed-snapshot"],
      ]);
    }
  });

  test("is symmetric, byte-deterministic, and detached from deeply frozen inputs", () => {
    const frozenBase = deepFreeze(structuredClone(base));
    const frozenLeft = deepFreeze(structuredClone(withColumn(base, { nullable: true })));
    const frozenRight = deepFreeze(structuredClone(withColumn(base, { dataType: "bigint" })));
    const engine = createSemanticEngine(objectKindRegistry);
    const forward = engine.analyzeMerge({
      base: frozenBase,
      left: frozenLeft,
      right: frozenRight,
      resolutions: [],
    });
    const repeated = engine.analyzeMerge({
      base: frozenBase,
      left: frozenLeft,
      right: frozenRight,
      resolutions: [],
    });
    const swapped = engine.analyzeMerge({
      base: frozenBase,
      left: frozenRight,
      right: frozenLeft,
      resolutions: [],
    });

    expect(JSON.stringify(repeated)).toBe(JSON.stringify(forward));
    expect(forward.ok && swapped.ok).toBe(true);
    if (!forward.ok || !swapped.ok) return;
    expect(swapped.value.proposedSnapshot).toEqual(forward.value.proposedSnapshot);
    expect(swapped.value.conflicts).toEqual(forward.value.conflicts);
    expect(swapped.value.proofs.map((proof) => proof.proofKey)).toEqual(
      forward.value.proofs.map((proof) => proof.proofKey),
    );
    expect(renderSnapshot(swapped.value.proposedSnapshot)).toEqual(
      renderSnapshot(forward.value.proposedSnapshot),
    );
    for (const card of forward.value.changeCards) {
      expect(
        forward.value.proofs.some(
          (proof) => proof.proofKey === card.proofKey,
        ),
      ).toBe(true);
    }
    for (const proof of forward.value.proofs) {
      expect(proof.validation).toEqual(forward.value.validation);
    }
    expect(forward.value.base).not.toBe(frozenBase);
    expect(forward.value.base.objects[columnEmail]).not.toBe(
      frozenBase.objects[columnEmail],
    );
    const mutableResult = forward.value.proposedSnapshot as {
      objects: Record<ObjectId, { name: string }>;
    };
    mutableResult.objects[columnEmail]!.name = "mutated_output";
    expect(frozenBase.objects[columnEmail]!.name).toBe("email");
  });

  test("keeps conflict identity and outcome symmetric when branch labels swap", () => {
    const forward = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: withColumn(base, { dataType: "bigint" }),
      right: withColumn(base, { dataType: "uuid" }),
      resolutions: [],
    });
    const swapped = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: withColumn(base, { dataType: "uuid" }),
      right: withColumn(base, { dataType: "bigint" }),
      resolutions: [],
    });
    expect(forward.ok && swapped.ok).toBe(true);
    if (!forward.ok || !swapped.ok) return;
    expect(swapped.value.proposedSnapshot).toEqual(forward.value.proposedSnapshot);
    expect(swapped.value.conflicts).toEqual(forward.value.conflicts);
    expect(swapped.value.proofs.map(({ leftIntent, rightIntent, ...proof }) => ({
      ...proof,
      peerIntentions: [leftIntent, rightIntent]
        .map((facts) => JSON.stringify(facts))
        .sort(),
    }))).toEqual(
      forward.value.proofs.map(({ leftIntent, rightIntent, ...proof }) => ({
        ...proof,
        peerIntentions: [leftIntent, rightIntent]
          .map((facts) => JSON.stringify(facts))
          .sort(),
      })),
    );
  });

  test("uses collision-safe stable conflict identifiers", () => {
    expect(
      mergeConflictId("same-property", [objectId("a|b"), objectId("c")]),
    ).not.toBe(
      mergeConflictId("same-property", [objectId("a"), objectId("b|c")]),
    );
    expect(mergeConflictId("same-property", [columnEmail])).toBe(
      mergeConflictId("same-property", [columnEmail]),
    );
  });
});
