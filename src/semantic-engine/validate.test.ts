import { expect, test } from "vitest";
import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  objectId,
  validateSchemaSnapshot,
  validateSchemaSnapshotWithRegistry,
  type DatabaseObject,
  type ObjectId,
  type SchemaSnapshot,
} from "./index";

function validateRaw(input: unknown) {
  return validateSchemaSnapshot(input as SchemaSnapshot);
}

test.each([
  [
    "missing format version",
    { objects: {} },
    { path: ["formatVersion"], reason: "missing-field" },
  ],
  [
    "unsupported format version",
    { formatVersion: 2, objects: {} },
    { path: ["formatVersion"], reason: "unsupported-version" },
  ],
  [
    "missing object registry",
    { formatVersion: 1 },
    { path: ["objects"], reason: "missing-field" },
  ],
  [
    "null object registry",
    { formatVersion: 1, objects: null },
    { path: ["objects"], reason: "wrong-type" },
  ],
  [
    "array object registry",
    { formatVersion: 1, objects: [] },
    { path: ["objects"], reason: "wrong-type" },
  ],
] as const)("rejects a snapshot envelope with %s", (_name, input, problem) => {
  expect(validateRaw(input)).toEqual({
    ok: false,
    problems: [{ kind: "invalid-schema-shape", ...problem }],
  });
});

test("turns hostile proxy reflection traps into deterministic shape evidence", () => {
  const hostile = new Proxy(
    { formatVersion: 1, objects: {} },
    {
      ownKeys: () => {
        throw new Error("hostile ownKeys trap");
      },
    },
  );

  expect(() => validateRaw(hostile)).not.toThrow();
  expect(validateRaw(hostile)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-shape",
        path: [],
        reason: "uninspectable-value",
      },
    ],
  });
});

test("rejects an inherited format version", () => {
  const input = Object.assign(Object.create({ formatVersion: 1 }), {
    objects: {},
  });

  expect(validateRaw(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-shape",
        path: ["formatVersion"],
        reason: "inherited-field",
      },
    ],
  });
});

test("rejects an inherited object registry", () => {
  const input = Object.assign(Object.create({ objects: {} }), {
    formatVersion: 1,
  });

  expect(validateRaw(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-shape",
        path: ["objects"],
        reason: "inherited-field",
      },
    ],
  });
});

test.each([
  ["Date", new Date(0)],
  ["Map", new Map()],
] as const)("rejects a non-plain %s object registry", (_name, objects) => {
  expect(validateRaw({ formatVersion: 1, objects })).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-shape",
        path: ["objects"],
        reason: "wrong-type",
      },
    ],
  });
});

test("rejects non-enumerable object registry entries", () => {
  const objects = {};
  Object.defineProperty(objects, "hidden_table", {
    enumerable: false,
    value: validObjects.table,
  });

  expect(validateRaw({ formatVersion: 1, objects })).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-shape",
        path: ["objects", "hidden_table"],
        reason: "wrong-type",
      },
    ],
  });
});

test("rejects symbol object registry entries", () => {
  const symbolId = Symbol("hidden_table");
  const objects = { [symbolId]: validObjects.table };

  expect(validateRaw({ formatVersion: 1, objects })).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-shape",
        path: ["objects", "Symbol(hidden_table)"],
        reason: "wrong-type",
      },
    ],
  });
});

test("rejects accessor object registry entries without invoking them", () => {
  const objects = {};
  Object.defineProperty(objects, "accessor_table", {
    enumerable: true,
    get: () => {
      throw new Error("must not invoke untrusted registry accessors");
    },
  });

  expect(validateRaw({ formatVersion: 1, objects })).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-shape",
        path: ["objects", "accessor_table"],
        reason: "wrong-type",
      },
    ],
  });
});

const ownerId = objectId("table_owner");
const columnId = objectId("column_id");

const validObjects = {
  table: {
    id: ownerId,
    kind: "table",
    namespace: "public",
    name: "owner",
    columnIds: [],
  },
  column: {
    id: columnId,
    kind: "column",
    namespace: "public",
    name: "id",
    parentId: ownerId,
    dataType: "bigint",
    nullable: false,
    position: 0,
  },
  "primary-key": {
    id: objectId("primary_key_owner"),
    kind: "primary-key",
    namespace: "public",
    name: "owner_pkey",
    parentId: ownerId,
    columnIds: [columnId],
  },
  "unique-constraint": {
    id: objectId("unique_owner_id"),
    kind: "unique-constraint",
    namespace: "public",
    name: "owner_id_key",
    parentId: ownerId,
    columnIds: [columnId],
  },
  "foreign-key": {
    id: objectId("foreign_key_owner"),
    kind: "foreign-key",
    namespace: "public",
    name: "owner_parent_fkey",
    parentId: ownerId,
    columnIds: [columnId],
    referencedTableId: ownerId,
    referencedColumnIds: [columnId],
  },
  index: {
    id: objectId("index_owner_id"),
    kind: "index",
    namespace: "public",
    name: "owner_id_idx",
    parentId: ownerId,
    columnIds: [columnId],
    unique: false,
  },
} as const satisfies Record<DatabaseObject["kind"], DatabaseObject>;

test("returns the safe object produced by a custom handler shape policy", () => {
  const id = objectId("table_custom_shape");
  const raw = { ...validObjects.table, id, name: "raw" };
  const shaped = { ...raw, name: "normalized" };
  const registry = {
    ...objectKindRegistry,
    table: {
      ...objectKindRegistry.table,
      validateShape: () => ({ ok: true, value: shaped }),
    },
  } satisfies ObjectKindRegistry;
  const snapshot = { formatVersion: 1, objects: { [id]: raw } } as const;

  const result = validateSchemaSnapshotWithRegistry(snapshot, registry);

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value).not.toBe(snapshot);
    expect(result.value.objects).not.toBe(snapshot.objects);
    expect(result.value.objects[id]).toBe(shaped);
  }
});

const malformedCases = [
  ["table", "columnIds", undefined, "missing-field"],
  ["table", "name", 7, "wrong-type"],
  ["column", "nullable", undefined, "missing-field"],
  ["column", "position", 1.5, "wrong-type"],
  ["column", "dataType", "jsonb", "unsupported-value"],
  ["primary-key", "columnIds", undefined, "missing-field"],
  ["primary-key", "parentId", 4, "wrong-type"],
  ["unique-constraint", "parentId", undefined, "missing-field"],
  ["unique-constraint", "columnIds", "column_id", "wrong-type"],
  ["foreign-key", "referencedTableId", undefined, "missing-field"],
  ["foreign-key", "referencedColumnIds", "column_id", "wrong-type"],
  ["index", "unique", undefined, "missing-field"],
  ["index", "unique", "false", "wrong-type"],
] as const;

test.each(malformedCases)(
  "rejects malformed %s.%s",
  (kind, field, replacement, reason) => {
    const object = { ...validObjects[kind] } as Record<string, unknown>;
    if (replacement === undefined) delete object[field];
    else object[field] = replacement;
    const id = object.id as ObjectId;

    expect(
      validateRaw({ formatVersion: 1, objects: { [id]: object } }),
    ).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-object-shape",
          objectId: id,
          path: [field],
          reason,
        },
      ],
    });
  },
);

test("rejects an inherited object-kind discriminant", () => {
  const id = objectId("table_inherited_kind");
  const object = Object.assign(Object.create({ kind: "table" }), {
    id,
    namespace: "public",
    name: "inherited_kind",
    columnIds: [],
  });

  expect(validateRaw({ formatVersion: 1, objects: { [id]: object } })).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-object-shape",
        objectId: id,
        path: ["kind"],
        reason: "inherited-field",
      },
    ],
  });
});

test("rejects a non-string object-kind discriminant", () => {
  const id = objectId("table_numeric_kind");
  const object = { ...validObjects.table, id, kind: 3 };

  expect(validateRaw({ formatVersion: 1, objects: { [id]: object } })).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-object-shape",
        objectId: id,
        path: ["kind"],
        reason: "wrong-type",
      },
    ],
  });
});

test("rejects unknown persisted fields", () => {
  const object = { ...validObjects.table, silentlyTrusted: true };

  expect(
    validateRaw({ formatVersion: 1, objects: { [object.id]: object } }),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-object-shape",
        objectId: object.id,
        path: ["silentlyTrusted"],
        reason: "unknown-field",
      },
    ],
  });
});

test("rejects sparse and wrong-type ObjectId arrays", () => {
  const sparse = [...validObjects.table.columnIds] as ObjectId[];
  sparse.length = 2;
  sparse[0] = columnId;
  const wrong = [columnId, 2];
  const sparseObject = { ...validObjects.table, columnIds: sparse };
  const wrongObject = {
    ...validObjects.index,
    id: objectId("index_wrong_array"),
    columnIds: wrong,
  };

  expect(
    validateRaw({
      formatVersion: 1,
      objects: {
        [sparseObject.id]: sparseObject,
        [wrongObject.id]: wrongObject,
      },
    }),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-object-shape",
        objectId: wrongObject.id,
        path: ["columnIds", 1],
        reason: "wrong-type",
      },
      {
        kind: "invalid-object-shape",
        objectId: sparseObject.id,
        path: ["columnIds", 1],
        reason: "sparse-array-element",
      },
    ],
  });
});
