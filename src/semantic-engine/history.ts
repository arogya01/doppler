import type { BranchId, ProposalId, RevisionId } from "./ids";
import type { ValidatedSchemaSnapshot } from "./model";
import type { SchemaOperation } from "./operations";

export interface ImportRevisionEvidence {
  readonly kind: "import";
}

export interface OperationRevisionEvidence {
  readonly kind: "operation";
  readonly operation: SchemaOperation;
}

export interface MergeRevisionEvidence {
  readonly kind: "merge";
  readonly proposalId: ProposalId;
  readonly baseRevisionId: RevisionId;
  readonly leftRevisionId: RevisionId;
  readonly rightRevisionId: RevisionId;
}

export type RevisionEvidence =
  | ImportRevisionEvidence
  | OperationRevisionEvidence
  | MergeRevisionEvidence;

interface RevisionFields {
  readonly id: RevisionId;
  readonly snapshot: ValidatedSchemaSnapshot;
  readonly createdAt: string;
}

export type SchemaRevision =
  | (RevisionFields & {
      readonly parentIds: readonly [];
      readonly evidence: ImportRevisionEvidence;
    })
  | (RevisionFields & {
      readonly parentIds: readonly [RevisionId];
      readonly evidence: OperationRevisionEvidence;
    })
  | (RevisionFields & {
      readonly parentIds: readonly [RevisionId, RevisionId];
      readonly evidence: MergeRevisionEvidence;
    });

export interface Branch {
  readonly id: BranchId;
  readonly name: string;
  readonly headRevisionId: RevisionId;
}

export interface MissingRevisionProblem {
  readonly kind: "missing-revision";
  readonly revisionId: RevisionId;
}

export interface MissingParentRevisionProblem {
  readonly kind: "missing-parent-revision";
  readonly revisionId: RevisionId;
  readonly parentRevisionId: RevisionId;
}

export interface RevisionKeyMismatchProblem {
  readonly kind: "revision-key-mismatch";
  readonly registryRevisionId: RevisionId;
  readonly revisionId: RevisionId;
}

export interface DuplicateParentRevisionProblem {
  readonly kind: "duplicate-parent-revision";
  readonly revisionId: RevisionId;
  readonly parentRevisionId: RevisionId;
}

export interface EvidenceParentCountMismatchProblem {
  readonly kind: "evidence-parent-count-mismatch";
  readonly revisionId: RevisionId;
  readonly evidenceKind: RevisionEvidence["kind"];
  readonly parentCount: number;
}

export interface RevisionCycleProblem {
  readonly kind: "revision-cycle";
  readonly revisionIds: readonly RevisionId[];
}

export interface MissingBranchHeadProblem {
  readonly kind: "missing-branch-head";
  readonly branchId: BranchId;
  readonly revisionId: RevisionId;
}

export interface DuplicateBranchNameProblem {
  readonly kind: "duplicate-branch-name";
  readonly name: string;
  readonly branchIds: readonly BranchId[];
}

export interface BranchKeyMismatchProblem {
  readonly kind: "branch-key-mismatch";
  readonly registryBranchId: BranchId;
  readonly branchId: BranchId;
}

export interface BlankBranchNameProblem {
  readonly kind: "blank-branch-name";
  readonly branchId: BranchId;
}

export interface EmptyOperationRevisionProblem {
  readonly kind: "empty-operation-revision";
  readonly revisionId: RevisionId;
  readonly parentRevisionId: RevisionId;
}

export interface NoMergeBaseProblem {
  readonly kind: "no-merge-base";
  readonly leftRevisionId: RevisionId;
  readonly rightRevisionId: RevisionId;
}

export interface AmbiguousMergeBaseProblem {
  readonly kind: "ambiguous-merge-base";
  readonly leftRevisionId: RevisionId;
  readonly rightRevisionId: RevisionId;
  readonly candidateRevisionIds: readonly RevisionId[];
}

export type HistoryProblem =
  | MissingRevisionProblem
  | MissingParentRevisionProblem
  | RevisionKeyMismatchProblem
  | DuplicateParentRevisionProblem
  | EvidenceParentCountMismatchProblem
  | RevisionCycleProblem
  | MissingBranchHeadProblem
  | DuplicateBranchNameProblem
  | BranchKeyMismatchProblem
  | BlankBranchNameProblem
  | EmptyOperationRevisionProblem
  | NoMergeBaseProblem
  | AmbiguousMergeBaseProblem;

export type HistoryResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly HistoryProblem[] };

export interface ValidatedHistory {
  readonly revisions: Readonly<Record<RevisionId, SchemaRevision>>;
  readonly branches: Readonly<Record<BranchId, Branch>>;
}

function ownRevision(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  id: RevisionId,
): SchemaRevision | undefined {
  return Object.prototype.hasOwnProperty.call(revisions, id)
    ? revisions[id]
    : undefined;
}

function ownBranch(
  branches: Readonly<Record<BranchId, Branch>>,
  id: BranchId,
): Branch | undefined {
  return Object.prototype.hasOwnProperty.call(branches, id)
    ? branches[id]
    : undefined;
}

function canonicalJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalJsonValue);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [
          key,
          canonicalJsonValue((value as Record<string, unknown>)[key]),
        ]),
    );
  }

  return value;
}

function snapshotsEqual(
  left: ValidatedSchemaSnapshot,
  right: ValidatedSchemaSnapshot,
): boolean {
  return (
    JSON.stringify(canonicalJsonValue(left)) ===
    JSON.stringify(canonicalJsonValue(right))
  );
}

function ancestorIds(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  startId: RevisionId,
): ReadonlySet<RevisionId> {
  const ancestors = new Set<RevisionId>();
  const pending = [startId];

  while (pending.length > 0) {
    const id = pending.pop()!;

    if (ancestors.has(id)) {
      continue;
    }

    ancestors.add(id);
    const revision = ownRevision(revisions, id);
    if (revision) {
      pending.push(...revision.parentIds);
    }
  }

  return ancestors;
}

export function validateHistory(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  branches: Readonly<Record<BranchId, Branch>>,
): HistoryResult<ValidatedHistory> {
  const problems: HistoryProblem[] = [];

  for (const key of Object.keys(revisions).sort()) {
    const revision = ownRevision(revisions, key as RevisionId)!;
    if (revision.id !== key) {
      problems.push({
        kind: "revision-key-mismatch",
        registryRevisionId: key as RevisionId,
        revisionId: revision.id,
      });
    }

    const expectedParentCount =
      revision.evidence.kind === "import"
        ? 0
        : revision.evidence.kind === "operation"
          ? 1
          : 2;
    if (revision.parentIds.length !== expectedParentCount) {
      problems.push({
        kind: "evidence-parent-count-mismatch",
        revisionId: revision.id,
        evidenceKind: revision.evidence.kind,
        parentCount: revision.parentIds.length,
      });
    }

    const seenParentIds = new Set<RevisionId>();
    for (const parentRevisionId of revision.parentIds) {
      if (seenParentIds.has(parentRevisionId)) {
        problems.push({
          kind: "duplicate-parent-revision",
          revisionId: revision.id,
          parentRevisionId,
        });
        continue;
      }

      seenParentIds.add(parentRevisionId);
      if (!ownRevision(revisions, parentRevisionId)) {
        problems.push({
          kind: "missing-parent-revision",
          revisionId: revision.id,
          parentRevisionId,
        });
      }
    }

    if (
      revision.evidence.kind === "operation" &&
      revision.parentIds.length === 1
    ) {
      const parent = ownRevision(revisions, revision.parentIds[0]!);
      if (parent && snapshotsEqual(revision.snapshot, parent.snapshot)) {
        problems.push({
          kind: "empty-operation-revision",
          revisionId: revision.id,
          parentRevisionId: parent.id,
        });
      }
    }
  }

  const state = new Map<RevisionId, "visiting" | "visited">();
  const path: RevisionId[] = [];
  const reportedCycles = new Set<string>();

  function visit(revisionId: RevisionId): void {
    if (state.get(revisionId) === "visited") {
      return;
    }

    if (state.get(revisionId) === "visiting") {
      const start = path.indexOf(revisionId);
      const revisionIds = path.slice(start).sort();
      const key = JSON.stringify(revisionIds);
      if (!reportedCycles.has(key)) {
        reportedCycles.add(key);
        problems.push({ kind: "revision-cycle", revisionIds });
      }
      return;
    }

    const revision = ownRevision(revisions, revisionId);
    if (!revision) {
      return;
    }

    state.set(revisionId, "visiting");
    path.push(revisionId);
    for (const parentId of [...revision.parentIds].sort()) {
      visit(parentId);
    }
    path.pop();
    state.set(revisionId, "visited");
  }

  for (const key of Object.keys(revisions).sort()) {
    visit(key as RevisionId);
  }

  const branchIdsByName = new Map<string, BranchId[]>();
  for (const key of Object.keys(branches).sort()) {
    const branch = ownBranch(branches, key as BranchId)!;
    if (branch.id !== key) {
      problems.push({
        kind: "branch-key-mismatch",
        registryBranchId: key as BranchId,
        branchId: branch.id,
      });
    }

    if (branch.name.trim().length === 0) {
      problems.push({ kind: "blank-branch-name", branchId: branch.id });
    }

    const branchIds = branchIdsByName.get(branch.name) ?? [];
    branchIds.push(branch.id);
    branchIdsByName.set(branch.name, branchIds);

    if (!ownRevision(revisions, branch.headRevisionId)) {
      problems.push({
        kind: "missing-branch-head",
        branchId: branch.id,
        revisionId: branch.headRevisionId,
      });
    }
  }

  for (const name of [...branchIdsByName.keys()].sort()) {
    const branchIds = branchIdsByName.get(name)!.sort();
    if (branchIds.length > 1) {
      problems.push({ kind: "duplicate-branch-name", name, branchIds });
    }
  }

  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, value: { revisions, branches } };
}

export function findMergeBase(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  leftRevisionId: RevisionId,
  rightRevisionId: RevisionId,
): HistoryResult<RevisionId> {
  for (const revisionId of [leftRevisionId, rightRevisionId]) {
    if (!ownRevision(revisions, revisionId)) {
      return {
        ok: false,
        problems: [{ kind: "missing-revision", revisionId }],
      };
    }
  }

  const history = validateHistory(revisions, {});
  if (!history.ok) {
    return history;
  }

  const leftAncestors = ancestorIds(revisions, leftRevisionId);
  const rightAncestors = ancestorIds(revisions, rightRevisionId);
  const commonAncestors = [...leftAncestors].filter((id) =>
    rightAncestors.has(id),
  );
  const ancestorsByCandidate = new Map(
    commonAncestors.map((id) => [id, ancestorIds(revisions, id)]),
  );
  const nearest = commonAncestors
    .filter(
      (candidateId) =>
        !commonAncestors.some(
          (otherId) =>
            otherId !== candidateId &&
            ancestorsByCandidate.get(otherId)!.has(candidateId),
        ),
    )
    .sort();

  if (nearest.length === 0) {
    return {
      ok: false,
      problems: [
        { kind: "no-merge-base", leftRevisionId, rightRevisionId },
      ],
    };
  }

  if (nearest.length > 1) {
    return {
      ok: false,
      problems: [
        {
          kind: "ambiguous-merge-base",
          leftRevisionId,
          rightRevisionId,
          candidateRevisionIds: nearest,
        },
      ],
    };
  }

  return { ok: true, value: nearest[0]! };
}
