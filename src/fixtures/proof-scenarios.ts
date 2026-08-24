import {
  branchId,
  conflictId,
  objectId,
  revisionId,
  type AnalyzeMergeInput,
  type BranchId,
  type ConflictId,
  type ConflictResolution,
  type ObjectId,
  type RevisionId,
  type SchemaSnapshot,
} from "../semantic-engine";
import type { ImportSqlProblem } from "../postgres-schema";
import { commerceIds, commerceSnapshot } from "./commerce-project";

export interface ScenarioPins {
  readonly baseRevisionId: RevisionId;
  readonly left: {
    readonly branchId: BranchId;
    readonly branchName: string;
    readonly revisionId: RevisionId;
  };
  readonly right: {
    readonly branchId: BranchId;
    readonly branchName: string;
    readonly revisionId: RevisionId;
  };
}

export interface ExpectedProofArtifact {
  readonly proofKey: string;
  readonly outcome: "automatic" | "conflict";
  readonly status: "automatic" | "unresolved" | "resolved";
  readonly ruleCode: string;
  readonly objectIds: readonly ObjectId[];
  readonly dependencyPath: readonly ObjectId[] | null;
  readonly validationCodes: readonly string[];
  readonly resolution: ConflictResolution["kind"] | null;
}

export interface ExpectedMergeArtifact {
  readonly conflicts: readonly {
    readonly id: ConflictId;
    readonly proofKey: string;
    readonly ruleCode: string;
    readonly objectIds: readonly ObjectId[];
  }[];
  readonly proofs: readonly ExpectedProofArtifact[];
  readonly validation: readonly {
    readonly code: string;
    readonly ok: boolean;
  }[];
  readonly resolutions: readonly {
    readonly conflictId: ConflictId;
    readonly kind: ConflictResolution["kind"];
  }[];
}

export interface MergeProofScenario {
  readonly kind: "merge";
  readonly name: string;
  readonly pins: ScenarioPins;
  readonly input: AnalyzeMergeInput;
  readonly expectedUnresolved: ExpectedMergeArtifact;
  readonly resolutions?: readonly ConflictResolution[];
  readonly expectedResolved?: ExpectedMergeArtifact;
  readonly expectedSql: string;
}

export interface ImportProofScenario {
  readonly kind: "import";
  readonly name: string;
  readonly sql: string;
  readonly expectedProblems: readonly ImportSqlProblem[];
}

export type ProofScenario = MergeProofScenario | ImportProofScenario;

function replaceObject(
  snapshot: SchemaSnapshot,
  id: ObjectId,
  patch: Readonly<Record<string, unknown>>,
): SchemaSnapshot {
  return {
    formatVersion: 1,
    objects: {
      ...snapshot.objects,
      [id]: { ...snapshot.objects[id]!, ...patch },
    } as SchemaSnapshot["objects"],
  };
}

function addObject(
  snapshot: SchemaSnapshot,
  object: SchemaSnapshot["objects"][ObjectId],
): SchemaSnapshot {
  return {
    formatVersion: 1,
    objects: { ...snapshot.objects, [object.id]: object },
  };
}

function omitObjects(
  snapshot: SchemaSnapshot,
  ids: readonly ObjectId[],
): SchemaSnapshot {
  const objects = { ...snapshot.objects } as Record<ObjectId, SchemaSnapshot["objects"][ObjectId]>;
  for (const id of ids) delete objects[id];
  return { formatVersion: 1, objects };
}

function pins(slug: string, leftName: string, rightName: string): ScenarioPins {
  return {
    baseRevisionId: revisionId(`revision_${slug}_base`),
    left: {
      branchId: branchId(`branch_${slug}_left`),
      branchName: leftName,
      revisionId: revisionId(`revision_${slug}_left`),
    },
    right: {
      branchId: branchId(`branch_${slug}_right`),
      branchName: rightName,
      revisionId: revisionId(`revision_${slug}_right`),
    },
  };
}

const emailIndexId = objectId("index_customers_email");
const renamedEmail = replaceObject(commerceSnapshot, commerceIds.customerEmail, {
  name: "email_address",
});
const indexedEmail = addObject(commerceSnapshot, {
  id: emailIndexId,
  kind: "index",
  namespace: "public",
  name: "customers_email_idx",
  parentId: commerceIds.customers,
  columnIds: [commerceIds.customerEmail],
  unique: false,
});

const orderStatusIndexId = objectId("index_orders_status");
const withoutOrderStatus = replaceObject(
  omitObjects(commerceSnapshot, [commerceIds.orderStatus]),
  commerceIds.orders,
  { columnIds: [commerceIds.orderId, commerceIds.orderCustomerId] },
);
const indexedOrderStatus = addObject(commerceSnapshot, {
  id: orderStatusIndexId,
  kind: "index",
  namespace: "public",
  name: "orders_status_idx",
  parentId: commerceIds.orders,
  columnIds: [commerceIds.orderStatus],
  unique: false,
});

const leftPaymentIndexId = objectId("index_payments_amount_left");
const rightPaymentIndexId = objectId("index_payments_amount_right");
const addPaymentIndex = (id: ObjectId, columnId: ObjectId): SchemaSnapshot =>
  addObject(commerceSnapshot, {
    id,
    kind: "index",
    namespace: "public",
    name: "payments_lookup_idx",
    parentId: commerceIds.payments,
    columnIds: [columnId],
    unique: false,
  });

const amountAsInteger = replaceObject(
  commerceSnapshot,
  commerceIds.paymentAmountCents,
  { dataType: "integer" },
);
const amountAsText = replaceObject(
  commerceSnapshot,
  commerceIds.paymentAmountCents,
  { dataType: "text" },
);

const leftContactNameId = objectId("column_customer_contact_name_left");
const rightContactNameId = objectId("column_customer_contact_name_right");
const customerNameAbsent = replaceObject(
  omitObjects(commerceSnapshot, [
    commerceIds.customerName,
    commerceIds.customersNameIndex,
  ]),
  commerceIds.customers,
  { columnIds: [commerceIds.customerId, commerceIds.customerEmail] },
);

function addCustomerNameWithoutLineage(id: ObjectId): SchemaSnapshot {
  const withTable = replaceObject(customerNameAbsent, commerceIds.customers, {
    columnIds: [commerceIds.customerId, commerceIds.customerEmail, id],
  });
  return addObject(withTable, {
    id,
    kind: "column",
    namespace: "public",
    name: "contact_name",
    parentId: commerceIds.customers,
    dataType: "text",
    nullable: false,
    position: 2,
  });
}

const validProposal = [{ code: "proposed-snapshot-valid", ok: true }] as const;

function resolvedArtifact(
  unresolved: ExpectedMergeArtifact,
  resolution: ConflictResolution,
): ExpectedMergeArtifact {
  return {
    conflicts: [],
    proofs: unresolved.proofs.map((proof) =>
      proof.outcome === "conflict"
        ? { ...proof, status: "resolved", resolution: resolution.kind }
        : proof,
    ),
    validation: unresolved.validation,
    resolutions: [{ conflictId: resolution.conflictId, kind: resolution.kind }],
  };
}

const renameIndexArtifact: ExpectedMergeArtifact = {
  conflicts: [],
  proofs: [{
    proofKey: "proof|30:rename-with-dependent-addition|21:column_customer_email|21:index_customers_email",
    outcome: "automatic",
    status: "automatic",
    ruleCode: "rename-with-dependent-addition",
    objectIds: [commerceIds.customerEmail, emailIndexId],
    dependencyPath: [emailIndexId, commerceIds.customerEmail],
    validationCodes: ["proposed-snapshot-valid"],
    resolution: null,
  }],
  validation: validProposal,
  resolutions: [],
};

const dropDependencyConflictId = conflictId("conflict|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status");
const dropDependencyResolution = { kind: "use-right", conflictId: dropDependencyConflictId } as const;
const dropDependencyArtifact: ExpectedMergeArtifact = {
  conflicts: [{
    id: dropDependencyConflictId,
    proofKey: "proof|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status",
    ruleCode: "drop-versus-new-dependency",
    objectIds: [commerceIds.orderStatus, orderStatusIndexId],
  }],
  proofs: [{
    proofKey: "proof|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status",
    outcome: "conflict",
    status: "unresolved",
    ruleCode: "drop-versus-new-dependency",
    objectIds: [commerceIds.orderStatus, orderStatusIndexId],
    dependencyPath: [orderStatusIndexId, commerceIds.orderStatus],
    validationCodes: ["proposed-snapshot-valid"],
    resolution: null,
  }],
  validation: validProposal,
  resolutions: [],
};

const sameAddressConflictId = conflictId("conflict|34:independent-creations-same-address|26:index_payments_amount_left|27:index_payments_amount_right");
const sameAddressResolution = { kind: "use-left", conflictId: sameAddressConflictId } as const;
const sameAddressArtifact: ExpectedMergeArtifact = {
  conflicts: [{
    id: sameAddressConflictId,
    proofKey: "proof|34:independent-creations-same-address|26:index_payments_amount_left|27:index_payments_amount_right",
    ruleCode: "independent-creations-same-address",
    objectIds: [leftPaymentIndexId, rightPaymentIndexId],
  }],
  proofs: [{
    proofKey: "proof|34:independent-creations-same-address|26:index_payments_amount_left|27:index_payments_amount_right",
    outcome: "conflict",
    status: "unresolved",
    ruleCode: "independent-creations-same-address",
    objectIds: [leftPaymentIndexId, rightPaymentIndexId],
    dependencyPath: null,
    validationCodes: ["proposed-snapshot-valid"],
    resolution: null,
  }],
  validation: validProposal,
  resolutions: [],
};

const samePropertyConflictId = conflictId("conflict|13:same-property|27:column_payment_amount_cents");
const samePropertyResolution = { kind: "use-left", conflictId: samePropertyConflictId } as const;
const samePropertyArtifact: ExpectedMergeArtifact = {
  conflicts: [{
    id: samePropertyConflictId,
    proofKey: "proof|13:same-property|27:column_payment_amount_cents",
    ruleCode: "same-property",
    objectIds: [commerceIds.paymentAmountCents],
  }],
  proofs: [{
    proofKey: "proof|13:same-property|27:column_payment_amount_cents",
    outcome: "conflict",
    status: "unresolved",
    ruleCode: "same-property",
    objectIds: [commerceIds.paymentAmountCents],
    dependencyPath: null,
    validationCodes: ["proposed-snapshot-valid"],
    resolution: null,
  }],
  validation: validProposal,
  resolutions: [],
};

const lineageLossConflictId = conflictId("conflict|18:overlapping-change|33:column_customer_contact_name_left|34:column_customer_contact_name_right|15:table_customers");
const lineageLossResolution = { kind: "use-left", conflictId: lineageLossConflictId } as const;
const lineageLossArtifact: ExpectedMergeArtifact = {
  conflicts: [{
    id: lineageLossConflictId,
    proofKey: "proof|18:overlapping-change|33:column_customer_contact_name_left|34:column_customer_contact_name_right|15:table_customers",
    ruleCode: "overlapping-change",
    objectIds: [leftContactNameId, rightContactNameId, commerceIds.customers],
  }],
  proofs: [{
    proofKey: "proof|18:overlapping-change|33:column_customer_contact_name_left|34:column_customer_contact_name_right|15:table_customers",
    outcome: "conflict",
    status: "unresolved",
    ruleCode: "overlapping-change",
    objectIds: [leftContactNameId, rightContactNameId, commerceIds.customers],
    dependencyPath: null,
    validationCodes: ["proposed-snapshot-valid"],
    resolution: null,
  }],
  validation: validProposal,
  resolutions: [],
};

interface ExpectedIndexSql {
  readonly name: string;
  readonly table: "customers" | "orders" | "payments";
  readonly column: string;
}

function canonicalCommerceSql(input: {
  readonly customerEmail?: string;
  readonly customerThirdColumn?: string;
  readonly amountType?: "BIGINT" | "INTEGER" | "TEXT";
  readonly indexes: readonly ExpectedIndexSql[];
}): string {
  const email = input.customerEmail ?? "email";
  const customerThirdColumn = input.customerThirdColumn ?? "name";
  const indexes = input.indexes
    .map(({ name, table, column }) =>
      `CREATE INDEX "${name}"
  ON "public"."${table}" ("${column}");`,
    )
    .join("\n\n");
  return `CREATE TABLE "public"."customers" (
  "id" UUID NOT NULL,
  "${email}" TEXT NOT NULL,
  "${customerThirdColumn}" TEXT NOT NULL,
  CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customers_email_key" UNIQUE ("${email}")
);

CREATE TABLE "public"."orders" (
  "id" BIGINT NOT NULL,
  "customer_id" UUID NOT NULL,
  "status" TEXT NOT NULL,
  CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."payments" (
  "id" BIGINT NOT NULL,
  "order_id" BIGINT NOT NULL,
  "transaction_reference" TEXT NOT NULL,
  "amount_cents" ${input.amountType ?? "BIGINT"} NOT NULL,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payments_transaction_reference_key" UNIQUE ("transaction_reference")
);

ALTER TABLE "public"."orders"
  ADD CONSTRAINT "orders_customer_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers" ("id");

ALTER TABLE "public"."payments"
  ADD CONSTRAINT "payments_order_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders" ("id");

${indexes}
`;
}

const standardIndexes: readonly ExpectedIndexSql[] = [
  { name: "customers_name_idx", table: "customers", column: "name" },
  { name: "orders_customer_idx", table: "orders", column: "customer_id" },
  { name: "payments_order_idx", table: "payments", column: "order_id" },
];

export const proofScenarios: readonly ProofScenario[] = [
  {
    kind: "merge",
    name: "rename plus new index merges automatically",
    pins: pins("rename_index", "customer-experience", "query-performance"),
    input: { base: commerceSnapshot, left: renamedEmail, right: indexedEmail, resolutions: [] },
    expectedUnresolved: renameIndexArtifact,
    expectedSql: canonicalCommerceSql({
      customerEmail: "email_address",
      indexes: [
        { name: "customers_email_idx", table: "customers", column: "email_address" },
        ...standardIndexes,
      ],
    }),
  },
  {
    kind: "merge",
    name: "drop opposed by a new dependency stays explicit",
    pins: pins("drop_dependency", "remove-order-status", "index-order-status"),
    input: { base: commerceSnapshot, left: withoutOrderStatus, right: indexedOrderStatus, resolutions: [] },
    expectedUnresolved: dropDependencyArtifact,
    resolutions: [dropDependencyResolution],
    expectedResolved: resolvedArtifact(dropDependencyArtifact, dropDependencyResolution),
    expectedSql: canonicalCommerceSql({
      indexes: [
        standardIndexes[0]!,
        standardIndexes[1]!,
        { name: "orders_status_idx", table: "orders", column: "status" },
        standardIndexes[2]!,
      ],
    }),
  },
  {
    kind: "merge",
    name: "incompatible independent additions at one address conflict",
    pins: pins("same_address", "index-payment-amount", "index-payment-reference"),
    input: {
      base: commerceSnapshot,
      left: addPaymentIndex(leftPaymentIndexId, commerceIds.paymentAmountCents),
      right: addPaymentIndex(rightPaymentIndexId, commerceIds.paymentReference),
      resolutions: [],
    },
    expectedUnresolved: sameAddressArtifact,
    resolutions: [sameAddressResolution],
    expectedResolved: resolvedArtifact(sameAddressArtifact, sameAddressResolution),
    expectedSql: canonicalCommerceSql({
      indexes: [
        standardIndexes[0]!,
        standardIndexes[1]!,
        { name: "payments_lookup_idx", table: "payments", column: "amount_cents" },
        standardIndexes[2]!,
      ],
    }),
  },
  {
    kind: "merge",
    name: "competing edits to one property require a reviewer",
    pins: pins("same_property", "narrow-payment-amount", "text-payment-amount"),
    input: { base: commerceSnapshot, left: amountAsInteger, right: amountAsText, resolutions: [] },
    expectedUnresolved: samePropertyArtifact,
    resolutions: [samePropertyResolution],
    expectedResolved: resolvedArtifact(samePropertyArtifact, samePropertyResolution),
    expectedSql: canonicalCommerceSql({ amountType: "INTEGER", indexes: standardIndexes }),
  },
  {
    kind: "merge",
    name: "ambiguous rename identity after lineage loss remains a conflict",
    pins: pins("lineage_loss", "restore-contact-name-a", "restore-contact-name-b"),
    input: {
      base: customerNameAbsent,
      left: addCustomerNameWithoutLineage(leftContactNameId),
      right: addCustomerNameWithoutLineage(rightContactNameId),
      resolutions: [],
    },
    expectedUnresolved: lineageLossArtifact,
    resolutions: [lineageLossResolution],
    expectedResolved: resolvedArtifact(lineageLossArtifact, lineageLossResolution),
    expectedSql: canonicalCommerceSql({
      customerThirdColumn: "contact_name",
      indexes: standardIndexes.slice(1),
    }),
  },
  {
    kind: "import",
    name: "unsupported PostgreSQL construct is reported explicitly",
    sql: "CREATE VIEW customer_order_totals AS SELECT customer_id, count(*) FROM orders GROUP BY customer_id;",
    expectedProblems: [
      { kind: "unsupported-construct", path: "stmts[0].stmt.ViewStmt", construct: "ViewStmt" },
    ],
  },
];
