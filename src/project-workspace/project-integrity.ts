import { objectKindRegistry } from "../object-kinds/registry";
import { postgresSchema } from "../postgres-schema";
import {
  branchId,
  createSemanticEngine,
  objectId,
  type ConflictId,
  type ProposalId,
  type RevisionId,
  type SemanticProblem,
} from "../semantic-engine";
import { analyzeWorkingBuffer } from "./analyze-working-buffer";
import { remapMatchingAddresses } from "./identity-reconciliation";
import {
  parseProjectDocument,
  type ProjectDocumentV1,
  type ProjectFormatProblem,
} from "./project-document";

export interface InvalidStoredProposalProblem {
  readonly kind: "invalid-stored-proposal";
  readonly proposalId: ProposalId;
  readonly reason:
    | "analysis-failed"
    | "finalized-has-conflicts"
    | "finalized-validation-failed"
    | "finalized-snapshot-mismatch";
  readonly problems?: readonly SemanticProblem[];
  readonly conflictIds?: readonly ConflictId[];
}

export interface InvalidStoredOperationRevisionProblem {
  readonly kind: "invalid-stored-operation-revision";
  readonly revisionId: RevisionId;
  readonly reason: "apply-failed" | "snapshot-mismatch";
  readonly problems?: readonly SemanticProblem[];
}

export interface InvalidStoredSqlRevisionProblem {
  readonly kind: "invalid-stored-sql-revision";
  readonly revisionId: RevisionId;
  readonly reason:
    | "analyze-failed"
    | "snapshot-mismatch"
    | "unresolved-identity-question"
    | "empty-diff";
}

export type ProjectIntegrityProblem =
  | ProjectFormatProblem
  | InvalidStoredProposalProblem
  | InvalidStoredOperationRevisionProblem
  | InvalidStoredSqlRevisionProblem;

export type ProjectIntegrityResult =
  | { readonly ok: true; readonly value: ProjectDocumentV1 }
  | { readonly ok: false; readonly problems: readonly ProjectIntegrityProblem[] };

const semanticEngine = createSemanticEngine(objectKindRegistry);

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value !== null && typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    return Object.fromEntries(
      Object.keys(record)
        .sort(compareCodeUnits)
        .map((key) => [key, canonicalValue(record[key])]),
    );
  }
  return value;
}

function canonicallyEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalValue(left)) === JSON.stringify(canonicalValue(right));
}

function validateReplayableEvidence(
  document: ProjectDocumentV1,
): ProjectIntegrityResult {
  const problems: (
    | InvalidStoredProposalProblem
    | InvalidStoredOperationRevisionProblem
  )[] = [];

  for (const revision of Object.values(document.revisions).sort((left, right) =>
    compareCodeUnits(left.id, right.id),
  )) {
    if (revision.evidence.kind !== "operation") continue;
    const parent = document.revisions[revision.parentIds[0]!]!;
    const applied = semanticEngine.applyOperation({
      snapshot: parent.snapshot,
      operation: revision.evidence.operation,
    });
    if (!applied.ok) {
      problems.push({
        kind: "invalid-stored-operation-revision",
        revisionId: revision.id,
        reason: "apply-failed",
        problems: applied.problems,
      });
      continue;
    }
    if (!canonicallyEqual(applied.value.snapshot, revision.snapshot)) {
      problems.push({
        kind: "invalid-stored-operation-revision",
        revisionId: revision.id,
        reason: "snapshot-mismatch",
      });
    }
  }

  for (const proposal of Object.values(document.proposals).sort((left, right) =>
    compareCodeUnits(left.id, right.id),
  )) {
    const base = document.revisions[proposal.baseRevisionId]!;
    const target = document.revisions[proposal.targetRevisionId]!;
    const source = document.revisions[proposal.sourceRevisionId]!;
    const analyzed = semanticEngine.analyzeMerge({
      base: base.snapshot,
      left: target.snapshot,
      right: source.snapshot,
      resolutions: proposal.resolutions,
    });
    if (!analyzed.ok) {
      const draftStaleResolutions =
        proposal.status === "draft" &&
        analyzed.problems.length > 0 &&
        analyzed.problems.every(
          (problem) =>
            problem.kind === "invalid-conflict-resolution" &&
            (problem.reason === "stale-conflict" ||
              problem.reason === "duplicate-resolution"),
        );
      if (!draftStaleResolutions) {
        problems.push({
          kind: "invalid-stored-proposal",
          proposalId: proposal.id,
          reason: "analysis-failed",
          problems: analyzed.problems,
        });
      }
      continue;
    }
    if (proposal.status !== "merged") continue;
    if (analyzed.value.conflicts.length > 0) {
      problems.push({
        kind: "invalid-stored-proposal",
        proposalId: proposal.id,
        reason: "finalized-has-conflicts",
        conflictIds: analyzed.value.conflicts.map(({ id }) => id),
      });
      continue;
    }
    const invalidValidation = analyzed.value.validation.flatMap((entry) =>
      entry.ok ? [] : entry.problems,
    );
    if (analyzed.value.validation.some((entry) => !entry.ok)) {
      problems.push({
        kind: "invalid-stored-proposal",
        proposalId: proposal.id,
        reason: "finalized-validation-failed",
        problems: invalidValidation,
      });
      continue;
    }
    const finalizedRevision = document.revisions[proposal.finalizedRevisionId]!;
    if (
      !canonicallyEqual(
        analyzed.value.proposedSnapshot,
        finalizedRevision.snapshot,
      )
    ) {
      problems.push({
        kind: "invalid-stored-proposal",
        proposalId: proposal.id,
        reason: "finalized-snapshot-mismatch",
      });
    }
  }

  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, value: document };
}

async function validateStoredSqlRevisions(
  document: ProjectDocumentV1,
): Promise<readonly InvalidStoredSqlRevisionProblem[]> {
  const problems: InvalidStoredSqlRevisionProblem[] = [];
  let replaySequence = 0;
  for (const revision of Object.values(document.revisions).sort((left, right) =>
    compareCodeUnits(left.id, right.id),
  )) {
    if (revision.evidence.kind !== "sql") continue;
    const parent = document.revisions[revision.parentIds[0]!];
    if (!parent) {
      problems.push({
        kind: "invalid-stored-sql-revision",
        revisionId: revision.id,
        reason: "analyze-failed",
      });
      continue;
    }
    const analysis = await analyzeWorkingBuffer({
      buffer: {
        projectId: document.id,
        branchId: branchId("integrity"),
        baseRevisionId: parent.id,
        sql: revision.evidence.sql,
        identityDecisions: revision.evidence.identityDecisions,
        editorSelection: null,
        paneLayout: null,
        updatedAt: revision.createdAt,
      },
      branchHeadRevisionId: parent.id,
      baseSnapshot: parent.snapshot,
      importSql: postgresSchema.importSql,
      nextObjectId: () => objectId(`sql_integrity_${++replaySequence}`),
      compareSnapshots: semanticEngine.compareSnapshots,
    });
    if (analysis.candidateSnapshot === null) {
      problems.push({
        kind: "invalid-stored-sql-revision",
        revisionId: revision.id,
        reason: "analyze-failed",
      });
      continue;
    }
    if (analysis.identityQuestions.length > 0) {
      problems.push({
        kind: "invalid-stored-sql-revision",
        revisionId: revision.id,
        reason: "unresolved-identity-question",
      });
      continue;
    }
    if (analysis.changeCount === 0) {
      problems.push({
        kind: "invalid-stored-sql-revision",
        revisionId: revision.id,
        reason: "empty-diff",
      });
      continue;
    }
    const remapped = remapMatchingAddresses(
      revision.snapshot,
      analysis.candidateSnapshot,
    );
    if (!canonicallyEqual(remapped, revision.snapshot)) {
      problems.push({
        kind: "invalid-stored-sql-revision",
        revisionId: revision.id,
        reason: "snapshot-mismatch",
      });
    }
  }
  return problems;
}

export function validateProjectDocumentIntegritySync(
  input: unknown,
): ProjectIntegrityResult {
  const parsed = parseProjectDocument(input);
  if (!parsed.ok) return parsed;
  return validateReplayableEvidence(parsed.value);
}

export async function validateProjectDocumentIntegrity(
  input: unknown,
): Promise<ProjectIntegrityResult> {
  const parsed = validateProjectDocumentIntegritySync(input);
  if (!parsed.ok) return parsed;
  const sqlProblems = await validateStoredSqlRevisions(parsed.value);
  return sqlProblems.length > 0
    ? { ok: false, problems: sqlProblems }
    : parsed;
}
