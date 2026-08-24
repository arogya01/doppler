import { expect, test } from "vitest";
import {
  objectAddress,
  objectId,
  validateSchemaSnapshot,
  type DatabaseObject,
  type ObjectId,
  type SchemaSnapshot,
} from "../semantic-engine";
import { postgresSchema } from ".";

function commerceSnapshot(reverse = false): SchemaSnapshot {
  const ids = {
    customers: objectId("table_customers"),
    customerId: objectId("column_customer_id"),
    email: objectId("column_email"),
    customerPk: objectId("pk_customers"),
    customerEmailUnique: objectId("unique_customer_email"),
    orders: objectId("table_orders"),
    orderId: objectId("column_order_id"),
    orderCustomerId: objectId("column_order_customer_id"),
    orderFk: objectId("fk_order_customer"),
    orderIndex: objectId("index_order_customer"),
  } as const;
  const entries: readonly (readonly [ObjectId, DatabaseObject])[] = [
    [
      ids.customers,
      {
        id: ids.customers,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [ids.customerId, ids.email],
      },
    ],
    [ids.customerId, { id: ids.customerId, kind: "column", namespace: "public", name: "id", parentId: ids.customers, dataType: "uuid", nullable: false, position: 0 }],
    [ids.email, { id: ids.email, kind: "column", namespace: "public", name: "email", parentId: ids.customers, dataType: "text", nullable: true, position: 1 }],
    [ids.customerPk, { id: ids.customerPk, kind: "primary-key", namespace: "public", name: "customers_pkey", parentId: ids.customers, columnIds: [ids.customerId] }],
    [ids.customerEmailUnique, { id: ids.customerEmailUnique, kind: "unique-constraint", namespace: "public", name: "customers_email_key", parentId: ids.customers, columnIds: [ids.email] }],
    [ids.orders, { id: ids.orders, kind: "table", namespace: "sales", name: "orders", columnIds: [ids.orderId, ids.orderCustomerId] }],
    [ids.orderId, { id: ids.orderId, kind: "column", namespace: "sales", name: "id", parentId: ids.orders, dataType: "bigint", nullable: false, position: 0 }],
    [ids.orderCustomerId, { id: ids.orderCustomerId, kind: "column", namespace: "sales", name: "customer_id", parentId: ids.orders, dataType: "uuid", nullable: false, position: 1 }],
    [ids.orderFk, { id: ids.orderFk, kind: "foreign-key", namespace: "sales", name: "orders_customer_fkey", parentId: ids.orders, columnIds: [ids.orderCustomerId], referencedTableId: ids.customers, referencedColumnIds: [ids.customerId] }],
    [ids.orderIndex, { id: ids.orderIndex, kind: "index", namespace: "sales", name: "orders_customer_idx", parentId: ids.orders, columnIds: [ids.orderCustomerId], unique: false }],
  ];

  return {
    formatVersion: 1,
    objects: Object.fromEntries(reverse ? [...entries].reverse() : entries) as SchemaSnapshot["objects"],
  };
}

test("renders identical canonical bytes regardless of record insertion order", async () => {
  const first = postgresSchema.renderSnapshot(commerceSnapshot());
  const second = postgresSchema.renderSnapshot(commerceSnapshot(true));

  expect(first).toEqual(second);
  if (first.ok) {
    await expect(first.value).toMatchFileSnapshot("./__snapshots__/commerce-schema.sql");
  }
  expect(first).toEqual({
    ok: true,
    value: `CREATE TABLE "public"."customers" (
  "id" UUID NOT NULL,
  "email" TEXT,
  CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customers_email_key" UNIQUE ("email")
);

CREATE TABLE "sales"."orders" (
  "id" BIGINT NOT NULL,
  "customer_id" UUID NOT NULL
);

ALTER TABLE "sales"."orders"
  ADD CONSTRAINT "orders_customer_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers" ("id");

CREATE INDEX "orders_customer_idx"
  ON "sales"."orders" ("customer_id");
`,
  });
});

test("rejects an invalid raw snapshot instead of repairing it", () => {
  const invalid = commerceSnapshot();
  const customer = invalid.objects[objectId("table_customers")]!;
  const result = postgresSchema.renderSnapshot({
    ...invalid,
    objects: {
      ...invalid.objects,
      [customer.id]: { ...customer, id: objectId("wrong_registry_id") },
    },
  } as SchemaSnapshot);

  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.problems).toContainEqual({
    kind: "invalid-address",
    objectId: objectId("table_customers"),
    reason: "registry-key-mismatch",
  });
});

test("renders a large default-registry snapshot deterministically", () => {
  const objects: Record<ObjectId, DatabaseObject> = {};
  for (let tableNumber = 0; tableNumber < 250; tableNumber += 1) {
    const tableId = objectId(`table_scale_${tableNumber}`);
    const firstColumnId = objectId(`column_scale_${tableNumber}_first`);
    const secondColumnId = objectId(`column_scale_${tableNumber}_second`);
    objects[tableId] = {
      id: tableId,
      kind: "table",
      namespace: "public",
      name: `scale_${tableNumber}`,
      columnIds: [firstColumnId, secondColumnId],
    };
    objects[firstColumnId] = {
      id: firstColumnId,
      kind: "column",
      namespace: "public",
      name: "first",
      parentId: tableId,
      dataType: "integer",
      nullable: false,
      position: 0,
    };
    objects[secondColumnId] = {
      id: secondColumnId,
      kind: "column",
      namespace: "public",
      name: "second",
      parentId: tableId,
      dataType: "text",
      nullable: true,
      position: 1,
    };
  }
  const large = { formatVersion: 1, objects } satisfies SchemaSnapshot;

  const first = postgresSchema.renderSnapshot(large);
  const second = postgresSchema.renderSnapshot(large);
  expect(first).toEqual(second);
  expect(first.ok).toBe(true);
  if (first.ok) {
    expect(first.value.match(/CREATE TABLE/g)).toHaveLength(250);
  }
});

test("round-trips canonical SQL by semantic address without preserving IDs", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceSnapshot());
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;

  let next = 0;
  const imported = await postgresSchema.importSql({
    sql: rendered.value,
    nextId: () => objectId(`roundtrip-${++next}`),
  });
  expect(imported).toEqual(expect.objectContaining({ ok: true }));
  if (!imported.ok) return;

  const validatedSource = validateSchemaSnapshot(commerceSnapshot());
  expect(validatedSource.ok).toBe(true);
  if (!validatedSource.ok) return;
  const byAddress = (snapshot: typeof imported.value.snapshot) => {
    const addressFor = (id: ObjectId) => {
      const address = objectAddress(snapshot, id);
      if (!address.ok) throw new Error("Expected a valid address");
      return address.value.join(".");
    };
    return Object.values(snapshot.objects)
      .map((object) => {
        const { id: _id, ...withoutId } = object;
        const semantic = {
          ...withoutId,
          ...(object.kind === "table"
            ? { columnIds: object.columnIds.map(addressFor) }
            : {}),
          ...("parentId" in object ? { parentId: addressFor(object.parentId) } : {}),
          ...("columnIds" in object && object.kind !== "table"
            ? { columnIds: object.columnIds.map(addressFor) }
            : {}),
          ...(object.kind === "foreign-key"
            ? {
                referencedTableId: addressFor(object.referencedTableId),
                referencedColumnIds: object.referencedColumnIds.map(addressFor),
              }
            : {}),
        };
        return [addressFor(object.id), semantic] as const;
      })
      .sort(([left], [right]) => left.localeCompare(right));
  };

  expect(byAddress(imported.value.snapshot)).toEqual(
    byAddress(validatedSource.value),
  );
});
