import {
  branchId,
  objectId,
  projectId,
  revisionId,
  validateSchemaSnapshot,
  type Branch,
  type DatabaseObject,
  type ObjectId,
  type SchemaRevision,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import type { ProjectDocumentV1 } from "../project-workspace";

export const commerceIds = {
  customers: objectId("table_customers"),
  customerId: objectId("column_customer_id"),
  customerEmail: objectId("column_customer_email"),
  customerName: objectId("column_customer_name"),
  customersPk: objectId("pk_customers"),
  customersEmailUnique: objectId("unique_customers_email"),
  customersNameIndex: objectId("index_customers_name"),

  orders: objectId("table_orders"),
  orderId: objectId("column_order_id"),
  orderCustomerId: objectId("column_order_customer_id"),
  orderStatus: objectId("column_order_status"),
  ordersPk: objectId("pk_orders"),
  ordersCustomerFk: objectId("fk_orders_customer"),
  ordersCustomerIndex: objectId("index_orders_customer"),

  payments: objectId("table_payments"),
  paymentId: objectId("column_payment_id"),
  paymentOrderId: objectId("column_payment_order_id"),
  paymentReference: objectId("column_payment_reference"),
  paymentAmountCents: objectId("column_payment_amount_cents"),
  paymentsPk: objectId("pk_payments"),
  paymentsReferenceUnique: objectId("unique_payments_reference"),
  paymentsOrderFk: objectId("fk_payments_order"),
  paymentsOrderIndex: objectId("index_payments_order"),
} as const;

const objects: readonly (readonly [ObjectId, DatabaseObject])[] = [
  [commerceIds.customers, { id: commerceIds.customers, kind: "table", namespace: "public", name: "customers", columnIds: [commerceIds.customerId, commerceIds.customerEmail, commerceIds.customerName] }],
  [commerceIds.customerId, { id: commerceIds.customerId, kind: "column", namespace: "public", name: "id", parentId: commerceIds.customers, dataType: "uuid", nullable: false, position: 0 }],
  [commerceIds.customerEmail, { id: commerceIds.customerEmail, kind: "column", namespace: "public", name: "email", parentId: commerceIds.customers, dataType: "text", nullable: false, position: 1 }],
  [commerceIds.customerName, { id: commerceIds.customerName, kind: "column", namespace: "public", name: "name", parentId: commerceIds.customers, dataType: "text", nullable: false, position: 2 }],
  [commerceIds.customersPk, { id: commerceIds.customersPk, kind: "primary-key", namespace: "public", name: "customers_pkey", parentId: commerceIds.customers, columnIds: [commerceIds.customerId] }],
  [commerceIds.customersEmailUnique, { id: commerceIds.customersEmailUnique, kind: "unique-constraint", namespace: "public", name: "customers_email_key", parentId: commerceIds.customers, columnIds: [commerceIds.customerEmail] }],
  [commerceIds.customersNameIndex, { id: commerceIds.customersNameIndex, kind: "index", namespace: "public", name: "customers_name_idx", parentId: commerceIds.customers, columnIds: [commerceIds.customerName], unique: false }],

  [commerceIds.orders, { id: commerceIds.orders, kind: "table", namespace: "public", name: "orders", columnIds: [commerceIds.orderId, commerceIds.orderCustomerId, commerceIds.orderStatus] }],
  [commerceIds.orderId, { id: commerceIds.orderId, kind: "column", namespace: "public", name: "id", parentId: commerceIds.orders, dataType: "bigint", nullable: false, position: 0 }],
  [commerceIds.orderCustomerId, { id: commerceIds.orderCustomerId, kind: "column", namespace: "public", name: "customer_id", parentId: commerceIds.orders, dataType: "uuid", nullable: false, position: 1 }],
  [commerceIds.orderStatus, { id: commerceIds.orderStatus, kind: "column", namespace: "public", name: "status", parentId: commerceIds.orders, dataType: "text", nullable: false, position: 2 }],
  [commerceIds.ordersPk, { id: commerceIds.ordersPk, kind: "primary-key", namespace: "public", name: "orders_pkey", parentId: commerceIds.orders, columnIds: [commerceIds.orderId] }],
  [commerceIds.ordersCustomerFk, { id: commerceIds.ordersCustomerFk, kind: "foreign-key", namespace: "public", name: "orders_customer_fkey", parentId: commerceIds.orders, columnIds: [commerceIds.orderCustomerId], referencedTableId: commerceIds.customers, referencedColumnIds: [commerceIds.customerId] }],
  [commerceIds.ordersCustomerIndex, { id: commerceIds.ordersCustomerIndex, kind: "index", namespace: "public", name: "orders_customer_idx", parentId: commerceIds.orders, columnIds: [commerceIds.orderCustomerId], unique: false }],

  [commerceIds.payments, { id: commerceIds.payments, kind: "table", namespace: "public", name: "payments", columnIds: [commerceIds.paymentId, commerceIds.paymentOrderId, commerceIds.paymentReference, commerceIds.paymentAmountCents] }],
  [commerceIds.paymentId, { id: commerceIds.paymentId, kind: "column", namespace: "public", name: "id", parentId: commerceIds.payments, dataType: "bigint", nullable: false, position: 0 }],
  [commerceIds.paymentOrderId, { id: commerceIds.paymentOrderId, kind: "column", namespace: "public", name: "order_id", parentId: commerceIds.payments, dataType: "bigint", nullable: false, position: 1 }],
  [commerceIds.paymentReference, { id: commerceIds.paymentReference, kind: "column", namespace: "public", name: "transaction_reference", parentId: commerceIds.payments, dataType: "text", nullable: false, position: 2 }],
  [commerceIds.paymentAmountCents, { id: commerceIds.paymentAmountCents, kind: "column", namespace: "public", name: "amount_cents", parentId: commerceIds.payments, dataType: "bigint", nullable: false, position: 3 }],
  [commerceIds.paymentsPk, { id: commerceIds.paymentsPk, kind: "primary-key", namespace: "public", name: "payments_pkey", parentId: commerceIds.payments, columnIds: [commerceIds.paymentId] }],
  [commerceIds.paymentsReferenceUnique, { id: commerceIds.paymentsReferenceUnique, kind: "unique-constraint", namespace: "public", name: "payments_transaction_reference_key", parentId: commerceIds.payments, columnIds: [commerceIds.paymentReference] }],
  [commerceIds.paymentsOrderFk, { id: commerceIds.paymentsOrderFk, kind: "foreign-key", namespace: "public", name: "payments_order_fkey", parentId: commerceIds.payments, columnIds: [commerceIds.paymentOrderId], referencedTableId: commerceIds.orders, referencedColumnIds: [commerceIds.orderId] }],
  [commerceIds.paymentsOrderIndex, { id: commerceIds.paymentsOrderIndex, kind: "index", namespace: "public", name: "payments_order_idx", parentId: commerceIds.payments, columnIds: [commerceIds.paymentOrderId], unique: false }],
];

export const commerceSnapshot: SchemaSnapshot = {
  formatVersion: 1,
  objects: Object.fromEntries(objects) as SchemaSnapshot["objects"],
};

function validated(snapshot: SchemaSnapshot): ValidatedSchemaSnapshot {
  const result = validateSchemaSnapshot(snapshot);
  if (!result.ok) throw new Error(`Invalid commerce fixture: ${JSON.stringify(result.problems)}`);
  return result.value;
}

export const commerceValidatedSnapshot = validated(commerceSnapshot);

export const commerceProjectIds = {
  project: projectId("project_commerce_demo"),
  baseRevision: revisionId("revision_commerce_base"),
  leftRevision: revisionId("revision_checkout_remove_order_status"),
  rightRevision: revisionId("revision_reporting_add_order_status_index"),
  mainBranch: branchId("branch_main"),
  leftBranch: branchId("branch_checkout"),
  rightBranch: branchId("branch_reporting"),
} as const;

const { [commerceIds.orderStatus]: droppedOrderStatus, ...checkoutObjects } =
  commerceSnapshot.objects;
void droppedOrderStatus;

const checkoutSnapshot: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    ...checkoutObjects,
    [commerceIds.orders]: {
      ...commerceSnapshot.objects[commerceIds.orders]!,
      columnIds: [commerceIds.orderId, commerceIds.orderCustomerId],
    },
  },
};

const orderStatusIndexId = objectId("index_orders_status");
const reportingSnapshot: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    ...commerceSnapshot.objects,
    [orderStatusIndexId]: {
      id: orderStatusIndexId,
      kind: "index",
      namespace: "public",
      name: "orders_status_idx",
      parentId: commerceIds.orders,
      columnIds: [commerceIds.orderStatus],
      unique: false,
    },
  },
};

const revisions: Record<string, SchemaRevision> = {
  [commerceProjectIds.baseRevision]: {
    id: commerceProjectIds.baseRevision,
    parentIds: [],
    snapshot: commerceValidatedSnapshot,
    evidence: { kind: "import" },
    message: "Import PostgreSQL schema",
    createdAt: "2026-08-25T00:00:00.000Z",
  },
  [commerceProjectIds.leftRevision]: {
    id: commerceProjectIds.leftRevision,
    parentIds: [commerceProjectIds.baseRevision],
    snapshot: validated(checkoutSnapshot),
    evidence: { kind: "operation", operation: { kind: "remove-object", objectId: commerceIds.orderStatus } },
    message: "Remove orders.status",
    createdAt: "2026-08-25T00:01:00.000Z",
  },
  [commerceProjectIds.rightRevision]: {
    id: commerceProjectIds.rightRevision,
    parentIds: [commerceProjectIds.baseRevision],
    snapshot: validated(reportingSnapshot),
    evidence: {
      kind: "operation",
      operation: {
        kind: "add-index",
        tableId: commerceIds.orders,
        index: reportingSnapshot.objects[orderStatusIndexId] as Extract<DatabaseObject, { kind: "index" }>,
      },
    },
    message: "Add orders_status_idx",
    createdAt: "2026-08-25T00:02:00.000Z",
  },
};

const branches: Record<string, Branch> = {
  [commerceProjectIds.mainBranch]: { id: commerceProjectIds.mainBranch, name: "main", headRevisionId: commerceProjectIds.baseRevision },
  [commerceProjectIds.leftBranch]: { id: commerceProjectIds.leftBranch, name: "checkout", headRevisionId: commerceProjectIds.leftRevision },
  [commerceProjectIds.rightBranch]: { id: commerceProjectIds.rightBranch, name: "reporting", headRevisionId: commerceProjectIds.rightRevision },
};

export const commerceProjectDocument: ProjectDocumentV1 = {
  formatVersion: 1,
  id: commerceProjectIds.project,
  name: "Doppler Commerce Demo",
  createdAt: "2026-08-25T00:00:00.000Z",
  updatedAt: "2026-08-25T00:02:00.000Z",
  defaultTargetBranchId: commerceProjectIds.mainBranch,
  revisions,
  branches,
  proposals: {},
};
