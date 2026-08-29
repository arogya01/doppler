import { z } from "zod";
import {
  analyzeHistory,
  branchId,
  conflictId,
  objectId,
  projectId,
  proposalId,
  pairObjectIdentity,
  revisionId,
  validateSchemaSnapshot,
  type Branch,
  type BranchId,
  type HistoryProblem,
  type ConflictResolution,
  type ProjectId,
  type ProposalId,
  type RevisionId,
  type SchemaRevision,
  type SemanticProblem,
} from "../semantic-engine";
import {
  identityCandidateEvidence,
  objectKindRegistry,
} from "../object-kinds/registry";

interface StoredMergeProposalFields {
  readonly id: ProposalId;
  readonly baseRevisionId: RevisionId;
  readonly leftRevisionId: RevisionId;
  readonly rightRevisionId: RevisionId;
  readonly leftBranchId: BranchId;
  readonly rightBranchId: BranchId;
  readonly resolutions: readonly ConflictResolution[];
}

export type StoredMergeProposalV1 = StoredMergeProposalFields &
  (
    | {
        readonly status: "draft";
        readonly finalizedRevisionId?: never;
      }
    | {
        readonly status: "finalized";
        readonly finalizedRevisionId: RevisionId;
        readonly resultBranchId: BranchId;
      }
  );

export interface ProjectDocumentV1 {
  readonly formatVersion: 1;
  readonly id: ProjectId;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revisions: Readonly<Record<RevisionId, SchemaRevision>>;
  readonly branches: Readonly<Record<BranchId, Branch>>;
  readonly proposals: Readonly<Record<ProposalId, StoredMergeProposalV1>>;
}

export interface UnsupportedVersionProblem {
  readonly kind: "unsupported-version";
  readonly formatVersion: number;
}

export interface InvalidProjectDocumentProblem {
  readonly kind: "invalid-project-document";
  readonly path: readonly (string | number)[];
  readonly reason: string;
}

export interface InvalidRevisionSnapshotProblem {
  readonly kind: "invalid-revision-snapshot";
  readonly revisionId: RevisionId;
  readonly problems: readonly SemanticProblem[];
}

export interface ProposalKeyMismatchProblem {
  readonly kind: "proposal-key-mismatch";
  readonly registryProposalId: ProposalId;
  readonly proposalId: ProposalId;
}

export interface MissingProposalRevisionProblem {
  readonly kind: "missing-proposal-revision";
  readonly proposalId: ProposalId;
  readonly field:
    | "baseRevisionId"
    | "leftRevisionId"
    | "rightRevisionId"
    | "finalizedRevisionId";
  readonly revisionId: RevisionId;
}

export interface MissingProposalBranchProblem {
  readonly kind: "missing-proposal-branch";
  readonly proposalId: ProposalId;
  readonly field: "leftBranchId" | "rightBranchId" | "resultBranchId";
  readonly branchId: BranchId;
}

export interface InvalidProposalBranchLinkProblem {
  readonly kind: "invalid-proposal-branch-link";
  readonly proposalId: ProposalId;
  readonly reason:
    | "same-input-branch"
    | "left-pin-not-in-branch-history"
    | "right-pin-not-in-branch-history"
    | "result-not-in-branch-history";
  readonly branchId: BranchId;
  readonly revisionId: RevisionId;
}

export interface InvalidProposalFinalizationProblem {
  readonly kind: "invalid-proposal-finalization";
  readonly proposalId: ProposalId;
  readonly status: StoredMergeProposalV1["status"];
  readonly reason:
    | "draft-has-finalized-revision"
    | "finalized-missing-finalized-revision";
}

export interface MissingMergeProposalProblem {
  readonly kind: "missing-merge-proposal";
  readonly revisionId: RevisionId;
  readonly proposalId: ProposalId;
}

export interface MergeProposalPinsMismatchProblem {
  readonly kind: "merge-proposal-pins-mismatch";
  readonly revisionId: RevisionId;
  readonly proposalId: ProposalId;
  readonly fields: readonly (
    | "baseRevisionId"
    | "leftRevisionId"
    | "rightRevisionId"
  )[];
}

export interface InvalidFinalizedRevisionProblem {
  readonly kind: "invalid-finalized-revision";
  readonly proposalId: ProposalId;
  readonly finalizedRevisionId: RevisionId;
  readonly reason:
    | "not-merge-revision"
    | "proposal-link-mismatch";
}

export interface MergeProposalFinalizationMismatchProblem {
  readonly kind: "merge-proposal-finalization-mismatch";
  readonly revisionId: RevisionId;
  readonly proposalId: ProposalId;
  readonly status: StoredMergeProposalV1["status"];
  readonly finalizedRevisionId: RevisionId | null;
}

export interface ProposalBaseMismatchProblem {
  readonly kind: "proposal-base-mismatch";
  readonly proposalId: ProposalId;
  readonly baseRevisionId: RevisionId;
  readonly actualBaseRevisionId: RevisionId;
}

export interface InvalidIdentityPairingEvidenceProblem {
  readonly kind: "invalid-identity-pairing-evidence";
  readonly revisionId: RevisionId;
  readonly reason:
    | "missing-parent"
    | "missing-base-revision"
    | "base-not-ancestor"
    | "not-an-eligible-candidate"
    | "pairing-rejected"
    | "snapshot-mismatch";
}

export type ProjectFormatProblem =
  | UnsupportedVersionProblem
  | InvalidProjectDocumentProblem
  | InvalidRevisionSnapshotProblem
  | ProposalKeyMismatchProblem
  | MissingProposalRevisionProblem
  | MissingProposalBranchProblem
  | InvalidProposalBranchLinkProblem
  | InvalidProposalFinalizationProblem
  | MissingMergeProposalProblem
  | MergeProposalPinsMismatchProblem
  | InvalidFinalizedRevisionProblem
  | MergeProposalFinalizationMismatchProblem
  | ProposalBaseMismatchProblem
  | InvalidIdentityPairingEvidenceProblem
  | HistoryProblem;

export type ProjectDocumentResult =
  | { readonly ok: true; readonly value: ProjectDocumentV1 }
  | { readonly ok: false; readonly problems: readonly ProjectFormatProblem[] };

const nonblankString = z.string().refine((value) => value.trim().length > 0, {
  message: "must not be blank",
});
const instant = z.iso.datetime({ offset: true });
const objectIdSchema = nonblankString.transform(objectId);
const revisionIdSchema = nonblankString.transform(revisionId);
const branchIdSchema = nonblankString.transform(branchId);
const projectIdSchema = nonblankString.transform(projectId);
const proposalIdSchema = nonblankString.transform(proposalId);
const conflictIdSchema = nonblankString.transform(conflictId);

function strictRecord<Key extends string, Value>(
  keySchema: z.ZodType<Key>,
  valueSchema: z.ZodType<Value>,
) {
  return z
    .custom<Record<string, unknown>>(
      (value) =>
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.prototype.toString.call(value) === "[object Object]",
      { message: "Expected record" },
    )
    .transform((input, context): Record<Key, Value> => {
      const output = Object.create(null) as Record<Key, Value>;
      let invalid = false;

      for (const rawKey of Object.keys(input)) {
        const parsedKey = keySchema.safeParse(rawKey);
        if (!parsedKey.success) {
          invalid = true;
          for (const issue of parsedKey.error.issues) {
            context.addIssue({ ...issue, path: [rawKey, ...issue.path] });
          }
          continue;
        }

        const parsedValue = valueSchema.safeParse(input[rawKey]);
        if (!parsedValue.success) {
          invalid = true;
          for (const issue of parsedValue.error.issues) {
            context.addIssue({ ...issue, path: [rawKey, ...issue.path] });
          }
          continue;
        }

        Object.defineProperty(output, parsedKey.data, {
          value: parsedValue.data,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }

      return invalid ? (z.NEVER as Record<Key, Value>) : output;
    });
}

const dataTypeSchema = z.enum([
  "integer",
  "bigint",
  "text",
  "boolean",
  "uuid",
  "date",
  "timestamp",
  "timestamptz",
]);

const tableSchema = z
  .object({
    id: objectIdSchema,
    kind: z.literal("table"),
    namespace: z.string(),
    name: z.string(),
    columnIds: z.array(objectIdSchema),
  })
  .strict();
const columnSchema = z
  .object({
    id: objectIdSchema,
    kind: z.literal("column"),
    namespace: z.string(),
    name: z.string(),
    parentId: objectIdSchema,
    dataType: dataTypeSchema,
    nullable: z.boolean(),
    position: z.number().int(),
  })
  .strict();
const ownedColumnListFields = {
  id: objectIdSchema,
  namespace: z.string(),
  name: z.string(),
  parentId: objectIdSchema,
  columnIds: z.array(objectIdSchema),
};
const primaryKeySchema = z
  .object({ ...ownedColumnListFields, kind: z.literal("primary-key") })
  .strict();
const uniqueConstraintSchema = z
  .object({ ...ownedColumnListFields, kind: z.literal("unique-constraint") })
  .strict();
const foreignKeySchema = z
  .object({
    ...ownedColumnListFields,
    kind: z.literal("foreign-key"),
    referencedTableId: objectIdSchema,
    referencedColumnIds: z.array(objectIdSchema),
  })
  .strict();
const indexSchema = z
  .object({
    ...ownedColumnListFields,
    kind: z.literal("index"),
    unique: z.boolean(),
  })
  .strict();
const databaseObjectSchema = z.discriminatedUnion("kind", [
  tableSchema,
  columnSchema,
  primaryKeySchema,
  uniqueConstraintSchema,
  foreignKeySchema,
  indexSchema,
]);
const snapshotSchema = z
  .object({
    formatVersion: z.literal(1),
    objects: strictRecord(objectIdSchema, databaseObjectSchema),
  })
  .strict();

const operationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("add-table"), table: tableSchema }).strict(),
  z
    .object({
      kind: z.literal("add-column"),
      tableId: objectIdSchema,
      column: columnSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("add-index"),
      tableId: objectIdSchema,
      index: indexSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("rename-object"),
      objectId: objectIdSchema,
      name: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("change-column"),
      objectId: objectIdSchema,
      dataType: dataTypeSchema.optional(),
      nullable: z.boolean().optional(),
    })
    .strict(),
  z
    .object({ kind: z.literal("remove-object"), objectId: objectIdSchema })
    .strict(),
]);
const objectKindSchema = z.enum([
  "table",
  "column",
  "primary-key",
  "unique-constraint",
  "foreign-key",
  "index",
]);
const identityPairFields = {
  establishedObjectId: objectIdSchema,
  establishedAddress: z.array(z.string()),
  candidateAddress: z.array(z.string()),
  objectKind: objectKindSchema,
};
const identityDecisionSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("keep-delete-and-add"), ...identityPairFields })
    .strict(),
  z
    .object({ kind: z.literal("pair-as-rename"), ...identityPairFields })
    .strict(),
]);
const evidenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("import") }).strict(),
  z
    .object({ kind: z.literal("operation"), operation: operationSchema })
    .strict(),
  z
    .object({
      kind: z.literal("identity-pairing"),
      candidateObjectId: objectIdSchema,
      establishedObjectId: objectIdSchema,
      baseRevisionId: revisionIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("sql"),
      sql: z.string(),
      identityDecisions: z.array(identityDecisionSchema),
    })
    .strict(),
  z
    .object({
      kind: z.literal("merge"),
      proposalId: proposalIdSchema,
      baseRevisionId: revisionIdSchema,
      leftRevisionId: revisionIdSchema,
      rightRevisionId: revisionIdSchema,
    })
    .strict(),
]);
const revisionSchema = z
  .object({
    id: revisionIdSchema,
    parentIds: z.array(revisionIdSchema),
    snapshot: snapshotSchema,
    evidence: evidenceSchema,
    message: nonblankString,
    createdAt: instant,
  })
  .strict();
const branchSchema = z
  .object({
    id: branchIdSchema,
    name: nonblankString,
    headRevisionId: revisionIdSchema,
  })
  .strict();
const proposalFields = {
  id: proposalIdSchema,
  baseRevisionId: revisionIdSchema,
  leftRevisionId: revisionIdSchema,
  rightRevisionId: revisionIdSchema,
  leftBranchId: branchIdSchema,
  rightBranchId: branchIdSchema,
  resolutions: z
    .array(
      z.discriminatedUnion("kind", [
        z
          .object({
            kind: z.literal("keep-base"),
            conflictId: conflictIdSchema,
          })
          .strict(),
        z
          .object({
            kind: z.literal("use-left"),
            conflictId: conflictIdSchema,
          })
          .strict(),
        z
          .object({
            kind: z.literal("use-right"),
            conflictId: conflictIdSchema,
          })
          .strict(),
        z
          .object({
            kind: z.literal("guided"),
            conflictId: conflictIdSchema,
            operations: z.array(operationSchema),
          })
          .strict(),
      ]),
    )
    .default([]),
};
const proposalSchema = z.discriminatedUnion("status", [
  z.object({ ...proposalFields, status: z.literal("draft") }).strict(),
  z
    .object({
      ...proposalFields,
      status: z.literal("finalized"),
      finalizedRevisionId: revisionIdSchema,
      resultBranchId: branchIdSchema,
    })
    .strict(),
]);
const projectDocumentSchema = z
  .object({
    formatVersion: z.literal(1),
    id: projectIdSchema,
    name: nonblankString,
    createdAt: instant,
    updatedAt: instant,
    revisions: strictRecord(revisionIdSchema, revisionSchema),
    branches: strictRecord(branchIdSchema, branchSchema),
    proposals: strictRecord(proposalIdSchema, proposalSchema),
  })
  .strict();

function ownValue<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function inputValue(input: unknown):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly problem: InvalidProjectDocumentProblem } {
  if (typeof input !== "string") {
    return { ok: true, value: input };
  }

  try {
    return { ok: true, value: JSON.parse(input) as unknown };
  } catch {
    return {
      ok: false,
      problem: {
        kind: "invalid-project-document",
        path: [],
        reason: "invalid JSON",
      },
    };
  }
}

function ownUnknown(value: unknown, key: string): unknown {
  return value !== null &&
    typeof value === "object" &&
    Object.prototype.hasOwnProperty.call(value, key)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

function ownEntries(value: unknown): readonly (readonly [string, unknown])[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [];
  }

  return Object.keys(value)
    .sort(compareCodeUnits)
    .map((key) => [key, ownUnknown(value, key)] as const);
}

function prototypeFieldProblems(
  candidate: unknown,
): readonly InvalidProjectDocumentProblem[] {
  const problems: InvalidProjectDocumentProblem[] = [];

  function visitTypedObject(value: unknown, path: readonly string[]): void {
    if (
      value !== null &&
      typeof value === "object" &&
      Object.prototype.hasOwnProperty.call(value, "__proto__")
    ) {
      problems.push({
        kind: "invalid-project-document",
        path: [...path, "__proto__"],
        reason: 'Unrecognized key: "__proto__"',
      });
    }
  }

  visitTypedObject(candidate, []);

  for (const [revisionKey, revision] of ownEntries(
    ownUnknown(candidate, "revisions"),
  )) {
    const revisionPath = ["revisions", revisionKey] as const;
    visitTypedObject(revision, revisionPath);

    const snapshot = ownUnknown(revision, "snapshot");
    const snapshotPath = [...revisionPath, "snapshot"];
    visitTypedObject(snapshot, snapshotPath);
    for (const [objectKey, object] of ownEntries(
      ownUnknown(snapshot, "objects"),
    )) {
      visitTypedObject(object, [...snapshotPath, "objects", objectKey]);
    }

    const evidence = ownUnknown(revision, "evidence");
    const evidencePath = [...revisionPath, "evidence"];
    visitTypedObject(evidence, evidencePath);
    const operation = ownUnknown(evidence, "operation");
    if (operation !== undefined) {
      const operationPath = [...evidencePath, "operation"];
      visitTypedObject(operation, operationPath);
      for (const nestedObjectKey of ["table", "column", "index"] as const) {
        const nestedObject = ownUnknown(operation, nestedObjectKey);
        if (nestedObject !== undefined) {
          visitTypedObject(nestedObject, [
            ...operationPath,
            nestedObjectKey,
          ]);
        }
      }
    }
  }

  for (const [branchKey, branch] of ownEntries(
    ownUnknown(candidate, "branches"),
  )) {
    visitTypedObject(branch, ["branches", branchKey]);
  }

  for (const [proposalKey, proposal] of ownEntries(
    ownUnknown(candidate, "proposals"),
  )) {
    visitTypedObject(proposal, ["proposals", proposalKey]);
  }

  return problems;
}

function explicitUndefinedProblems(
  candidate: unknown,
): readonly InvalidProjectDocumentProblem[] {
  const problems: InvalidProjectDocumentProblem[] = [];

  interface PathNode {
    readonly parent: PathNode | undefined;
    readonly part: string | number;
  }
  type Frame =
    | {
        readonly kind: "enter";
        readonly value: unknown;
        readonly path: PathNode | undefined;
        readonly invalidUndefined: boolean;
      }
    | { readonly kind: "exit"; readonly value: object };

  function materializePath(path: PathNode | undefined): (string | number)[] {
    const result: (string | number)[] = [];
    for (let node = path; node; node = node.parent) {
      result.push(node.part);
    }
    result.reverse();
    return result;
  }

  const active = new WeakSet<object>();
  const stack: Frame[] = [
    {
      kind: "enter",
      value: candidate,
      path: undefined,
      invalidUndefined: false,
    },
  ];

  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (frame.kind === "exit") {
      active.delete(frame.value);
      continue;
    }

    if (frame.invalidUndefined) {
      problems.push({
        kind: "invalid-project-document",
        path: materializePath(frame.path),
        reason: "Explicit undefined is not valid JSON",
      });
      continue;
    }

    const value = frame.value;
    if (value === null || typeof value !== "object") {
      continue;
    }

    if (active.has(value)) {
      problems.push({
        kind: "invalid-project-document",
        path: materializePath(frame.path),
        reason: "Cyclic value is not valid JSON",
      });
      continue;
    }

    active.add(value);
    stack.push({ kind: "exit", value });

    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) {
        const present = Object.prototype.hasOwnProperty.call(value, index);
        const child = present ? value[index] : undefined;
        stack.push({
          kind: "enter",
          value: child,
          path: { parent: frame.path, part: index },
          invalidUndefined: !present || child === undefined,
        });
      }
      continue;
    }

    const record = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record).sort(compareCodeUnits);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index]!;
      const child = record[key];
      stack.push({
        kind: "enter",
        value: child,
        path: { parent: frame.path, part: key },
        invalidUndefined: child === undefined,
      });
    }
  }

  return problems;
}

function proposalFinalizationProblems(
  candidate: unknown,
): readonly InvalidProposalFinalizationProblem[] {
  const problems: InvalidProposalFinalizationProblem[] = [];
  for (const [, rawProposal] of ownEntries(
    ownUnknown(candidate, "proposals"),
  )) {
    const rawId = ownUnknown(rawProposal, "id");
    const rawStatus = ownUnknown(rawProposal, "status");
    if (
      typeof rawId !== "string" ||
      rawId.trim().length === 0 ||
      (rawStatus !== "draft" && rawStatus !== "finalized")
    ) {
      continue;
    }

    const hasFinalizedRevisionId =
      rawProposal !== null &&
      typeof rawProposal === "object" &&
      Object.prototype.hasOwnProperty.call(rawProposal, "finalizedRevisionId");
    if (rawStatus === "draft" && hasFinalizedRevisionId) {
      problems.push({
        kind: "invalid-proposal-finalization",
        proposalId: proposalId(rawId),
        status: rawStatus,
        reason: "draft-has-finalized-revision",
      });
    } else if (rawStatus === "finalized" && !hasFinalizedRevisionId) {
      problems.push({
        kind: "invalid-proposal-finalization",
        proposalId: proposalId(rawId),
        status: rawStatus,
        reason: "finalized-missing-finalized-revision",
      });
    }
  }
  return problems;
}

export function parseProjectDocument(input: unknown): ProjectDocumentResult {
  const decoded = inputValue(input);
  if (!decoded.ok) {
    return { ok: false, problems: [decoded.problem] };
  }

  const candidate = decoded.value;
  if (
    candidate !== null &&
    typeof candidate === "object" &&
    Object.prototype.hasOwnProperty.call(candidate, "formatVersion")
  ) {
    const version = (candidate as { readonly formatVersion?: unknown })
      .formatVersion;
    if (typeof version === "number" && version !== 1) {
      return {
        ok: false,
        problems: [{ kind: "unsupported-version", formatVersion: version }],
      };
    }
  }

  const undefinedProblems = explicitUndefinedProblems(candidate);
  if (undefinedProblems.length > 0) {
    return { ok: false, problems: undefinedProblems };
  }

  const forbiddenPrototypeFields = prototypeFieldProblems(candidate);
  if (forbiddenPrototypeFields.length > 0) {
    return { ok: false, problems: forbiddenPrototypeFields };
  }

  const invalidFinalization = proposalFinalizationProblems(candidate);
  if (invalidFinalization.length > 0) {
    return { ok: false, problems: invalidFinalization };
  }

  const parsed = projectDocumentSchema.safeParse(candidate);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map<InvalidProjectDocumentProblem>((issue) => ({
        kind: "invalid-project-document",
        path: issue.path.map((part) =>
          typeof part === "number" ? part : String(part),
        ),
        reason:
          issue.code === "unrecognized_keys"
            ? `${issue.keys.length === 1 ? "Unrecognized key" : "Unrecognized keys"}: ${[...issue.keys]
                .sort(compareCodeUnits)
                .map((key) => JSON.stringify(key))
                .join(", ")}`
            : issue.message,
      }))
      .sort((left, right) =>
        compareCodeUnits(
          JSON.stringify(left.path),
          JSON.stringify(right.path),
        ) ||
        compareCodeUnits(left.reason, right.reason),
      );
    return { ok: false, problems };
  }

  const document = parsed.data as unknown as ProjectDocumentV1;
  const snapshotProblems: InvalidRevisionSnapshotProblem[] = [];
  for (const key of Object.keys(document.revisions).sort(compareCodeUnits)) {
    const revision = ownValue(document.revisions, key)!;
    const validation = validateSchemaSnapshot(revision.snapshot);
    if (!validation.ok) {
      snapshotProblems.push({
        kind: "invalid-revision-snapshot",
        revisionId: revision.id,
        problems: validation.problems,
      });
    }
  }

  if (snapshotProblems.length > 0) {
    return { ok: false, problems: snapshotProblems };
  }

  const historyAnalysis = analyzeHistory(
    document.revisions,
    document.branches,
  );
  if (!historyAnalysis.ok) {
    return historyAnalysis;
  }

  const pairingProblems: InvalidIdentityPairingEvidenceProblem[] = [];
  for (const key of Object.keys(document.revisions).sort(compareCodeUnits)) {
    const revision = ownValue(document.revisions, key)!;
    if (revision.evidence.kind !== "identity-pairing") continue;
    const parentId = revision.parentIds[0];
    const parent = parentId
      ? ownValue(document.revisions, parentId)
      : undefined;
    if (!parent) {
      pairingProblems.push({
        kind: "invalid-identity-pairing-evidence",
        revisionId: revision.id,
        reason: "missing-parent",
      });
      continue;
    }
    const baseRevision = ownValue(
      document.revisions,
      revision.evidence.baseRevisionId,
    );
    if (!baseRevision) {
      pairingProblems.push({
        kind: "invalid-identity-pairing-evidence",
        revisionId: revision.id,
        reason: "missing-base-revision",
      });
      continue;
    }
    const ancestry = historyAnalysis.value.findMergeBase(
      revision.evidence.baseRevisionId,
      parent.id,
    );
    if (!ancestry.ok || ancestry.value !== revision.evidence.baseRevisionId) {
      pairingProblems.push({
        kind: "invalid-identity-pairing-evidence",
        revisionId: revision.id,
        reason: "base-not-ancestor",
      });
      continue;
    }
    const candidate = ownValue(
      parent.snapshot.objects,
      revision.evidence.candidateObjectId,
    );
    const established = ownValue(
      baseRevision.snapshot.objects,
      revision.evidence.establishedObjectId,
    );
    const identityEvidence =
      candidate && established
        ? identityCandidateEvidence(
            objectKindRegistry,
            established,
            candidate,
            baseRevision.snapshot,
            parent.snapshot,
          )
        : undefined;
    if (!identityEvidence?.eligible) {
      pairingProblems.push({
        kind: "invalid-identity-pairing-evidence",
        revisionId: revision.id,
        reason: "not-an-eligible-candidate",
      });
      continue;
    }
    const replayed = pairObjectIdentity(objectKindRegistry, {
      snapshot: parent.snapshot,
      candidateObjectId: revision.evidence.candidateObjectId,
      establishedObjectId: revision.evidence.establishedObjectId,
    });
    if (!replayed.ok) {
      pairingProblems.push({
        kind: "invalid-identity-pairing-evidence",
        revisionId: revision.id,
        reason: "pairing-rejected",
      });
    } else if (
      canonicalJson(replayed.value) !== canonicalJson(revision.snapshot)
    ) {
      pairingProblems.push({
        kind: "invalid-identity-pairing-evidence",
        revisionId: revision.id,
        reason: "snapshot-mismatch",
      });
    }
  }
  if (pairingProblems.length > 0) {
    return { ok: false, problems: pairingProblems };
  }

  const proposalProblems: ProjectFormatProblem[] = [];
  for (const key of Object.keys(document.proposals).sort(compareCodeUnits)) {
    const proposal = ownValue(document.proposals, key)!;
    if (proposal.id !== key) {
      proposalProblems.push({
        kind: "proposal-key-mismatch",
        registryProposalId: proposalId(key),
        proposalId: proposal.id,
      });
    }

    const pinnedRevisionFields = [
      "baseRevisionId",
      "leftRevisionId",
      "rightRevisionId",
      "finalizedRevisionId",
    ] as const;
    for (const field of pinnedRevisionFields) {
      const pinnedRevisionId = proposal[field];
      if (
        pinnedRevisionId !== undefined &&
        !ownValue(document.revisions, pinnedRevisionId)
      ) {
        proposalProblems.push({
          kind: "missing-proposal-revision",
          proposalId: proposal.id,
          field,
          revisionId: pinnedRevisionId,
        });
      }
    }

    const branchFields = ["leftBranchId", "rightBranchId"] as const;
    for (const field of branchFields) {
      if (!ownValue(document.branches, proposal[field])) {
        proposalProblems.push({
          kind: "missing-proposal-branch",
          proposalId: proposal.id,
          field,
          branchId: proposal[field],
        });
      }
    }
    if (proposal.leftBranchId === proposal.rightBranchId) {
      proposalProblems.push({
        kind: "invalid-proposal-branch-link",
        proposalId: proposal.id,
        reason: "same-input-branch",
        branchId: proposal.leftBranchId,
        revisionId: proposal.leftRevisionId,
      });
    }

    const pinnedBranches = [
      {
        field: "leftBranchId" as const,
        revisionId: proposal.leftRevisionId,
        reason: "left-pin-not-in-branch-history" as const,
      },
      {
        field: "rightBranchId" as const,
        revisionId: proposal.rightRevisionId,
        reason: "right-pin-not-in-branch-history" as const,
      },
    ];
    for (const pinned of pinnedBranches) {
      const branch = ownValue(document.branches, proposal[pinned.field]);
      if (!branch || !ownValue(document.revisions, pinned.revisionId)) continue;
      const ancestry = historyAnalysis.value.findMergeBase(
        pinned.revisionId,
        branch.headRevisionId,
      );
      if (!ancestry.ok || ancestry.value !== pinned.revisionId) {
        proposalProblems.push({
          kind: "invalid-proposal-branch-link",
          proposalId: proposal.id,
          reason: pinned.reason,
          branchId: branch.id,
          revisionId: pinned.revisionId,
        });
      }
    }

    if (
      ownValue(document.revisions, proposal.baseRevisionId) &&
      ownValue(document.revisions, proposal.leftRevisionId) &&
      ownValue(document.revisions, proposal.rightRevisionId)
    ) {
      const mergeBase = historyAnalysis.value.findMergeBase(
        proposal.leftRevisionId,
        proposal.rightRevisionId,
      );
      if (!mergeBase.ok) {
        proposalProblems.push(...mergeBase.problems);
      } else if (mergeBase.value !== proposal.baseRevisionId) {
        proposalProblems.push({
          kind: "proposal-base-mismatch",
          proposalId: proposal.id,
          baseRevisionId: proposal.baseRevisionId,
          actualBaseRevisionId: mergeBase.value,
        });
      }
    }

    if (proposal.status === "finalized") {
      const resultBranch = ownValue(
        document.branches,
        proposal.resultBranchId,
      );
      if (!resultBranch) {
        proposalProblems.push({
          kind: "missing-proposal-branch",
          proposalId: proposal.id,
          field: "resultBranchId",
          branchId: proposal.resultBranchId,
        });
      } else if (
        ownValue(document.revisions, proposal.finalizedRevisionId)
      ) {
        const ancestry = historyAnalysis.value.findMergeBase(
          proposal.finalizedRevisionId,
          resultBranch.headRevisionId,
        );
        if (!ancestry.ok || ancestry.value !== proposal.finalizedRevisionId) {
          proposalProblems.push({
            kind: "invalid-proposal-branch-link",
            proposalId: proposal.id,
            reason: "result-not-in-branch-history",
            branchId: resultBranch.id,
            revisionId: proposal.finalizedRevisionId,
          });
        }
      }
      const finalizedRevision = ownValue(
        document.revisions,
        proposal.finalizedRevisionId,
      );
      if (finalizedRevision && finalizedRevision.evidence.kind !== "merge") {
        proposalProblems.push({
          kind: "invalid-finalized-revision",
          proposalId: proposal.id,
          finalizedRevisionId: proposal.finalizedRevisionId,
          reason: "not-merge-revision",
        });
      } else if (finalizedRevision?.evidence.kind === "merge") {
        if (finalizedRevision.evidence.proposalId !== proposal.id) {
          proposalProblems.push({
            kind: "invalid-finalized-revision",
            proposalId: proposal.id,
            finalizedRevisionId: proposal.finalizedRevisionId,
            reason: "proposal-link-mismatch",
          });
        }
      }
    }
  }

  for (const key of Object.keys(document.revisions).sort(compareCodeUnits)) {
    const revision = ownValue(document.revisions, key)!;
    if (revision.evidence.kind !== "merge") {
      continue;
    }

    const evidence = revision.evidence;

    const proposal = ownValue(document.proposals, evidence.proposalId);
    if (!proposal) {
      proposalProblems.push({
        kind: "missing-merge-proposal",
        revisionId: revision.id,
        proposalId: evidence.proposalId,
      });
      continue;
    }

    const fields = [
      "baseRevisionId",
      "leftRevisionId",
      "rightRevisionId",
    ] as const;
    const mismatchedFields = fields.filter(
      (field) => proposal[field] !== evidence[field],
    );
    if (mismatchedFields.length > 0) {
      proposalProblems.push({
        kind: "merge-proposal-pins-mismatch",
        revisionId: revision.id,
        proposalId: proposal.id,
        fields: mismatchedFields,
      });
    }

    if (
      proposal.status !== "finalized" ||
      proposal.finalizedRevisionId !== revision.id
    ) {
      proposalProblems.push({
        kind: "merge-proposal-finalization-mismatch",
        revisionId: revision.id,
        proposalId: proposal.id,
        status: proposal.status,
        finalizedRevisionId:
          proposal.status === "finalized"
            ? proposal.finalizedRevisionId
            : null,
      });
    }
  }

  if (proposalProblems.length > 0) {
    return { ok: false, problems: proposalProblems };
  }

  return { ok: true, value: document };
}

function canonicalJson(value: unknown, depth = 0): string {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }

    const itemIndent = "  ".repeat(depth + 1);
    const closingIndent = "  ".repeat(depth);
    return `[\n${value
      .map((item) => `${itemIndent}${canonicalJson(item, depth + 1)}`)
      .join(",\n")}\n${closingIndent}]`;
  }

  if (value !== null && typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort(compareCodeUnits);
    if (keys.length === 0) {
      return "{}";
    }

    const propertyIndent = "  ".repeat(depth + 1);
    const closingIndent = "  ".repeat(depth);
    return `{\n${keys
      .map(
        (key) =>
          `${propertyIndent}${JSON.stringify(key)}: ${canonicalJson(
            record[key],
            depth + 1,
          )}`,
      )
      .join(",\n")}\n${closingIndent}}`;
  }

  return JSON.stringify(value) ?? "null";
}

export function serializeProjectDocument(document: ProjectDocumentV1): string {
  return `${canonicalJson(document)}\n`;
}
