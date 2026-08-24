import { expect, expectTypeOf, test } from "vitest";
import {
  branchId,
  conflictId,
  objectAddress,
  objectId,
  projectId,
  proposalId,
  revisionId,
  type DatabaseObject,
  type ForeignKeyObject,
  type ObjectId,
  type SchemaSnapshot,
  type SemanticProblem,
  type SemanticResult,
  type TableObject,
} from "./index";

test("derives a column address through its owning table", () => {
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [objectId("table_customers")]: {
        id: objectId("table_customers"),
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [objectId("column_email")],
      },
      [objectId("column_email")]: {
        id: objectId("column_email"),
        kind: "column",
        namespace: "public",
        parentId: objectId("table_customers"),
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(objectAddress(snapshot, objectId("column_email"))).toEqual({
    ok: true,
    value: ["public", "customers", "email"],
  });
});

test("derives a table address from its namespace and name", () => {
  const tableId = objectId("table_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
    },
  };

  expect(objectAddress(snapshot, tableId)).toEqual({
    ok: true,
    value: ["public", "customers"],
  });
});

test.each([
  ["objectId", objectId],
  ["revisionId", revisionId],
  ["branchId", branchId],
  ["projectId", projectId],
  ["proposalId", proposalId],
  ["conflictId", conflictId],
])("%s rejects a whitespace-only value", (_name, factory) => {
  expect(() => factory(" \t\n ")).toThrow("ID must not be empty");
});

test("derives a primary-key address through its owning table", () => {
  const primaryKeyId = objectId("primary_key_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [objectId("table_customers")]: {
        id: objectId("table_customers"),
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [primaryKeyId]: {
        id: primaryKeyId,
        kind: "primary-key",
        namespace: "public",
        parentId: objectId("table_customers"),
        name: "customers_pkey",
        columnIds: [],
      },
    },
  };

  expect(objectAddress(snapshot, primaryKeyId)).toEqual({
    ok: true,
    value: ["public", "customers", "customers_pkey"],
  });
});

test("derives a unique-constraint address through its owning table", () => {
  const constraintId = objectId("unique_customers_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [objectId("table_customers")]: {
        id: objectId("table_customers"),
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [constraintId]: {
        id: constraintId,
        kind: "unique-constraint",
        namespace: "public",
        parentId: objectId("table_customers"),
        name: "customers_email_key",
        columnIds: [objectId("column_email")],
      },
    },
  };

  expect(objectAddress(snapshot, constraintId)).toEqual({
    ok: true,
    value: ["public", "customers", "customers_email_key"],
  });
});

test("derives a foreign-key address through its owning table", () => {
  const foreignKeyId = objectId("foreign_key_orders_customer");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [objectId("table_orders")]: {
        id: objectId("table_orders"),
        kind: "table",
        namespace: "sales",
        name: "orders",
        columnIds: [],
      },
      [foreignKeyId]: {
        id: foreignKeyId,
        kind: "foreign-key",
        namespace: "sales",
        parentId: objectId("table_orders"),
        name: "orders_customer_fkey",
        columnIds: [objectId("column_customer_id")],
        referencedTableId: objectId("table_customers"),
        referencedColumnIds: [objectId("column_customer_pk")],
      },
    },
  };

  expect(objectAddress(snapshot, foreignKeyId)).toEqual({
    ok: true,
    value: ["sales", "orders", "orders_customer_fkey"],
  });
});

test("derives an index address through its owning table", () => {
  const indexId = objectId("index_customers_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [objectId("table_customers")]: {
        id: objectId("table_customers"),
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [indexId]: {
        id: indexId,
        kind: "index",
        namespace: "public",
        parentId: objectId("table_customers"),
        name: "customers_email_idx",
        columnIds: [objectId("column_email")],
        unique: false,
      },
    },
  };

  expect(objectAddress(snapshot, indexId)).toEqual({
    ok: true,
    value: ["public", "customers", "customers_email_idx"],
  });
});

test("reports a missing requested object", () => {
  const missingId = objectId("missing_object");
  const snapshot: SchemaSnapshot = { formatVersion: 1, objects: {} };

  expect(objectAddress(snapshot, missingId)).toEqual({
    ok: false,
    problems: [{ kind: "missing-object", objectId: missingId }],
  });
});

test("treats inherited prototype IDs as missing objects", () => {
  const inheritedId = objectId("toString");
  const snapshot: SchemaSnapshot = { formatVersion: 1, objects: {} };

  expect(objectAddress(snapshot, inheritedId)).toEqual({
    ok: false,
    problems: [{ kind: "missing-object", objectId: inheritedId }],
  });
});

test("rejects a registry key that does not match the stored object ID", () => {
  const registryId = objectId("table_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [registryId]: {
        id: objectId("table_accounts"),
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
    },
  };

  expect(objectAddress(snapshot, registryId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: registryId,
        reason: "registry-key-mismatch",
      },
    ],
  });
});

test("rejects a column that its owning table does not list", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(objectAddress(snapshot, columnId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-not-listed",
      },
    ],
  });
});

test("rejects an unlisted column when addressing its owning table", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(objectAddress(snapshot, tableId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-not-listed",
      },
    ],
  });
});

test("rejects a column whose position does not match its table list index", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  };

  expect(objectAddress(snapshot, columnId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-position-mismatch",
      },
    ],
  });
});

test("rejects a wrong column position when addressing the table", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  };

  expect(objectAddress(snapshot, tableId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-position-mismatch",
      },
    ],
  });
});

test("validates table-column consistency before returning an owned address", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const indexId = objectId("index_customers_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 1,
      },
      [indexId]: {
        id: indexId,
        kind: "index",
        namespace: "public",
        parentId: tableId,
        name: "customers_email_idx",
        columnIds: [columnId],
        unique: false,
      },
    },
  };

  expect(objectAddress(snapshot, indexId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-position-mismatch",
      },
    ],
  });
});

test("rejects duplicate IDs in a table column list", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId, columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(objectAddress(snapshot, tableId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: tableId,
        reason: "duplicate-table-column",
      },
    ],
  });
});

test("rejects a table column-list entry that is not a column", () => {
  const tableId = objectId("table_customers");
  const indexId = objectId("index_customers_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [indexId],
      },
      [indexId]: {
        id: indexId,
        kind: "index",
        namespace: "public",
        parentId: tableId,
        name: "customers_email_idx",
        columnIds: [],
        unique: false,
      },
    },
  };

  expect(objectAddress(snapshot, tableId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: indexId,
        reason: "listed-child-not-column",
      },
    ],
  });
});

test("rejects a listed column that belongs to a different table", () => {
  const customersId = objectId("table_customers");
  const accountsId = objectId("table_accounts");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [customersId]: {
        id: customersId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId],
      },
      [accountsId]: {
        id: accountsId,
        kind: "table",
        namespace: "public",
        name: "accounts",
        columnIds: [],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: accountsId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(objectAddress(snapshot, customersId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "listed-column-parent-mismatch",
      },
    ],
  });
});

test("rejects a table column-list entry that is not an own object", () => {
  const tableId = objectId("table_customers");
  const missingColumnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [missingColumnId],
      },
    },
  };

  expect(objectAddress(snapshot, tableId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: missingColumnId,
        reason: "listed-column-missing",
      },
    ],
  });
});

test("reports a missing owning table", () => {
  const columnId = objectId("column_email");
  const parentId = objectId("table_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(objectAddress(snapshot, columnId)).toEqual({
    ok: false,
    problems: [{ kind: "missing-object", objectId: parentId }],
  });
});

test("reports an invalid address when owner and child namespaces differ", () => {
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [objectId("table_customers")]: {
        id: objectId("table_customers"),
        kind: "table",
        namespace: "accounts",
        name: "customers",
        columnIds: [columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: objectId("table_customers"),
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(objectAddress(snapshot, columnId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "namespace-mismatch",
      },
    ],
  });
});

test("reports an invalid address when the direct owner is not a table", () => {
  const requestedId = objectId("column_email_alias");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [objectId("table_customers")]: {
        id: objectId("table_customers"),
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [objectId("column_email")]: {
        id: objectId("column_email"),
        kind: "column",
        namespace: "public",
        parentId: objectId("table_customers"),
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [requestedId]: {
        id: requestedId,
        kind: "column",
        namespace: "public",
        parentId: objectId("column_email"),
        name: "email_alias",
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  };

  expect(objectAddress(snapshot, requestedId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: requestedId,
        reason: "direct-owner-not-table",
      },
    ],
  });
});

test("reports an ownership cycle instead of walking forever", () => {
  const firstId = objectId("column_first");
  const secondId = objectId("column_second");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [firstId]: {
        id: firstId,
        kind: "column",
        namespace: "public",
        parentId: secondId,
        name: "first",
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [secondId]: {
        id: secondId,
        kind: "column",
        namespace: "public",
        parentId: firstId,
        name: "second",
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  };

  expect(objectAddress(snapshot, firstId)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: firstId,
        reason: "ownership-cycle",
      },
    ],
  });
});

test("exports readonly schema and semantic result collections", () => {
  const tableId = objectId("table_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
    },
  };
  const result = objectAddress(snapshot, tableId);

  expectTypeOf<SchemaSnapshot["objects"]>().toEqualTypeOf<
    Readonly<Record<ObjectId, DatabaseObject>>
  >();
  expectTypeOf<TableObject["columnIds"]>().toEqualTypeOf<
    readonly ObjectId[]
  >();
  expectTypeOf<ForeignKeyObject["referencedColumnIds"]>().toEqualTypeOf<
    readonly ObjectId[]
  >();
  expectTypeOf<
    Extract<SemanticResult<never>, { ok: false }>["problems"]
  >().toEqualTypeOf<readonly SemanticProblem[]>();
  expectTypeOf<ReturnType<typeof objectAddress>>().toEqualTypeOf<
    SemanticResult<readonly string[]>
  >();

  expect(result).toEqual({ ok: true, value: ["public", "customers"] });
});
