import { describe, expect, expectTypeOf, test } from "vitest";

import {
  objectId,
  type DatabaseObject,
  type ForeignKeyObject,
  type SchemaSnapshot,
  type TableObject,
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

  test("rejects an ownership dependency whose target is not a table", () => {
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
    ).toEqual([
      {
        kind: "invalid-reference",
        objectId: index.id,
        referencedId: primaryKeyCustomers,
      },
    ]);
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
