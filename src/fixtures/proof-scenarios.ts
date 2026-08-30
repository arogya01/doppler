import {
  branchId,
  conflictId,
  createSemanticEngine,
  objectId,
  revisionId,
  type AnalyzeMergeInput,
  type Branch,
  type BranchId,
  type ConflictId,
  type ConflictResolution,
  type ObjectId,
  type RevisionId,
  type SchemaOperation,
  type SchemaRevision,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import { objectKindRegistry } from "../object-kinds/registry";
import type { ImportSqlProblem } from "../postgres-schema";
import type { ProjectDocumentV1 } from "../project-workspace";
import {
  commerceIds,
  commerceProjectDocument,
  commerceProjectIds,
  commerceSnapshot,
  commerceValidatedSnapshot,
} from "./commerce-project";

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
  readonly historyOperations: {
    readonly left: readonly SchemaOperation[];
    readonly right: readonly SchemaOperation[];
  };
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
    baseRevisionId: commerceProjectIds.baseRevision,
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

function replaceCustomerNameIdentity(id: ObjectId): SchemaSnapshot {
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

const lineageLossConflictId = conflictId("conflict|37:ambiguous-identity-after-lineage-loss|33:column_customer_contact_name_left|34:column_customer_contact_name_right|20:column_customer_name");
const lineageLossResolution = { kind: "use-left", conflictId: lineageLossConflictId } as const;
const lineageLossArtifact: ExpectedMergeArtifact = {
  conflicts: [{
    id: lineageLossConflictId,
    proofKey: "proof|37:ambiguous-identity-after-lineage-loss|33:column_customer_contact_name_left|34:column_customer_contact_name_right|20:column_customer_name",
    ruleCode: "ambiguous-identity-after-lineage-loss",
    objectIds: [leftContactNameId, rightContactNameId, commerceIds.customerName],
  }],
  proofs: [{
    proofKey: "proof|37:ambiguous-identity-after-lineage-loss|33:column_customer_contact_name_left|34:column_customer_contact_name_right|20:column_customer_name",
    outcome: "conflict",
    status: "unresolved",
    ruleCode: "ambiguous-identity-after-lineage-loss",
    objectIds: [leftContactNameId, rightContactNameId, commerceIds.customerName],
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
    historyOperations: {
      left: [{ kind: "rename-object", objectId: commerceIds.customerEmail, name: "email_address" }],
      right: [{
        kind: "add-index",
        tableId: commerceIds.customers,
        index: indexedEmail.objects[emailIndexId] as Extract<SchemaSnapshot["objects"][ObjectId], { kind: "index" }>,
      }],
    },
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
    historyOperations: {
      left: [{ kind: "remove-object", objectId: commerceIds.orderStatus }],
      right: [{
        kind: "add-index",
        tableId: commerceIds.orders,
        index: indexedOrderStatus.objects[orderStatusIndexId] as Extract<SchemaSnapshot["objects"][ObjectId], { kind: "index" }>,
      }],
    },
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
    historyOperations: {
      left: [{
        kind: "add-index",
        tableId: commerceIds.payments,
        index: addPaymentIndex(leftPaymentIndexId, commerceIds.paymentAmountCents).objects[leftPaymentIndexId] as Extract<SchemaSnapshot["objects"][ObjectId], { kind: "index" }>,
      }],
      right: [{
        kind: "add-index",
        tableId: commerceIds.payments,
        index: addPaymentIndex(rightPaymentIndexId, commerceIds.paymentReference).objects[rightPaymentIndexId] as Extract<SchemaSnapshot["objects"][ObjectId], { kind: "index" }>,
      }],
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
    historyOperations: {
      left: [{ kind: "change-column", objectId: commerceIds.paymentAmountCents, dataType: "integer" }],
      right: [{ kind: "change-column", objectId: commerceIds.paymentAmountCents, dataType: "text" }],
    },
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
      base: commerceSnapshot,
      left: replaceCustomerNameIdentity(leftContactNameId),
      right: replaceCustomerNameIdentity(rightContactNameId),
      resolutions: [],
    },
    historyOperations: {
      left: [
        { kind: "remove-object", objectId: commerceIds.customersNameIndex },
        { kind: "remove-object", objectId: commerceIds.customerName },
        {
          kind: "add-column",
          tableId: commerceIds.customers,
          column: replaceCustomerNameIdentity(leftContactNameId).objects[leftContactNameId] as Extract<SchemaSnapshot["objects"][ObjectId], { kind: "column" }>,
        },
      ],
      right: [
        { kind: "remove-object", objectId: commerceIds.customersNameIndex },
        { kind: "remove-object", objectId: commerceIds.customerName },
        {
          kind: "add-column",
          tableId: commerceIds.customers,
          column: replaceCustomerNameIdentity(rightContactNameId).objects[rightContactNameId] as Extract<SchemaSnapshot["objects"][ObjectId], { kind: "column" }>,
        },
      ],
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
    sql: "CREATE TABLE public.fixture_probe (id uuid PRIMARY KEY); CREATE VIEW customer_order_totals AS SELECT customer_id, count(*) FROM orders GROUP BY customer_id;",
    expectedProblems: [
      { kind: "unsupported-construct", path: "stmts[1].stmt.ViewStmt", construct: "ViewStmt" },
    ],
  },
];

function applyHistoryOperation(
  snapshot: ValidatedSchemaSnapshot,
  operation: SchemaOperation,
): ValidatedSchemaSnapshot {
  const applied = createSemanticEngine(objectKindRegistry).applyOperation({
    snapshot,
    operation,
  });
  if (!applied.ok) {
    throw new Error(`Invalid proof history operation: ${JSON.stringify(applied.problems)}`);
  }
  return applied.value.snapshot;
}

const proofRevisions: Record<RevisionId, SchemaRevision> = {
  [commerceProjectIds.baseRevision]:
    commerceProjectDocument.revisions[commerceProjectIds.baseRevision]!,
};
const proofBranches: Record<BranchId, Branch> = {
  [commerceProjectIds.mainBranch]:
    commerceProjectDocument.branches[commerceProjectIds.mainBranch]!,
};
let proofRevisionMinute = 3;

function appendBranchHistory(input: {
  readonly pin: ScenarioPins["left"] | ScenarioPins["right"];
  readonly operations: readonly SchemaOperation[];
}): void {
  let parentRevisionId = commerceProjectIds.baseRevision;
  let snapshot = commerceValidatedSnapshot;
  input.operations.forEach((operation, index) => {
    snapshot = applyHistoryOperation(snapshot, operation);
    const isHead = index === input.operations.length - 1;
    const id = isHead
      ? input.pin.revisionId
      : revisionId(`${input.pin.revisionId}_step_${index + 1}`);
    proofRevisions[id] = {
      id,
      parentIds: [parentRevisionId],
      snapshot,
      evidence: { kind: "operation", operation },
      message: `Apply ${operation.kind}`,
      createdAt: `2026-08-25T00:${String(proofRevisionMinute).padStart(2, "0")}:00.000Z`,
    };
    proofRevisionMinute += 1;
    parentRevisionId = id;
  });
  proofBranches[input.pin.branchId] = {
    id: input.pin.branchId,
    name: input.pin.branchName,
    headRevisionId: input.pin.revisionId,
  };
}

for (const scenario of proofScenarios) {
  if (scenario.kind !== "merge") continue;
  appendBranchHistory({
    pin: scenario.pins.left,
    operations: scenario.historyOperations.left,
  });
  appendBranchHistory({
    pin: scenario.pins.right,
    operations: scenario.historyOperations.right,
  });
}

export const commerceProofProjectDocument: ProjectDocumentV1 = {
  ...commerceProjectDocument,
  updatedAt: "2026-08-25T00:17:00.000Z",
  revisions: proofRevisions,
  branches: proofBranches,
  proposals: {},
};
