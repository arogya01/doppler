import { describe, expect, expectTypeOf, test } from "vitest";

import {
  objectId,
  type ColumnObject,
  type DatabaseObject,
  type ForeignKeyObject,
  type IndexObject,
  type PrimaryKeyObject,
  type SchemaSnapshot,
  type TableObject,
  type UniqueConstraintObject,
} from "../semantic-engine";
import { objectKindRegistry, type ObjectKindRegistry } from "./registry";

const tableCustomers = objectId("table_customers");
const columnCustomerId = objectId("column_customer_id");
const primaryKeyCustomers = objectId("primary_key_customers");

const table: TableObject = {
  id: tableCustomers,
  kind: "table",
  namespace: "public",
  name: "customers",
  columnIds: [columnCustomerId],
};

const snapshot: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    [tableCustomers]: table,
    [columnCustomerId]: {
      id: columnCustomerId,
      kind: "column",
      namespace: "public",
      name: "id",
      parentId: tableCustomers,
      dataType: "bigint",
      nullable: false,
      position: 0,
    },
    [primaryKeyCustomers]: {
      id: primaryKeyCustomers,
      kind: "primary-key",
      namespace: "public",
      name: "customers_pkey",
      parentId: tableCustomers,
      columnIds: [columnCustomerId],
    },
  },
};

describe("object-kind registry", () => {
  test("contains exactly the six supported Database Object kinds", () => {
    expect(Object.keys(objectKindRegistry)).toEqual([
      "table",
      "column",
      "primary-key",
      "unique-constraint",
      "foreign-key",
      "index",
    ]);

    expectTypeOf(objectKindRegistry).toMatchTypeOf<ObjectKindRegistry>();
    expectTypeOf<keyof typeof objectKindRegistry>().toEqualTypeOf<
      DatabaseObject["kind"]
    >();
  });

  test("declares ownership separately from references", () => {
    expect(objectKindRegistry.table.ownedIds(table, snapshot)).toEqual([
      columnCustomerId,
      primaryKeyCustomers,
    ]);

    const foreignKey: ForeignKeyObject = {
      id: objectId("foreign_key_order_customer"),
      kind: "foreign-key",
      namespace: "public",
      name: "orders_customer_id_fkey",
      parentId: objectId("table_orders"),
      columnIds: [objectId("column_order_customer_id")],
      referencedTableId: tableCustomers,
      referencedColumnIds: [columnCustomerId],
    };

    expect(objectKindRegistry["foreign-key"].referencedIds(foreignKey)).toEqual(
      [
        objectId("column_order_customer_id"),
        tableCustomers,
        columnCustomerId,
      ],
    );
  });

  test("owns conservative and explainable identity-candidate evidence", () => {
    const oldColumn = snapshot.objects[columnCustomerId] as ColumnObject;
    const contactName: ColumnObject = {
      ...oldColumn,
      id: objectId("column_contact_name"),
      name: "contact_name",
    };
    const namedColumn: ColumnObject = { ...oldColumn, name: "name" };
    expect(
      objectKindRegistry.column.identityCandidateEvidence(
        namedColumn,
        contactName,
        snapshot,
        snapshot,
      ),
    ).toMatchObject({
      eligible: true,
      sharedNameTokens: ["name"],
      codes: [
        "same-object-kind",
        "same-owner",
        "compatible-structural-signature",
        "shared-name-token",
      ],
    });

    const unrelatedTable: TableObject = { ...table, name: "legacy" };
    const accountsTable: TableObject = {
      ...table,
      id: objectId("table_accounts"),
      name: "accounts",
    };
    expect(
      objectKindRegistry.table.identityCandidateEvidence(
        unrelatedTable,
        accountsTable,
        snapshot,
        snapshot,
      ),
    ).toMatchObject({
      eligible: false,
      sharedNameTokens: [],
    });
  });

  test("validates properties owned by the object kind", () => {
    const emptyIndex = {
      id: objectId("index_empty"),
      kind: "index",
      namespace: "public",
      name: "empty_idx",
      parentId: tableCustomers,
      columnIds: [],
      unique: false,
    } as const;

    expect(objectKindRegistry.index.validateProperties(emptyIndex)).toEqual([
      {
        kind: "invalid-address",
        objectId: emptyIndex.id,
        reason: "empty-column-reference-list",
      },
    ]);
  });

  test("compares every persisted non-header property owned by each kind", () => {
    const otherTable = objectId("table_other");
    const otherColumn = objectId("column_other");
    const changedColumnIds = [otherColumn, columnCustomerId] as const;
    const column = snapshot.objects[columnCustomerId] as ColumnObject;
    const primaryKey = snapshot.objects[primaryKeyCustomers] as PrimaryKeyObject;
    const uniqueConstraint: UniqueConstraintObject = {
      ...primaryKey,
      id: objectId("unique_customers"),
      kind: "unique-constraint",
      name: "customers_email_key",
    };
    const foreignKey: ForeignKeyObject = {
      ...primaryKey,
      id: objectId("foreign_key_customers"),
      kind: "foreign-key",
      name: "customers_parent_fkey",
      referencedTableId: tableCustomers,
      referencedColumnIds: [columnCustomerId],
    };
    const index: IndexObject = {
      ...primaryKey,
      id: objectId("index_customers"),
      kind: "index",
      name: "customers_email_idx",
      unique: false,
    };

    expect(
      objectKindRegistry.table.compareProperties(table, {
        ...table,
        id: otherTable,
        name: "renamed_header",
        namespace: "audit",
        columnIds: changedColumnIds,
      }),
    ).toEqual([
      { property: "namespace", before: "public", after: "audit" },
      {
        property: "columnIds",
        before: [columnCustomerId],
        after: changedColumnIds,
      },
    ]);
    expect(
      objectKindRegistry.column.compareProperties(column, {
        ...column,
        namespace: "audit",
        parentId: otherTable,
        dataType: "text",
        nullable: true,
        position: 2,
      }),
    ).toEqual([
      { property: "namespace", before: "public", after: "audit" },
      { property: "parentId", before: tableCustomers, after: otherTable },
      { property: "dataType", before: "bigint", after: "text" },
      { property: "nullable", before: false, after: true },
      { property: "position", before: 0, after: 2 },
    ]);
    expect(
      objectKindRegistry["primary-key"].compareProperties(primaryKey, {
        ...primaryKey,
        namespace: "audit",
        parentId: otherTable,
        columnIds: changedColumnIds,
      }),
    ).toEqual([
      { property: "namespace", before: "public", after: "audit" },
      { property: "parentId", before: tableCustomers, after: otherTable },
      {
        property: "columnIds",
        before: [columnCustomerId],
        after: changedColumnIds,
      },
    ]);
    expect(
      objectKindRegistry["unique-constraint"].compareProperties(
        uniqueConstraint,
        {
          ...uniqueConstraint,
          namespace: "audit",
          parentId: otherTable,
          columnIds: changedColumnIds,
        },
      ),
    ).toEqual([
      { property: "namespace", before: "public", after: "audit" },
      { property: "parentId", before: tableCustomers, after: otherTable },
      {
        property: "columnIds",
        before: [columnCustomerId],
        after: changedColumnIds,
      },
    ]);
    expect(
      objectKindRegistry["foreign-key"].compareProperties(foreignKey, {
        ...foreignKey,
        namespace: "audit",
        parentId: otherTable,
        columnIds: changedColumnIds,
        referencedTableId: otherTable,
        referencedColumnIds: [otherColumn],
      }),
    ).toEqual([
      { property: "namespace", before: "public", after: "audit" },
      { property: "parentId", before: tableCustomers, after: otherTable },
      {
        property: "columnIds",
        before: [columnCustomerId],
        after: changedColumnIds,
      },
      {
        property: "referencedTableId",
        before: tableCustomers,
        after: otherTable,
      },
      {
        property: "referencedColumnIds",
        before: [columnCustomerId],
        after: [otherColumn],
      },
    ]);
    expect(
      objectKindRegistry.index.compareProperties(index, {
        ...index,
        namespace: "audit",
        parentId: otherTable,
        columnIds: changedColumnIds,
        unique: true,
      }),
    ).toEqual([
      { property: "namespace", before: "public", after: "audit" },
      { property: "parentId", before: tableCustomers, after: otherTable },
      {
        property: "columnIds",
        before: [columnCustomerId],
        after: changedColumnIds,
      },
      { property: "unique", before: false, after: true },
    ]);
  });

  test("owns three-way property merge behavior and reports proof inputs", () => {
    const column = snapshot.objects[columnCustomerId] as ColumnObject;
    expect(
      objectKindRegistry.column.merge(
        column,
        { ...column, nullable: true, dataType: "text" },
        { ...column, dataType: "text", position: 1 },
      ),
    ).toEqual({
      object: { ...column, nullable: true, dataType: "text", position: 1 },
      outcome: "automatic",
      classification: "disjoint-properties",
      rule: {
        code: "disjoint-property-changes",
        summary: "The changed properties do not compete.",
      },
      leftOnlyProperties: ["nullable"],
      rightOnlyProperties: ["position"],
      identicalProperties: ["dataType"],
      conflictingProperties: [],
    });

    expect(
      objectKindRegistry.column.merge(
        column,
        { ...column, dataType: "text" },
        { ...column, dataType: "uuid" },
      ).conflictingProperties,
    ).toEqual(["dataType"]);
  });

  test("rejects a dependency whose target has the wrong kind", () => {
    const index = {
      id: objectId("index_wrong_kind"),
      kind: "index",
      namespace: "public",
      name: "customers_wrong_kind_idx",
      parentId: tableCustomers,
      columnIds: [primaryKeyCustomers],
      unique: false,
    } as const;

    expect(
      objectKindRegistry.index.validateDependencies(index, snapshot),
    ).toEqual([
      {
        kind: "invalid-reference",
        objectId: index.id,
        referencedId: primaryKeyCustomers,
      },
    ]);
  });

  test("leaves direct-owner validation to the structural boundary", () => {
    const index = {
      id: objectId("index_wrong_owner_kind"),
      kind: "index",
      namespace: "public",
      name: "wrong_owner_kind_idx",
      parentId: primaryKeyCustomers,
      columnIds: [],
      unique: false,
    } as const;

    expect(
      objectKindRegistry.index.validateDependencies(index, snapshot),
    ).toEqual([]);
  });

  test("rejects a column dependency owned by another table", () => {
    const tableOrders = objectId("table_orders");
    const columnOrderId = objectId("column_order_id");
    const crossOwnerSnapshot: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...snapshot.objects,
        [tableOrders]: {
          id: tableOrders,
          kind: "table",
          namespace: "public",
          name: "orders",
          columnIds: [columnOrderId],
        },
        [columnOrderId]: {
          id: columnOrderId,
          kind: "column",
          namespace: "public",
          name: "id",
          parentId: tableOrders,
          dataType: "bigint",
          nullable: false,
          position: 0,
        },
      },
    };
    const index = {
      id: objectId("index_wrong_owner"),
      kind: "index",
      namespace: "public",
      name: "customers_wrong_owner_idx",
      parentId: tableCustomers,
      columnIds: [columnOrderId],
      unique: false,
    } as const;

    expect(
      objectKindRegistry.index.validateDependencies(
        index,
        crossOwnerSnapshot,
      ),
    ).toEqual([
      {
        kind: "invalid-reference",
        objectId: index.id,
        referencedId: columnOrderId,
      },
    ]);
  });

  test("requires referenced foreign-key columns to belong to the referenced table", () => {
    const tableOrders = objectId("table_orders");
    const columnOrderCustomerId = objectId("column_order_customer_id");
    const foreignKeySnapshot: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...snapshot.objects,
        [tableOrders]: {
          id: tableOrders,
          kind: "table",
          namespace: "public",
          name: "orders",
          columnIds: [columnOrderCustomerId],
        },
        [columnOrderCustomerId]: {
          id: columnOrderCustomerId,
          kind: "column",
          namespace: "public",
          name: "customer_id",
          parentId: tableOrders,
          dataType: "bigint",
          nullable: false,
          position: 0,
        },
      },
    };
    const foreignKey: ForeignKeyObject = {
      id: objectId("foreign_key_wrong_referenced_owner"),
      kind: "foreign-key",
      namespace: "public",
      name: "orders_customer_id_fkey",
      parentId: tableOrders,
      columnIds: [columnOrderCustomerId],
      referencedTableId: tableCustomers,
      referencedColumnIds: [columnOrderCustomerId],
    };

    expect(
      objectKindRegistry["foreign-key"].validateDependencies(
        foreignKey,
        foreignKeySnapshot,
      ),
    ).toEqual([
      {
        kind: "invalid-reference",
        objectId: foreignKey.id,
        referencedId: columnOrderCustomerId,
      },
    ]);
  });
});
