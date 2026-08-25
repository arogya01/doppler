import { objectKindRegistry } from "../object-kinds/registry";
import {
  createSemanticEngine,
  type ConflictId,
  type ProposalId,
  type SemanticProblem,
} from "../semantic-engine";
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

export type ProjectIntegrityProblem =
  | ProjectFormatProblem
  | InvalidStoredProposalProblem;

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

export function validateProjectDocumentIntegrity(
  input: unknown,
): ProjectIntegrityResult {
  const parsed = parseProjectDocument(input);
  if (!parsed.ok) return parsed;
  const document = parsed.value;
  const problems: InvalidStoredProposalProblem[] = [];

  for (const proposal of Object.values(document.proposals).sort((left, right) =>
    compareCodeUnits(left.id, right.id),
  )) {
    const base = document.revisions[proposal.baseRevisionId]!;
    const left = document.revisions[proposal.leftRevisionId]!;
    const right = document.revisions[proposal.rightRevisionId]!;
    const analyzed = semanticEngine.analyzeMerge({
      base: base.snapshot,
      left: left.snapshot,
      right: right.snapshot,
      resolutions: proposal.resolutions,
    });
    if (!analyzed.ok) {
      problems.push({
        kind: "invalid-stored-proposal",
        proposalId: proposal.id,
        reason: "analysis-failed",
        problems: analyzed.problems,
      });
      continue;
    }
    if (proposal.status !== "finalized") continue;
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
