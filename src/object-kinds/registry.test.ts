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
});
