import { describe, expect, test } from "vitest";

import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  createSemanticEngine,
  objectId,
  type ColumnObject,
  type DatabaseObject,
  type IndexObject,
  type ObjectId,
  type SchemaSnapshot,
  type TableObject,
  validateSchemaSnapshot,
} from ".";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }

  return value;
}

function reverseObjectInsertion(snapshot: SchemaSnapshot): SchemaSnapshot {
  return {
    formatVersion: 1,
    objects: Object.fromEntries(
      Object.entries(snapshot.objects).reverse(),
    ) as Record<ObjectId, DatabaseObject>,
  };
}

function tableAt(snapshot: SchemaSnapshot, objectId: ObjectId): TableObject {
  const object = snapshot.objects[objectId];
  if (object?.kind !== "table") throw new Error("Expected a table fixture");
  return object;
}

function columnAt(snapshot: SchemaSnapshot, objectId: ObjectId): ColumnObject {
  const object = snapshot.objects[objectId];
  if (object?.kind !== "column") throw new Error("Expected a column fixture");
  return object;
}

function indexAt(snapshot: SchemaSnapshot, objectId: ObjectId): IndexObject {
  const object = snapshot.objects[objectId];
  if (object?.kind !== "index") throw new Error("Expected an index fixture");
  return object;
}

const tableCustomers = objectId("table_customers");
const columnEmail = objectId("column_email");
const indexEmail = objectId("index_email");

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

const target: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    [tableCustomers]: tableAt(base, tableCustomers),
    [columnEmail]: {
      ...columnAt(base, columnEmail),
      name: "email_address",
    },
    [indexEmail]: {
      id: indexEmail,
      kind: "index",
      namespace: "public",
      name: "zz_email_idx",
      parentId: tableCustomers,
      columnIds: [columnEmail],
      unique: false,
    },
  },
};

describe("semantic snapshot comparison", () => {
  test("validates both inputs through the engine registry", () => {
    let calls = 0;
    const registry = {
      ...objectKindRegistry,
      table: {
        ...objectKindRegistry.table,
        validateProperties: (table) => {
          calls += 1;
          return [
            {
              kind: "invalid-address",
              objectId: table.id,
              reason: "duplicate-table-column",
            } as const,
          ];
        },
      },
    } satisfies ObjectKindRegistry;

    expect(createSemanticEngine(registry).compareSnapshots({ base, target }))
      .toEqual({
        ok: false,
        problems: [
          {
            kind: "invalid-address",
            objectId: tableCustomers,
            reason: "duplicate-table-column",
          },
          {
            kind: "invalid-address",
            objectId: tableCustomers,
            reason: "duplicate-table-column",
          },
        ],
      });
    expect(calls).toBe(2);
  });

  test("does not re-run registry validation while detaching valid inputs", () => {
    let calls = 0;
    const registry = {
      ...objectKindRegistry,
      table: {
        ...objectKindRegistry.table,
        validateProperties: (table) => {
          calls += 1;
          return objectKindRegistry.table.validateProperties(table);
        },
      },
    } satisfies ObjectKindRegistry;

    expect(createSemanticEngine(registry).compareSnapshots({ base, target }).ok)
      .toBe(true);
    expect(calls).toBe(2);
  });

  test("reports a rename on the same identity and a separate addition", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.compareSnapshots({ base, target });

    expect(result).toEqual({
      ok: true,
      value: {
        base,
        target,
        changes: [
          {
            kind: "renamed",
            objectId: columnEmail,
            objectKind: "column",
            from: ["public", "customers", "email"],
            to: ["public", "customers", "email_address"],
          },
          {
            kind: "added",
            objectId: indexEmail,
            objectKind: "index",
            address: ["public", "customers", "zz_email_idx"],
            target: indexAt(target, indexEmail),
          },
        ],
      },
    });
  });

  test("reports handler-owned property changes for a shared identity", () => {
    const propertyTarget: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [columnEmail]: {
          ...columnAt(base, columnEmail),
          nullable: true,
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base,
      target: propertyTarget,
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        changes: [
          {
            kind: "property-changed",
            objectId: columnEmail,
            objectKind: "column",
            property: "nullable",
            before: false,
            after: true,
          },
        ],
      },
    });
  });

  test("rejects a shared identity whose object kind changed", () => {
    const sharedId = objectId("shared_identity");
    const ownerId = objectId("table_owner");
    const kindBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [sharedId]: {
          id: sharedId,
          kind: "table",
          namespace: "public",
          name: "former_table",
          columnIds: [],
        },
        [ownerId]: {
          id: ownerId,
          kind: "table",
          namespace: "public",
          name: "owner",
          columnIds: [],
        },
      },
    };
    const kindTarget: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [sharedId]: {
          id: sharedId,
          kind: "column",
          namespace: "public",
          name: "former_table",
          parentId: ownerId,
          dataType: "text",
          nullable: false,
          position: 0,
        },
        [ownerId]: {
          ...tableAt(kindBase, ownerId),
          columnIds: [sharedId],
        },
      },
    };

    expect(
      createSemanticEngine(objectKindRegistry).compareSnapshots({
        base: kindBase,
        target: kindTarget,
      }),
    ).toEqual({
      ok: false,
      problems: [
        {
          kind: "object-identity-kind-mismatch",
          objectId: sharedId,
          baseKind: "table",
          targetKind: "column",
        },
      ],
    });
  });

  test("rejects a one-sided unsupported kind instead of reporting an addition", () => {
    const viewId = objectId("view_customer_emails");
    const unknownTarget = {
      formatVersion: 1,
      objects: {
        [viewId]: {
          id: viewId,
          kind: "view",
          namespace: "public",
          name: "customer_emails",
        },
      },
    } as unknown as SchemaSnapshot;

    expect(
      createSemanticEngine(objectKindRegistry).compareSnapshots({
        base: { formatVersion: 1, objects: {} },
        target: unknownTarget,
      }),
    ).toEqual({
      ok: false,
      problems: [{ kind: "unsupported-object-kind", objectId: viewId }],
    });
  });

  test("rejects a shared unsupported kind without dispatching a handler", () => {
    const viewId = objectId("view_customer_emails");
    const unknownSnapshot = {
      formatVersion: 1,
      objects: {
        [viewId]: {
          id: viewId,
          kind: "view",
          namespace: "public",
          name: "customer_emails",
        },
      },
    } as unknown as SchemaSnapshot;

    expect(
      createSemanticEngine(objectKindRegistry).compareSnapshots({
        base: unknownSnapshot,
        target: structuredClone(unknownSnapshot),
      }),
    ).toEqual({
      ok: false,
      problems: [
        { kind: "unsupported-object-kind", objectId: viewId },
        { kind: "unsupported-object-kind", objectId: viewId },
      ],
    });
  });

  test("does not expose snapshot arrays through added change records", () => {
    const frozenBase = deepFreeze(structuredClone(base));
    const frozenTarget = deepFreeze(structuredClone(target));
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base: frozenBase,
      target: frozenTarget,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const added = result.value.changes.find(
      (change) => change.kind === "added",
    );
    expect(added?.kind).toBe("added");
    if (added?.kind !== "added") return;

    const changedColumnIds = (added.target as IndexObject)
      .columnIds as ObjectId[];
    const snapshotColumnIds = (frozenTarget.objects[indexEmail] as IndexObject)
      .columnIds;

    expect(changedColumnIds).not.toBe(snapshotColumnIds);
    changedColumnIds.push(objectId("caller_mutation"));
    expect(snapshotColumnIds).toEqual([columnEmail]);
    expect(frozenBase).toEqual(base);
  });

  test("emits only an owner's own rename when descendant addresses change", () => {
    const renamedOwnerTarget: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [tableCustomers]: {
          ...tableAt(base, tableCustomers),
          name: "accounts",
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base,
      target: renamedOwnerTarget,
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        changes: [
          {
            kind: "renamed",
            objectId: tableCustomers,
            objectKind: "table",
            from: ["public", "customers"],
            to: ["public", "accounts"],
          },
        ],
      },
    });
  });

  test("reports an owner and every removed descendant identity", () => {
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base,
      target: { formatVersion: 1, objects: {} },
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        changes: [
          {
            kind: "removed",
            objectId: tableCustomers,
            objectKind: "table",
            address: ["public", "customers"],
          },
          {
            kind: "removed",
            objectId: columnEmail,
            objectKind: "column",
            address: ["public", "customers", "email"],
          },
        ],
      },
    });
  });

  test("keeps removal and independent creation distinct at the same address", () => {
    const oldId = objectId("table_old");
    const newId = objectId("table_new");
    const oldObject = {
      id: oldId,
      kind: "table",
      namespace: "public",
      name: "customers",
      columnIds: [],
    } as const;
    const newObject = { ...oldObject, id: newId };
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base: { formatVersion: 1, objects: { [oldId]: oldObject } },
      target: { formatVersion: 1, objects: { [newId]: newObject } },
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        changes: [
          { kind: "added", objectId: newId, target: newObject },
          { kind: "removed", objectId: oldId, base: oldObject },
        ],
      },
    });
  });

  test("rejects invalid base and target snapshots before comparison", () => {
    const invalidBaseKey = objectId("invalid_base_key");
    const invalidTargetKey = objectId("invalid_target_key");
    const declaredBaseId = objectId("declared_base_id");
    const declaredTargetId = objectId("declared_target_id");
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base: {
        formatVersion: 1,
        objects: {
          [invalidBaseKey]: {
            id: declaredBaseId,
            kind: "table",
            namespace: "public",
            name: "invalid_base",
            columnIds: [],
          },
        },
      },
      target: {
        formatVersion: 1,
        objects: {
          [invalidTargetKey]: {
            id: declaredTargetId,
            kind: "table",
            namespace: "public",
            name: "invalid_target",
            columnIds: [],
          },
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-address",
          objectId: invalidBaseKey,
          reason: "registry-key-mismatch",
        },
        {
          kind: "invalid-address",
          objectId: invalidTargetKey,
          reason: "registry-key-mismatch",
        },
      ],
    });
  });

  test("handles prototype-sensitive ObjectIds as ordinary identities", () => {
    const prototypeId = objectId("__proto__");
    const prototypeTable = {
      id: prototypeId,
      kind: "table",
      namespace: "public",
      name: "prototype_table",
      columnIds: [],
    } as const;
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base: { formatVersion: 1, objects: {} },
      target: {
        formatVersion: 1,
        objects: { [prototypeId]: prototypeTable },
      },
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        changes: [{ kind: "added", objectId: prototypeId }],
      },
    });
  });

  test("treats array order as semantic and detaches property arrays", () => {
    const columnSecond = objectId("column_second");
    const orderedBase = deepFreeze<SchemaSnapshot>({
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...tableAt(base, tableCustomers),
          columnIds: [columnEmail, columnSecond],
        },
        [columnEmail]: columnAt(base, columnEmail),
        [columnSecond]: {
          id: columnSecond,
          kind: "column",
          namespace: "public",
          name: "second",
          parentId: tableCustomers,
          dataType: "text",
          nullable: true,
          position: 1,
        },
      },
    });
    const orderedTarget = deepFreeze<SchemaSnapshot>({
      formatVersion: 1,
      objects: {
        [columnSecond]: {
          ...columnAt(orderedBase, columnSecond),
          position: 0,
        },
        [columnEmail]: {
          ...columnAt(orderedBase, columnEmail),
          position: 1,
        },
        [tableCustomers]: {
          ...tableAt(orderedBase, tableCustomers),
          columnIds: [columnSecond, columnEmail],
        },
      },
    });
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base: orderedBase,
      target: orderedTarget,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const orderChange = result.value.changes.find(
      (change) =>
        change.kind === "property-changed" &&
        change.property === "columnIds",
    );
    expect(orderChange).toEqual({
      kind: "property-changed",
      objectId: tableCustomers,
      objectKind: "table",
      property: "columnIds",
      before: [columnEmail, columnSecond],
      after: [columnSecond, columnEmail],
    });
    if (orderChange?.kind !== "property-changed") return;

    expect(orderChange.before).not.toBe(
      tableAt(orderedBase, tableCustomers).columnIds,
    );
    expect(orderChange.after).not.toBe(
      tableAt(orderedTarget, tableCustomers).columnIds,
    );
    (orderChange.after as ObjectId[]).push(objectId("caller_mutation"));
    expect(tableAt(orderedTarget, tableCustomers).columnIds).toEqual([
      columnSecond,
      columnEmail,
    ]);
  });

  test("uses exact stable ordering across reruns and record insertion order", () => {
    const orderedTarget: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [indexEmail]: indexAt(target, indexEmail),
        [columnEmail]: {
          ...columnAt(base, columnEmail),
          name: "email_address",
          dataType: "bigint",
          nullable: true,
        },
        [tableCustomers]: tableAt(base, tableCustomers),
      },
    };
    const engine = createSemanticEngine(objectKindRegistry);
    const first = engine.compareSnapshots({ base, target: orderedTarget });
    const rerun = engine.compareSnapshots({ base, target: orderedTarget });
    const reversed = engine.compareSnapshots({
      base: reverseObjectInsertion(base),
      target: reverseObjectInsertion(orderedTarget),
    });

    expect(first.ok).toBe(true);
    expect(rerun.ok).toBe(true);
    expect(reversed.ok).toBe(true);
    if (!first.ok || !rerun.ok || !reversed.ok) return;

    expect(first.value.changes).toEqual([
      {
        kind: "renamed",
        objectId: columnEmail,
        objectKind: "column",
        from: ["public", "customers", "email"],
        to: ["public", "customers", "email_address"],
      },
      {
        kind: "property-changed",
        objectId: columnEmail,
        objectKind: "column",
        property: "dataType",
        before: "text",
        after: "bigint",
      },
      {
        kind: "property-changed",
        objectId: columnEmail,
        objectKind: "column",
        property: "nullable",
        before: false,
        after: true,
      },
      {
        kind: "added",
        objectId: indexEmail,
        objectKind: "index",
        address: ["public", "customers", "zz_email_idx"],
        target: indexAt(orderedTarget, indexEmail),
      },
    ]);
    expect(rerun.value.changes).toEqual(first.value.changes);
    expect(reversed.value.changes).toEqual(first.value.changes);
  });

  test("detaches diff snapshots from caller-owned registries, objects, and arrays", () => {
    const prototypeId = objectId("__proto__");
    const mutableBase = structuredClone(base);
    const mutableTarget = structuredClone(target);
    const baseObjects = mutableBase.objects as Record<ObjectId, DatabaseObject>;
    const targetObjects = mutableTarget.objects as Record<
      ObjectId,
      DatabaseObject
    >;
    const prototypeTable: TableObject = {
      id: prototypeId,
      kind: "table",
      namespace: "public",
      name: "prototype_table",
      columnIds: [],
    };
    Object.defineProperty(baseObjects, prototypeId, {
      value: prototypeTable,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(targetObjects, prototypeId, {
      value: structuredClone(prototypeTable),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const expectedBase = structuredClone(mutableBase);
    const expectedTarget = structuredClone(mutableTarget);
    const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
      base: mutableBase,
      target: mutableTarget,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const expectedChanges = structuredClone(result.value.changes);
    expect(Object.getPrototypeOf(result.value.base.objects)).toBeNull();
    expect(Object.getPrototypeOf(result.value.target.objects)).toBeNull();
    expect(result.value.base.objects).not.toBe(mutableBase.objects);
    expect(result.value.target.objects).not.toBe(mutableTarget.objects);
    expect(result.value.base.objects[tableCustomers]).not.toBe(
      mutableBase.objects[tableCustomers],
    );
    expect(tableAt(result.value.base, tableCustomers).columnIds).not.toBe(
      tableAt(mutableBase, tableCustomers).columnIds,
    );

    const mutableBaseTable = tableAt(mutableBase, tableCustomers) as unknown as {
      name: string;
      columnIds: ObjectId[];
    };
    const mutableTargetColumn = columnAt(
      mutableTarget,
      columnEmail,
    ) as unknown as { name: string };
    const mutableTargetIndex = indexAt(
      mutableTarget,
      indexEmail,
    ) as unknown as { columnIds: ObjectId[] };

    delete baseObjects[prototypeId];
    delete targetObjects[indexEmail];
    mutableBaseTable.name = "caller_changed_table";
    mutableBaseTable.columnIds.push(objectId("caller_added_column"));
    mutableTargetColumn.name = "caller_changed_column";
    mutableTargetIndex.columnIds.push(objectId("caller_added_index_column"));

    expect(result.value.base).toEqual(expectedBase);
    expect(result.value.target).toEqual(expectedTarget);
    expect(result.value.changes).toEqual(expectedChanges);
    expect(validateSchemaSnapshot(result.value.base).ok).toBe(true);
    expect(validateSchemaSnapshot(result.value.target).ok).toBe(true);
    expect(result.value.base.objects[prototypeId]?.id).toBe(prototypeId);
    expect(result.value.target.objects[prototypeId]?.id).toBe(prototypeId);
  });
});
