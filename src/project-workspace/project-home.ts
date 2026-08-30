import type {
  Branch,
  BranchId,
  ProposalId,
  RevisionId,
  SchemaRevision,
} from "../semantic-engine";
import type { MergeRequestUiStatus } from "./merge-request-status";
import type { ProjectDocumentV1 } from "./project-document";
import type { WorkingBufferAnalysis, WorkingBufferState } from "./working-buffer";
import type { WorkingBufferRecord } from "./working-buffer";

export type ContinueWorkingCard =
  | {
      readonly kind: "working-changes";
      readonly branchId: BranchId;
      readonly branchName: string;
      readonly changeCount: number;
      readonly state: WorkingBufferState;
    }
  | {
      readonly kind: "recent-branch";
      readonly branchId: BranchId;
      readonly branchName: string;
    }
  | { readonly kind: "create-branch" };

export type HomeBranchNextAction =
  | "open-workbench"
  | "open-merge-request"
  | "continue-working";

export interface ProjectHomeBranchRow {
  readonly id: BranchId;
  readonly name: string;
  readonly headRevisionId: RevisionId;
  readonly headMessage: string;
  readonly aheadCount: number;
  readonly behindCount: number;
  readonly workingChangeCount: number;
  readonly nextAction: HomeBranchNextAction;
}

interface ProjectHomeMergeRequestRowBase {
  readonly id: ProposalId;
  readonly title: string;
  readonly sourceBranchName: string;
  readonly targetBranchName: string;
  readonly conflictCount: number;
  readonly sourceRevisionId: RevisionId;
  readonly targetRevisionId: RevisionId;
}

export type ProjectHomeMergeRequestAge =
  | {
      readonly ageKind: "known";
      readonly createdAt: string;
      readonly ageLabel: string;
    }
  | {
      readonly ageKind: "unavailable";
      readonly createdAt: null;
      readonly ageLabel: "Age unavailable";
    };

export type ProjectHomeActiveMergeRequestRow =
  ProjectHomeMergeRequestRowBase &
  ProjectHomeMergeRequestAge & {
  readonly status: Exclude<MergeRequestUiStatus, "merged">;
  readonly finalizedRevisionId?: never;
};

export type ProjectHomeMergedMergeRequestRow =
  ProjectHomeMergeRequestRowBase &
  ProjectHomeMergeRequestAge & {
  readonly status: "merged";
  readonly finalizedRevisionId: RevisionId;
};

export type ProjectHomeMergeRequestRow =
  | ProjectHomeActiveMergeRequestRow
  | ProjectHomeMergedMergeRequestRow;

export interface ProjectHomeRevisionRow {
  readonly id: RevisionId;
  readonly message: string;
  readonly branchName: string;
  readonly authorLabel: "Local user";
  readonly createdAt: string;
  readonly relativeTimeLabel: string;
  readonly parentCount: number;
  readonly abbreviatedId: string;
}

export interface DirtyWorkingBuffer {
  readonly buffer: WorkingBufferRecord;
  readonly analysis: WorkingBufferAnalysis | null;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function abbreviatedRevisionId(id: RevisionId): string {
  return id.slice(-12);
}

export function formatAge(from: string, now: string): string {
  const fromMs = Date.parse(from);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(fromMs) || !Number.isFinite(nowMs)) {
    return "0 minutes ago";
  }
  const minutes = Math.floor(Math.max(0, nowMs - fromMs) / 60_000);
  if (minutes < 1) return "0 minutes ago";
  if (minutes === 1) return "1 minute ago";
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours === 1) return "1 hour ago";
  if (hours < 24) return `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

export function isDirtyWorkingBuffer(
  buffer: WorkingBufferRecord,
  headSql: string,
): boolean {
  return buffer.identityDecisions.length > 0 || buffer.sql !== headSql;
}

export function selectContinueWorking(
  document: ProjectDocumentV1,
  dirtyBuffers: Readonly<Record<string, DirtyWorkingBuffer>>,
): ContinueWorkingCard {
  const dirty = Object.values(document.branches)
    .filter((branch) => Object.prototype.hasOwnProperty.call(dirtyBuffers, branch.id))
    .sort((left, right) => {
      const leftUpdated = dirtyBuffers[left.id]!.buffer.updatedAt;
      const rightUpdated = dirtyBuffers[right.id]!.buffer.updatedAt;
      return (
        compareCodeUnits(rightUpdated, leftUpdated) ||
        compareCodeUnits(left.name, right.name) ||
        compareCodeUnits(left.id, right.id)
      );
    });
  const latestDirty = dirty[0];
  if (latestDirty) {
    const entry = dirtyBuffers[latestDirty.id]!;
    return {
      kind: "working-changes",
      branchId: latestDirty.id,
      branchName: latestDirty.name,
      changeCount: entry.analysis?.changeCount ?? 0,
      state: entry.analysis?.state ?? "invalid-sql",
    };
  }
  const branches = Object.values(document.branches);
  if (branches.length === 0) return { kind: "create-branch" };
  const latest = [...branches].sort((left, right) => {
    const leftRevision = revisionOf(document, left);
    const rightRevision = revisionOf(document, right);
    return (
      compareCodeUnits(rightRevision.createdAt, leftRevision.createdAt) ||
      compareCodeUnits(left.name, right.name) ||
      compareCodeUnits(left.id, right.id)
    );
  })[0]!;
  return {
    kind: "recent-branch",
    branchId: latest.id,
    branchName: latest.name,
  };
}

function revisionOf(document: ProjectDocumentV1, branch: Branch): SchemaRevision {
  return document.revisions[branch.headRevisionId]!;
}

function ancestorIds(
  document: ProjectDocumentV1,
  startId: RevisionId,
): ReadonlySet<RevisionId> {
  const ancestors = new Set<RevisionId>();
  const pending = [startId];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (ancestors.has(id)) continue;
    ancestors.add(id);
    const revision = Object.prototype.hasOwnProperty.call(document.revisions, id)
      ? document.revisions[id]
      : undefined;
    if (revision) pending.push(...revision.parentIds);
  }
  return ancestors;
}

export function branchNameForRevision(
  document: ProjectDocumentV1,
  revisionId: RevisionId,
): string {
  const heads = Object.values(document.branches)
    .filter((branch) => branch.headRevisionId === revisionId)
    .sort(
      (left, right) =>
        compareCodeUnits(left.name, right.name) || compareCodeUnits(left.id, right.id),
    );
  if (heads[0]) return heads[0].name;
  const containing = Object.values(document.branches)
    .filter((branch) => ancestorIds(document, branch.headRevisionId).has(revisionId))
    .sort(
      (left, right) =>
        compareCodeUnits(left.name, right.name) || compareCodeUnits(left.id, right.id),
    );
  return containing[0]?.name ?? "";
}

export function nextBranchAction(input: {
  readonly dirty: boolean;
  readonly hasOpenMergeRequest: boolean;
}): HomeBranchNextAction {
  if (input.dirty) return "continue-working";
  if (input.hasOpenMergeRequest) return "open-merge-request";
  return "open-workbench";
}

export interface AssembleProjectHomeInput {
  readonly document: ProjectDocumentV1;
  readonly relations: Readonly<
    Record<string, { readonly ahead: number; readonly behind: number }>
  >;
  readonly dirtyBuffers: Readonly<Record<string, DirtyWorkingBuffer>>;
  readonly mergeRequests: readonly ProjectHomeMergeRequestRow[];
  readonly viewedAt: string;
}

export function assembleProjectHomeView(input: AssembleProjectHomeInput): {
  readonly kind: "project-home";
  readonly projectId: ProjectDocumentV1["id"];
  readonly name: string;
  readonly defaultTargetBranchId: BranchId;
  readonly defaultTargetBranchName: string;
  readonly saveState: "saved";
  readonly continueWorking: ContinueWorkingCard;
  readonly branches: readonly ProjectHomeBranchRow[];
  readonly mergeRequests: readonly ProjectHomeMergeRequestRow[];
  readonly recentRevisions: readonly ProjectHomeRevisionRow[];
} {
  const { document, relations, dirtyBuffers, mergeRequests, viewedAt } = input;
  const defaultTarget = document.branches[document.defaultTargetBranchId];
  const openSourceIds = new Set(
    mergeRequests
      .filter((request) => request.status !== "merged")
      .map((request) => {
        const match = Object.values(document.branches).find(
          (branch) => branch.name === request.sourceBranchName,
        );
        return match?.id;
      })
      .filter((id): id is BranchId => id !== undefined),
  );
  const branches = Object.values(document.branches)
    .map((branch) => {
      const head = document.revisions[branch.headRevisionId]!;
      const relation = relations[branch.id] ?? { ahead: 0, behind: 0 };
      const dirty = Object.prototype.hasOwnProperty.call(dirtyBuffers, branch.id);
      return {
        id: branch.id,
        name: branch.name,
        headRevisionId: branch.headRevisionId,
        headMessage: head.message,
        aheadCount: relation.ahead,
        behindCount: relation.behind,
        workingChangeCount: dirtyBuffers[branch.id]?.analysis?.changeCount ?? 0,
        nextAction: nextBranchAction({
          dirty,
          hasOpenMergeRequest: openSourceIds.has(branch.id),
        }),
      };
    })
    .sort(
      (left, right) =>
        compareCodeUnits(left.name, right.name) ||
        compareCodeUnits(left.id, right.id),
    );
  const recentRevisions = Object.values(document.revisions)
    .slice()
    .sort(
      (left, right) =>
        compareCodeUnits(right.createdAt, left.createdAt) ||
        compareCodeUnits(right.id, left.id),
    )
    .map((revision) => ({
      id: revision.id,
      message: revision.message,
      branchName: branchNameForRevision(document, revision.id),
      authorLabel: "Local user" as const,
      createdAt: revision.createdAt,
      relativeTimeLabel: formatAge(revision.createdAt, viewedAt),
      parentCount: revision.parentIds.length,
      abbreviatedId: abbreviatedRevisionId(revision.id),
    }));
  return {
    kind: "project-home",
    projectId: document.id,
    name: document.name,
    defaultTargetBranchId: document.defaultTargetBranchId,
    defaultTargetBranchName: defaultTarget?.name ?? "",
    saveState: "saved",
    continueWorking: selectContinueWorking(document, dirtyBuffers),
    branches,
    mergeRequests: [...mergeRequests].sort(
      (left, right) => compareCodeUnits(left.id, right.id),
    ),
    recentRevisions,
  };
}
