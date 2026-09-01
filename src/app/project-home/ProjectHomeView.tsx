import { useState } from "react";
import type {
  ContinueWorkingCard,
  ProjectHomeMergeRequestRow,
  WorkspaceView,
} from "../../project-workspace/commands";
import { mergeRequestStatusLabel } from "../../project-workspace/merge-request-status";
import type { WorkingBufferState } from "../../project-workspace/working-buffer";
import type { BranchId, ProposalId, RevisionId } from "../../semantic-engine";

type ProjectHome = Extract<WorkspaceView, { kind: "project-home" }>;

interface ProjectHomeViewProps {
  readonly view: ProjectHome;
  readonly pending: boolean;
  readonly onOpenWorkbench: (branchId: BranchId) => void;
  readonly onCreateBranch: () => void;
  readonly onCompareBranches: () => void;
  readonly onOpenMergeRequest: (proposalId: ProposalId) => void;
  readonly onExportProject: () => void;
  readonly onExportSchema: (revisionId: RevisionId) => void;
  readonly onExportMigration: (fromRevisionId: RevisionId, toRevisionId: RevisionId) => void;
}

function workingStateLabel(state: WorkingBufferState): string {
  switch (state) {
    case "invalid-sql":
      return "Invalid SQL";
    case "unsupported-sql":
      return "Unsupported SQL";
    case "invalid-schema":
      return "Invalid schema";
    case "unresolved-identity-question":
      return "Unresolved identity question";
    case "out-of-date":
      return "Out of date";
    case "valid-working-changes":
    case "clean":
      return "Schema valid";
  }
}

function relationLabel(ahead: number, behind: number): string {
  const parts: string[] = [];
  if (ahead > 0) {
    parts.push(`${ahead} revision${ahead === 1 ? "" : "s"} ahead`);
  }
  if (behind > 0) {
    parts.push(`${behind} revision${behind === 1 ? "" : "s"} behind`);
  }
  return parts.length > 0 ? parts.join(", ") : "Up to date";
}

function continueHeading(card: ContinueWorkingCard): string {
  if (card.kind === "create-branch") return "Create a branch";
  if (card.kind === "working-changes") {
    return `Continue working on ${card.branchName}`;
  }
  return `Continue working on ${card.branchName}`;
}

function MergedExports({
  request,
  pending,
  onExportSchema,
  onExportMigration,
}: {
  readonly request: ProjectHomeMergeRequestRow;
  readonly pending: boolean;
  readonly onExportSchema: (revisionId: RevisionId) => void;
  readonly onExportMigration: (fromRevisionId: RevisionId, toRevisionId: RevisionId) => void;
}) {
  const [fromSide, setFromSide] = useState<"target" | "source">("target");
  const fromRevisionId =
    fromSide === "target" ? request.targetRevisionId : request.sourceRevisionId;
  const toRevisionId = request.finalizedRevisionId;
  if (!fromRevisionId || !toRevisionId) return null;
  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-neutral-200 pt-4 sm:flex-row sm:items-end">
      <button
        type="button"
        className="secondary-button"
        disabled={pending}
        onClick={() => onExportSchema(toRevisionId)}
      >
        Export {request.targetBranchName} schema
      </button>
      <label className="field-label grid gap-2">
        Migration starting branch
        <select
          className="field"
          value={fromSide}
          onChange={(event) => setFromSide(event.target.value as "target" | "source")}
        >
          <option value="target">{request.targetBranchName}</option>
          <option value="source">{request.sourceBranchName}</option>
        </select>
      </label>
      <button
        type="button"
        className="secondary-button"
        disabled={pending}
        onClick={() => onExportMigration(fromRevisionId, toRevisionId)}
      >
        Export migration
      </button>
    </div>
  );
}

function RevisionGraph({ parentCount }: { readonly parentCount: number }) {
  const merge = parentCount >= 2;
  return (
    <svg
      aria-label="Revision graph"
      data-parent-count={parentCount}
      width="12"
      height="24"
      viewBox="0 0 12 24"
      className="revision-graph"
    >
      <circle cx="6" cy="12" r="3.5" fill="currentColor" />
      {merge ? (
        <>
          <circle cx="3" cy="5" r="2" fill="currentColor" />
          <circle cx="9" cy="5" r="2" fill="currentColor" />
          <path
            d="M3 7v3c0 2 3 2 3 2M9 7v3c0 2-3 2-3 2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </>
      ) : (
        <path
          d="M6 2v7M6 16v6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

export function ProjectHomeView({
  view,
  pending,
  onOpenWorkbench,
  onCreateBranch,
  onCompareBranches,
  onOpenMergeRequest,
  onExportProject,
  onExportSchema,
  onExportMigration,
}: ProjectHomeViewProps) {
  const continueCard = view.continueWorking;
  const continueBranchId =
    continueCard.kind === "create-branch" ? null : continueCard.branchId;

  const openMergeRequests = view.mergeRequests.filter(
    (request) => request.status !== "merged",
  ).length;
  const conflictCount = view.mergeRequests.reduce(
    (total, request) => total + request.conflictCount,
    0,
  );

  return (
    <section aria-labelledby="project-home-heading" className="page-view">
      <div className="page-band">
        <div className="page-band-row">
          <div className="min-w-0">
            <p className="page-eyebrow">Project</p>
            <h1 id="project-home-heading" className="page-title">
              {view.name}
            </h1>
            <p className="page-subtitle">
              Default target{" "}
              <span className="font-mono">{view.defaultTargetBranchName}</span>
            </p>
          </div>
          <button
            type="button"
            className="secondary-button shrink-0"
            disabled={pending}
            onClick={onExportProject}
          >
            Export project backup
          </button>
        </div>

        <div className="stat-strip mt-8">
          <div>
            <p className="stat-value">{view.branches.length}</p>
            <p className="stat-label">Branches</p>
          </div>
          <div>
            <p className="stat-value">{openMergeRequests}</p>
            <p className="stat-label">Open merge requests</p>
          </div>
          <div>
            <p className="stat-value">{conflictCount}</p>
            <p className="stat-label">Conflicts to review</p>
          </div>
          <div>
            <p className="stat-value">{view.recentRevisions.length}</p>
            <p className="stat-label">Recent revisions</p>
          </div>
        </div>
      </div>

      <section
        className="surface-card surface-card-pad"
        aria-labelledby="continue-working-heading"
      >
        <p className="card-label">Pick up where you left off</p>
        <h2 id="continue-working-heading" className="section-title mt-3 text-base">
          {continueHeading(continueCard)}
        </h2>
        {continueCard.kind === "working-changes" ? (
          <p className="muted-copy mt-2 text-sm">
            {continueCard.changeCount} working change
            {continueCard.changeCount === 1 ? "" : "s"}
            {" \u00b7 "}
            <span>{workingStateLabel(continueCard.state)}</span>
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {continueBranchId ? (
            <button
              type="button"
              className="primary-button"
              disabled={pending}
              onClick={() => onOpenWorkbench(continueBranchId)}
            >
              Open workbench
            </button>
          ) : null}
          {continueCard.kind !== "working-changes" ? (
            <button
              type="button"
              className={continueBranchId ? "secondary-button" : "primary-button"}
              disabled={pending}
              onClick={onCreateBranch}
            >
              Create branch
            </button>
          ) : null}
        </div>
      </section>

      <section className="mt-10" aria-labelledby="branches-heading">
        <div className="card-heading">
          <h2 id="branches-heading" className="section-title">
            Branches
          </h2>
          <p className="card-label">{view.branches.length} tracked</p>
        </div>
        <ul className="data-list">
          {view.branches.map((branch) => (
            <li
              key={branch.id}
              className="data-row"
              aria-label={`${branch.name}: ${branch.headMessage}`}
            >
              <div className="home-row">
                <div className="min-w-0">
                  <p className="font-medium">{branch.name}</p>
                  <p className="muted-copy mt-1 truncate text-sm">
                    {branch.headMessage}
                  </p>
                  <p className="muted-copy mt-1 text-xs">
                    {relationLabel(branch.aheadCount, branch.behindCount)}
                    {branch.nextAction === "continue-working"
                      ? " \u00b7 Working changes"
                      : ""}
                  </p>
                  <p className="mt-1 font-mono text-xs text-neutral-500" aria-hidden="true">
                    {branch.headRevisionId.slice(-12)}
                  </p>
                </div>
                <button
                  type="button"
                  className="secondary-button shrink-0"
                  disabled={pending}
                  onClick={() => {
                    if (branch.nextAction === "open-merge-request") {
                      const request = view.mergeRequests.find(
                        (entry) =>
                          entry.sourceBranchName === branch.name &&
                          entry.status !== "merged",
                      );
                      if (request) onOpenMergeRequest(request.id);
                      return;
                    }
                    onOpenWorkbench(branch.id);
                  }}
                >
                  {branch.nextAction === "open-merge-request"
                    ? "Open merge request"
                    : "Open workbench"}
                </button>
              </div>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="secondary-button mt-4"
          disabled={pending || view.branches.length < 2}
          onClick={onCompareBranches}
        >
          Compare branches
        </button>
      </section>

      <section className="mt-10" aria-labelledby="merge-requests-heading">
        <div className="card-heading">
          <h2 id="merge-requests-heading" className="section-title">
            Merge requests
          </h2>
          <p className="card-label">
            {openMergeRequests} open
          </p>
        </div>
        {view.mergeRequests.length === 0 ? (
          <p className="muted-copy text-sm">No open merge requests.</p>
        ) : (
          <ul className="data-list">
            {view.mergeRequests.map((request) => (
              <li
                key={request.id}
                className="data-row"
                aria-label={`${request.sourceBranchName} -> ${request.targetBranchName}`}
              >
                <div className="home-row">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {request.sourceBranchName} {"->"} {request.targetBranchName}
                    </p>
                    <p className="muted-copy mt-1 truncate text-sm">{request.title}</p>
                    <p className="muted-copy mt-1 text-xs">
                      {mergeRequestStatusLabel(request.status)}
                      {request.conflictCount > 0
                        ? ` \u00b7 ${request.conflictCount} conflict${request.conflictCount === 1 ? "" : "s"}`
                        : ""}
                      {" \u00b7 "}
                      {request.ageKind === "known" ? (
                        <time
                          dateTime={request.createdAt}
                          title={request.createdAt}
                        >
                          {request.ageLabel}
                        </time>
                      ) : (
                        <span>{request.ageLabel}</span>
                      )}
                    </p>
                  </div>
                  {request.status !== "merged" ? (
                    <button
                      type="button"
                      className="secondary-button shrink-0"
                      disabled={pending}
                      onClick={() => onOpenMergeRequest(request.id)}
                    >
                      Open merge request
                    </button>
                  ) : null}
                </div>
                {request.status === "merged" ? (
                  <MergedExports
                    request={request}
                    pending={pending}
                    onExportSchema={onExportSchema}
                    onExportMigration={onExportMigration}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-10" aria-labelledby="recent-revisions-heading">
        <div className="card-heading">
          <h2 id="recent-revisions-heading" className="section-title">
            Recent revisions
          </h2>
          <p className="card-label">Newest first</p>
        </div>
        <ul className="data-list">
          {view.recentRevisions.map((revision) => (
            <li
              key={revision.id}
              className="data-row"
              aria-label={revision.message}
            >
              <div className="home-row">
                <RevisionGraph parentCount={revision.parentCount} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium">{revision.message}</h3>
                  <p className="muted-copy mt-1 text-xs">
                    {revision.branchName}
                    {" \u00b7 "}
                    <span>{revision.authorLabel}</span>
                    {" \u00b7 "}
                    <time
                      dateTime={revision.createdAt}
                      title={revision.createdAt}
                    >
                      {revision.relativeTimeLabel}
                    </time>
                  </p>
                  <p className="mt-1 font-mono text-xs text-neutral-500" aria-hidden="true">
                    {revision.abbreviatedId}
                  </p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
