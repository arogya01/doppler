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

export interface MissingMergeEvidenceRevisionProblem {
  readonly kind: "missing-merge-evidence-revision";
  readonly revisionId: RevisionId;
  readonly field: "baseRevisionId" | "leftRevisionId" | "rightRevisionId";
  readonly referencedRevisionId: RevisionId;
}

export interface MergeParentOrderMismatchProblem {
  readonly kind: "merge-parent-order-mismatch";
  readonly revisionId: RevisionId;
  readonly parentRevisionIds: readonly RevisionId[];
  readonly leftRevisionId: RevisionId;
  readonly rightRevisionId: RevisionId;
}

export interface MergeBaseMismatchProblem {
  readonly kind: "merge-base-mismatch";
  readonly revisionId: RevisionId;
  readonly baseRevisionId: RevisionId;
  readonly actualBaseRevisionId: RevisionId;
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
  | MissingMergeEvidenceRevisionProblem
  | MergeParentOrderMismatchProblem
  | MergeBaseMismatchProblem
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

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalJsonValue);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort(compareCodeUnits)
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

interface StructuralHistoryValidation {
  readonly problems: readonly HistoryProblem[];
  readonly topologicalOrder: readonly RevisionId[];
}

function validateHistoryStructure(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  branches: Readonly<Record<BranchId, Branch>>,
): StructuralHistoryValidation {
  const problems: HistoryProblem[] = [];
  const revisionKeys = Object.keys(revisions).sort(
    compareCodeUnits,
  ) as RevisionId[];
  const childIdsByParentId = new Map<RevisionId, RevisionId[]>();
  const remainingParentCounts = new Map<RevisionId, number>();

  for (const key of revisionKeys) {
    const revision = ownRevision(revisions, key)!;
    if (revision.id !== key) {
      problems.push({
        kind: "revision-key-mismatch",
        registryRevisionId: key,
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
    let existingParentCount = 0;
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
      } else {
        existingParentCount += 1;
        const children = childIdsByParentId.get(parentRevisionId) ?? [];
        children.push(key);
        childIdsByParentId.set(parentRevisionId, children);
      }
    }
    remainingParentCounts.set(key, existingParentCount);

    if (revision.evidence.kind === "merge") {
      const referencedFields = [
        "baseRevisionId",
        "leftRevisionId",
        "rightRevisionId",
      ] as const;
      for (const field of referencedFields) {
        const referencedRevisionId = revision.evidence[field];
        if (!ownRevision(revisions, referencedRevisionId)) {
          problems.push({
            kind: "missing-merge-evidence-revision",
            revisionId: revision.id,
            field,
            referencedRevisionId,
          });
        }
      }

      if (
        revision.parentIds.length === 2 &&
        (revision.parentIds[0] !== revision.evidence.leftRevisionId ||
          revision.parentIds[1] !== revision.evidence.rightRevisionId)
      ) {
        problems.push({
          kind: "merge-parent-order-mismatch",
          revisionId: revision.id,
          parentRevisionIds: [...revision.parentIds],
          leftRevisionId: revision.evidence.leftRevisionId,
          rightRevisionId: revision.evidence.rightRevisionId,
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

  const pending = revisionKeys.filter(
    (id) => remainingParentCounts.get(id) === 0,
  );
  const topologicalOrder: RevisionId[] = [];
  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    const parentId = pending[cursor]!;
    topologicalOrder.push(parentId);
    for (const childId of childIdsByParentId.get(parentId) ?? []) {
      const remaining = remainingParentCounts.get(childId)! - 1;
      remainingParentCounts.set(childId, remaining);
      if (remaining === 0) {
        pending.push(childId);
      }
    }
  }

  if (topologicalOrder.length !== revisionKeys.length) {
    const revisionIds = revisionKeys.filter(
      (id) => (remainingParentCounts.get(id) ?? 0) > 0,
    );
    problems.push({ kind: "revision-cycle", revisionIds });
  }

  const branchIdsByName = new Map<string, BranchId[]>();
  for (const key of Object.keys(branches).sort(compareCodeUnits)) {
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

  for (const name of [...branchIdsByName.keys()].sort(compareCodeUnits)) {
    const branchIds = branchIdsByName.get(name)!.sort(compareCodeUnits);
    if (branchIds.length > 1) {
      problems.push({ kind: "duplicate-branch-name", name, branchIds });
    }
  }

  return { problems, topologicalOrder };
}

function mergeBaseInValidHistory(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  topologicalOrder: readonly RevisionId[],
  leftRevisionId: RevisionId,
  rightRevisionId: RevisionId,
): HistoryResult<RevisionId> {
  const leftAncestors = ancestorIds(revisions, leftRevisionId);
  const rightAncestors = ancestorIds(revisions, rightRevisionId);
  const commonAncestors = new Set(
    [...leftAncestors].filter((id) => rightAncestors.has(id)),
  );
  const dominated = new Set<RevisionId>();
  const hasCommonDescendant = new Set<RevisionId>();

  for (let index = topologicalOrder.length - 1; index >= 0; index -= 1) {
    const revisionId = topologicalOrder[index]!;
    if (
      !commonAncestors.has(revisionId) &&
      !hasCommonDescendant.has(revisionId)
    ) {
      continue;
    }

    const revision = ownRevision(revisions, revisionId)!;
    for (const parentId of revision.parentIds) {
      if (commonAncestors.has(parentId)) {
        dominated.add(parentId);
      }
      hasCommonDescendant.add(parentId);
    }
  }

  const nearest = [...commonAncestors]
    .filter((id) => !dominated.has(id))
    .sort(compareCodeUnits);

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

export function validateHistory(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  branches: Readonly<Record<BranchId, Branch>>,
): HistoryResult<ValidatedHistory> {
  const structural = validateHistoryStructure(revisions, branches);
  if (structural.problems.length > 0) {
    return { ok: false, problems: structural.problems };
  }

  const provenanceProblems: HistoryProblem[] = [];
  for (const key of Object.keys(revisions).sort(compareCodeUnits)) {
    const revision = ownRevision(revisions, key as RevisionId)!;
    if (revision.evidence.kind !== "merge") {
      continue;
    }

    const mergeBase = mergeBaseInValidHistory(
      revisions,
      structural.topologicalOrder,
      revision.evidence.leftRevisionId,
      revision.evidence.rightRevisionId,
    );
    if (!mergeBase.ok) {
      provenanceProblems.push(...mergeBase.problems);
    } else if (mergeBase.value !== revision.evidence.baseRevisionId) {
      provenanceProblems.push({
        kind: "merge-base-mismatch",
        revisionId: revision.id,
        baseRevisionId: revision.evidence.baseRevisionId,
        actualBaseRevisionId: mergeBase.value,
      });
    }
  }

  return provenanceProblems.length > 0
    ? { ok: false, problems: provenanceProblems }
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

  const structural = validateHistoryStructure(revisions, {});

  return mergeBaseInValidHistory(
    revisions,
    structural.topologicalOrder,
    leftRevisionId,
    rightRevisionId,
  );
}
