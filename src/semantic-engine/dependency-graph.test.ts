import { expect, test } from "vitest";
import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  buildDependencyGraph,
  objectId,
  type DatabaseObject,
  type ObjectId,
  type SchemaSnapshot,
} from "./index";

function graphFixture(reverseInsertion = false): SchemaSnapshot {
  const tableId = objectId("table_users");
  const columnId = objectId("column_email");
  const indexId = objectId("index_email");
  const entries = [
    [
      tableId,
      {
        id: tableId,
        kind: "table" as const,
        namespace: "public",
        name: "users",
        columnIds: [columnId],
      },
    ],
    [
      columnId,
      {
        id: columnId,
        kind: "column" as const,
        namespace: "public",
        name: "email",
        parentId: tableId,
        dataType: "text" as const,
        nullable: false,
        position: 0,
      },
    ],
    [
      indexId,
      {
        id: indexId,
        kind: "index" as const,
        namespace: "public",
        name: "users_email_idx",
        parentId: tableId,
        columnIds: [columnId],
        unique: false,
      },
    ],
  ] as const;

  return {
    formatVersion: 1,
    objects: Object.fromEntries(
      reverseInsertion ? [...entries].reverse() : entries,
    ) as SchemaSnapshot["objects"],
  };
}

test("finds the shortest reference path from an index to its column", () => {
  const tableId = objectId("table_users");
  const columnId = objectId("column_email");
  const indexId = objectId("index_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "users",
        columnIds: [columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        name: "email",
        parentId: tableId,
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [indexId]: {
        id: indexId,
        kind: "index",
        namespace: "public",
        name: "users_email_idx",
        parentId: tableId,
        columnIds: [columnId],
        unique: false,
      },
    },
  };

  const result = buildDependencyGraph(snapshot);

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.shortestReferencePath(indexId, columnId)).toEqual([
      indexId,
      columnId,
    ]);
  }
});

test("returns an owner and all directly owned descendants", () => {
  const tableId = objectId("table_users");
  const result = buildDependencyGraph(graphFixture());

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.ownedClosure(tableId)).toEqual([
      tableId,
      objectId("column_email"),
      objectId("index_email"),
    ]);
  }
});

test("finds a dependency path from an owned object to its owner", () => {
  const indexId = objectId("index_email");
  const tableId = objectId("table_users");
  const result = buildDependencyGraph(graphFixture());

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.shortestDependencyPath(indexId, tableId)).toEqual([
      indexId,
      tableId,
    ]);
  }
});

test("orders creation prerequisites stably and removal in exact reverse", () => {
  const expected: readonly ObjectId[] = [
    objectId("table_users"),
    objectId("column_email"),
    objectId("index_email"),
  ];

  for (const snapshot of [graphFixture(), graphFixture(true)]) {
    const result = buildDependencyGraph(snapshot);

    expect(result.ok).toBe(true);
    if (!result.ok) continue;
    expect(result.value.creationOrder()).toEqual({ ok: true, value: expected });
    expect(result.value.removalOrder()).toEqual({
      ok: true,
      value: [...expected].reverse(),
    });
  }
});

test("validates through the supplied registry exactly once", () => {
  const indexId = objectId("index_email");
  let propertyCalls = 0;
  let dependencyCalls = 0;
  const registry = {
    ...objectKindRegistry,
    index: {
      ...objectKindRegistry.index,
      validateProperties: (object) => {
        propertyCalls += 1;
        return [
          {
            kind: "invalid-address",
            objectId: object.id,
            reason: "duplicate-column-reference",
          } as const,
        ];
      },
      validateDependencies: (object, snapshot) => {
        dependencyCalls += 1;
        return objectKindRegistry.index.validateDependencies(object, snapshot);
      },
    },
  } satisfies ObjectKindRegistry;

  expect(buildDependencyGraph(graphFixture(), registry)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: indexId,
        reason: "duplicate-column-reference",
      },
    ],
  });
  expect(propertyCalls).toBe(1);
  expect(dependencyCalls).toBe(1);
});

test("finds foreign-key paths to the referenced table and columns", () => {
  const users = objectId("table_users");
  const userId = objectId("column_user_id");
  const orders = objectId("table_orders");
  const orderUserId = objectId("column_order_user_id");
  const foreignKey = objectId("foreign_key_order_user");
  const provider = objectId("unique_user_id");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [users]: {
        id: users,
        kind: "table",
        namespace: "public",
        name: "users",
        columnIds: [userId],
      },
      [userId]: {
        id: userId,
        kind: "column",
        namespace: "public",
        name: "id",
        parentId: users,
        dataType: "bigint",
        nullable: false,
        position: 0,
      },
      [orders]: {
        id: orders,
        kind: "table",
        namespace: "public",
        name: "orders",
        columnIds: [orderUserId],
      },
      [orderUserId]: {
        id: orderUserId,
        kind: "column",
        namespace: "public",
        name: "user_id",
        parentId: orders,
        dataType: "bigint",
        nullable: false,
        position: 0,
      },
      [foreignKey]: {
        id: foreignKey,
        kind: "foreign-key",
        namespace: "public",
        name: "orders_user_id_fkey",
        parentId: orders,
        columnIds: [orderUserId],
        referencedTableId: users,
        referencedColumnIds: [userId],
      },
      [provider]: {
        id: provider,
        kind: "unique-constraint",
        namespace: "public",
        name: "users_id_key",
        parentId: users,
        columnIds: [userId],
      },
    },
  };
  const result = buildDependencyGraph(snapshot);

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.shortestReferencePath(foreignKey, users)).toEqual([
      foreignKey,
      users,
    ]);
    expect(result.value.shortestReferencePath(foreignKey, userId)).toEqual([
      foreignKey,
      userId,
    ]);
    expect(result.value.shortestReferencePath(foreignKey, provider)).toBeUndefined();
  }
});

function tableOnlySnapshot(
  entries: readonly (readonly [ObjectId, string])[],
): SchemaSnapshot {
  return {
    formatVersion: 1,
    objects: Object.fromEntries(
      entries.map(([id, name]) => [
        id,
        {
          id,
          kind: "table" as const,
          namespace: "public",
          name,
          columnIds: [],
        },
      ]),
    ) as SchemaSnapshot["objects"],
  };
}

test("chooses address-stable neighbors for equal-length dependency paths", () => {
  const start = objectId("table_start");
  const beta = objectId("table_z_beta");
  const gamma = objectId("table_a_gamma");
  const target = objectId("table_target");
  const snapshot = tableOnlySnapshot([
    [gamma, "gamma"],
    [target, "target"],
    [start, "start"],
    [beta, "beta"],
  ]);
  const registry = {
    ...objectKindRegistry,
    table: {
      ...objectKindRegistry.table,
      referencedIds: (table) =>
        table.id === start
          ? [gamma, beta]
          : table.id === beta || table.id === gamma
            ? [target]
            : [],
    },
  } satisfies ObjectKindRegistry;
  const result = buildDependencyGraph(snapshot, registry);

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.shortestReferencePath(start, target)).toEqual([
      start,
      beta,
      target,
    ]);
    expect(result.value.shortestDependencyPath(start, target)).toEqual([
      start,
      beta,
      target,
    ]);
  }
});

test("accepts a reference cycle for paths but rejects creation ordering", () => {
  const alpha = objectId("table_alpha");
  const beta = objectId("table_beta");
  const follower = objectId("table_follower");
  const snapshot = tableOnlySnapshot([
    [follower, "follower"],
    [beta, "beta"],
    [alpha, "alpha"],
  ]);
  const registry = {
    ...objectKindRegistry,
    table: {
      ...objectKindRegistry.table,
      referencedIds: (table) =>
        table.id === alpha ? [beta] : table.id === beta ? [alpha] : [alpha],
    },
  } satisfies ObjectKindRegistry;
  const result = buildDependencyGraph(snapshot, registry);

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.shortestReferencePath(alpha, beta)).toEqual([
      alpha,
      beta,
    ]);
    expect(result.value.creationOrder()).toEqual({
      ok: false,
      problems: [{ kind: "dependency-cycle", objectIds: [alpha, beta] }],
    });
    expect(result.value.removalOrder()).toEqual({
      ok: false,
      problems: [{ kind: "dependency-cycle", objectIds: [alpha, beta] }],
    });
  }
});

test("orders mutually referencing foreign keys after both tables and columns", () => {
  const tableA = objectId("table_a");
  const columnA = objectId("column_a_b_id");
  const foreignKeyA = objectId("foreign_key_a_b");
  const tableB = objectId("table_b");
  const columnB = objectId("column_b_a_id");
  const foreignKeyB = objectId("foreign_key_b_a");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [foreignKeyB]: {
        id: foreignKeyB,
        kind: "foreign-key",
        namespace: "public",
        name: "b_a_fkey",
        parentId: tableB,
        columnIds: [columnB],
        referencedTableId: tableA,
        referencedColumnIds: [columnA],
      },
      [tableB]: {
        id: tableB,
        kind: "table",
        namespace: "public",
        name: "b",
        columnIds: [columnB],
      },
      [columnA]: {
        id: columnA,
        kind: "column",
        namespace: "public",
        name: "b_id",
        parentId: tableA,
        dataType: "bigint",
        nullable: false,
        position: 0,
      },
      [foreignKeyA]: {
        id: foreignKeyA,
        kind: "foreign-key",
        namespace: "public",
        name: "a_b_fkey",
        parentId: tableA,
        columnIds: [columnA],
        referencedTableId: tableB,
        referencedColumnIds: [columnB],
      },
      [tableA]: {
        id: tableA,
        kind: "table",
        namespace: "public",
        name: "a",
        columnIds: [columnA],
      },
      [columnB]: {
        id: columnB,
        kind: "column",
        namespace: "public",
        name: "a_id",
        parentId: tableB,
        dataType: "bigint",
        nullable: false,
        position: 0,
      },
    },
  };
  const result = buildDependencyGraph(snapshot);
  const expected = [
    tableA,
    columnA,
    tableB,
    columnB,
    foreignKeyA,
    foreignKeyB,
  ];

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.creationOrder()).toEqual({ ok: true, value: expected });
    expect(result.value.removalOrder()).toEqual({
      ok: true,
      value: [...expected].reverse(),
    });
  }
});

test("rejects a contradictory owned-object declaration without throwing", () => {
  const tableId = objectId("table_users");
  const missingId = objectId("column_missing");
  const registry = {
    ...objectKindRegistry,
    table: {
      ...objectKindRegistry.table,
      ownedIds: () => [missingId],
    },
  } satisfies ObjectKindRegistry;

  expect(buildDependencyGraph(tableOnlySnapshot([[tableId, "users"]]), registry))
    .toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-dependency-declaration",
          objectId: tableId,
          dependencyId: missingId,
          dependencyKind: "ownership",
          reason: "missing-object",
        },
      ],
    });
});

test("rejects disagreement between reference validation and declarations", () => {
  const tableId = objectId("table_users");
  const undeclaredId = objectId("table_undeclared");
  const registry = {
    ...objectKindRegistry,
    table: {
      ...objectKindRegistry.table,
      validateDependencies: (table) =>
        table.id === tableId
          ? [
              {
                kind: "invalid-reference",
                objectId: table.id,
                referencedId: undeclaredId,
              } as const,
            ]
          : [],
    },
  } satisfies ObjectKindRegistry;

  expect(buildDependencyGraph(tableOnlySnapshot([[tableId, "users"]]), registry))
    .toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-reference",
          objectId: tableId,
          referencedId: undeclaredId,
        },
        {
          kind: "invalid-dependency-declaration",
          objectId: tableId,
          dependencyId: undeclaredId,
          dependencyKind: "reference",
          reason: "missing-declaration",
        },
      ],
    });
});

test("rejects ownership cycles before constructing a graph", () => {
  const first = objectId("column_first");
  const second = objectId("column_second");
  const result = buildDependencyGraph({
    formatVersion: 1,
    objects: {
      [first]: {
        id: first,
        kind: "column",
        namespace: "public",
        name: "first",
        parentId: second,
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [second]: {
        id: second,
        kind: "column",
        namespace: "public",
        name: "second",
        parentId: first,
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(
      result.problems.filter(
        (problem) =>
          problem.kind === "invalid-address" &&
          problem.reason === "ownership-cycle",
      ),
    ).toEqual([
      { kind: "invalid-address", objectId: first, reason: "ownership-cycle" },
      { kind: "invalid-address", objectId: second, reason: "ownership-cycle" },
    ]);
  }
});

test("treats prototype-like object identities as ordinary own keys", () => {
  const prototypeId = objectId("__proto__");
  const objects = Object.create(null) as Record<
    ObjectId,
    SchemaSnapshot["objects"][ObjectId]
  >;
  objects[prototypeId] = {
    id: prototypeId,
    kind: "table",
    namespace: "public",
    name: "prototype_table",
    columnIds: [],
  };

  const result = buildDependencyGraph({ formatVersion: 1, objects });

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.creationOrder()).toEqual({
      ok: true,
      value: [prototypeId],
    });
  }
});

test("reports a 5,000-object reference cycle without overflowing the stack", () => {
  const size = 5_100;
  const ids = Array.from({ length: size }, (_, index) =>
    objectId(`table_cycle_${index.toString().padStart(4, "0")}`),
  );
  const snapshot = tableOnlySnapshot(
    ids.map((id, index) => [id, `cycle_${index.toString().padStart(4, "0")}`]),
  );
  const nextById = new Map(
    ids.map((id, index) => [id, ids[(index + 1) % ids.length]!] as const),
  );
  const registry = {
    ...objectKindRegistry,
    table: {
      ...objectKindRegistry.table,
      ownedIds: () => [],
      referencedIds: (table) => [nextById.get(table.id)!],
    },
  } satisfies ObjectKindRegistry;
  const result = buildDependencyGraph(snapshot, registry);

  expect(result.ok).toBe(true);
  if (!result.ok) return;

  const creation = result.value.creationOrder();
  expect(creation.ok).toBe(false);
  if (!creation.ok) {
    expect(creation.problems).toHaveLength(1);
    expect(creation.problems[0]).toMatchObject({ kind: "dependency-cycle" });
    if (creation.problems[0]?.kind === "dependency-cycle") {
      expect(creation.problems[0].objectIds).toHaveLength(size);
      expect(creation.problems[0].objectIds[0]).toBe(ids[0]);
      expect(creation.problems[0].objectIds.at(-1)).toBe(ids.at(-1));
    }
  }

  expect(result.value.removalOrder()).toEqual(creation);
});

test("returns safe empty results for missing graph endpoints", () => {
  const table = objectId("table_users");
  const missing = objectId("object_missing");
  const result = buildDependencyGraph(graphFixture());

  expect(result.ok).toBe(true);
  if (!result.ok) return;

  expect(result.value.shortestReferencePath(missing, missing)).toBeUndefined();
  expect(result.value.shortestDependencyPath(missing, missing)).toBeUndefined();
  expect(result.value.shortestReferencePath(table, table)).toEqual([table]);
  expect(result.value.shortestDependencyPath(table, table)).toEqual([table]);
  expect(result.value.ownedClosure(missing)).toEqual([]);
});

test("detaches graph behavior from later caller snapshot mutations", () => {
  const first = objectId("table_z_first");
  const second = objectId("table_a_second");
  const snapshot = tableOnlySnapshot([
    [first, "alpha"],
    [second, "zeta"],
  ]);
  const result = buildDependencyGraph(snapshot);

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const creation = result.value.creationOrder();
  const removal = result.value.removalOrder();

  const mutableObjects = snapshot.objects as Record<ObjectId, DatabaseObject>;
  const mutableFirst = mutableObjects[first] as unknown as { name: string };
  const mutableSecond = mutableObjects[second] as unknown as { name: string };
  mutableFirst.name = "zulu";
  mutableSecond.name = "aardvark";
  delete mutableObjects[first];

  expect(result.value.creationOrder()).toEqual(creation);
  expect(result.value.removalOrder()).toEqual(removal);
});

test("detaches captured paths and ownership from caller-owned arrays", () => {
  const snapshot = structuredClone(graphFixture()) as SchemaSnapshot;
  const table = objectId("table_users");
  const column = objectId("column_email");
  const index = objectId("index_email");
  const result = buildDependencyGraph(snapshot);

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const mutableTable = snapshot.objects[table] as unknown as {
    columnIds: ObjectId[];
  };
  const mutableIndex = snapshot.objects[index] as unknown as {
    columnIds: ObjectId[];
  };
  mutableTable.columnIds.length = 0;
  mutableIndex.columnIds[0] = objectId("column_replaced");

  expect(result.value.ownedClosure(table)).toEqual([table, column, index]);
  expect(result.value.shortestReferencePath(index, column)).toEqual([
    index,
    column,
  ]);
  expect(result.value.shortestDependencyPath(index, table)).toEqual([
    index,
    table,
  ]);
});

test(
  "finds and orders a large acyclic dependency chain",
  () => {
    const size = 8_000;
    const ids = Array.from({ length: size }, (_, index) =>
      objectId(`table_chain_${index.toString().padStart(4, "0")}`),
    );
    const snapshot = tableOnlySnapshot(
      ids.map((id, index) => [
        id,
        `chain_${index.toString().padStart(4, "0")}`,
      ]),
    );
    const previousById = new Map(
      ids.slice(1).map((id, index) => [id, ids[index]!] as const),
    );
    const registry = {
      ...objectKindRegistry,
      table: {
        ...objectKindRegistry.table,
        ownedIds: () => [],
        referencedIds: (table) => {
          const previous = previousById.get(table.id);
          return previous ? [previous] : [];
        },
      },
    } satisfies ObjectKindRegistry;
    const result = buildDependencyGraph(snapshot, registry);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.shortestDependencyPath(ids.at(-1)!, ids[0]!)).toEqual(
      [...ids].reverse(),
    );
    expect(result.value.creationOrder()).toEqual({ ok: true, value: ids });
    expect(result.value.removalOrder()).toEqual({
      ok: true,
      value: [...ids].reverse(),
    });
  },
  20_000,
);

test(
  "orders a large independent set by canonical address",
  () => {
    const size = 5_000;
    const entries = Array.from({ length: size }, (_, index) => {
      const reverseIndex = size - index - 1;
      return [
        objectId(`table_${index.toString().padStart(4, "0")}`),
        `name_${reverseIndex.toString().padStart(4, "0")}`,
      ] as const;
    });
    const snapshot = tableOnlySnapshot(entries);
    const registry = {
      ...objectKindRegistry,
      table: { ...objectKindRegistry.table, ownedIds: () => [] },
    } satisfies ObjectKindRegistry;
    const result = buildDependencyGraph(snapshot, registry);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.creationOrder()).toEqual({
      ok: true,
      value: entries.map(([id]) => id).reverse(),
    });
  },
  20_000,
);

test("builds graph declarations exclusively from custom shaped values", () => {
  const sourceId = objectId("table_source");
  const targetId = objectId("table_target");
  const snapshot = tableOnlySnapshot([
    [sourceId, "raw_source"],
    [targetId, "target"],
  ]);
  const registry = {
    ...objectKindRegistry,
    table: {
      ...objectKindRegistry.table,
      validateShape: (objectIdValue, value) => {
        const shaped = objectKindRegistry.table.validateShape(
          objectIdValue,
          value,
        );
        return shaped.ok && objectIdValue === sourceId
          ? { ok: true as const, value: { ...shaped.value, name: "shaped" } }
          : shaped;
      },
      referencedIds: (table) =>
        table.name === "shaped" ? [targetId] : [],
    },
  } satisfies ObjectKindRegistry;

  const result = buildDependencyGraph(snapshot, registry);

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.shortestReferencePath(sourceId, targetId)).toEqual([
      sourceId,
      targetId,
    ]);
  }
});

test(
  "orders a large independent set with the default registry",
  () => {
    const size = 5_000;
    const entries = Array.from({ length: size }, (_, index) => [
      objectId(`table_default_${index.toString().padStart(4, "0")}`),
      `default_${index.toString().padStart(4, "0")}`,
    ] as const);
    const result = buildDependencyGraph(tableOnlySnapshot(entries));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.creationOrder()).toEqual({
        ok: true,
        value: entries.map(([id]) => id),
      });
    }
  },
  20_000,
);
