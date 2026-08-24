import { expect, test } from "vitest";
import {
  branchId,
  conflictId,
  objectAddress,
  objectId,
  projectId,
  proposalId,
  revisionId,
  type SchemaSnapshot,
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
        reason: "Object namespace must match its owning table namespace",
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
        reason: "Direct owner must be a table",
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
        reason: "Ownership cycle detected",
      },
    ],
  });
});
