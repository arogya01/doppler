import { useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type { BranchId } from "../../semantic-engine";
import { cn } from "../../lib/cn";

type ProjectView = Extract<WorkspaceView, { kind: "project" }>;

interface BranchesViewProps {
  readonly view: ProjectView;
  readonly pending: boolean;
  readonly onReview: (leftBranchId: BranchId, rightBranchId: BranchId) => void;
  readonly onCompare: (leftBranchId: BranchId, rightBranchId: BranchId, leftName: string, rightName: string) => void;
  readonly onOpenProposal: (proposal: ProjectView["proposals"][number]) => void;
  readonly onExportProject: () => void;
}

export function BranchesView({
  view,
  pending,
  onReview,
  onCompare,
  onOpenProposal,
  onExportProject,
}: BranchesViewProps) {
  const candidates = view.branches.filter(({ name }) => name !== "main");
  const defaults = candidates.length >= 2 ? candidates : view.branches;
  const [leftId, setLeftId] = useState(defaults[0]?.id ?? view.branches[0]?.id ?? "");
  const [rightId, setRightId] = useState(defaults[1]?.id ?? view.branches[1]?.id ?? "");
  const canReview = leftId.length > 0 && rightId.length > 0 && leftId !== rightId;

  return (
    <section aria-labelledby="branches-heading" className="mx-auto w-full max-w-5xl">
      <p className="text-pretty text-sm font-semibold text-blue-700">Project</p>
      <div className="mt-3 flex flex-col gap-5 border-b border-slate-200 pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 id="branches-heading" className="text-balance text-3xl font-semibold sm:text-5xl">
            {view.name}
          </h1>
          <p className="mt-3 max-w-2xl text-pretty text-slate-600">
            Choose the two branch heads to compare. A review is pinned to those exact revisions.
          </p>
        </div>
        <button type="button" className="secondary-button shrink-0" onClick={onExportProject} disabled={pending}>
          Export project backup
        </button>
      </div>

      <form
        className="mt-8 grid gap-5 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-[1fr_auto_1fr] sm:items-end sm:p-7"
        onSubmit={(event) => {
          event.preventDefault();
          if (canReview) onReview(leftId as BranchId, rightId as BranchId);
        }}
      >
        <label className="grid gap-2 text-sm font-medium text-slate-700">
          Left branch
          <select className="field" value={leftId} onChange={(event) => setLeftId(event.target.value as typeof leftId)}>
            {view.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>
        <span aria-hidden="true" className="hidden pb-3 text-slate-400 sm:block">+</span>
        <label className="grid gap-2 text-sm font-medium text-slate-700">
          Right branch
          <select className="field" value={rightId} onChange={(event) => setRightId(event.target.value as typeof rightId)}>
            {view.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>
        <div className="sm:col-span-3">
          <button type="submit" className="primary-button" disabled={!canReview || pending}>
            Review merge
          </button>
          <button type="button" className="secondary-button ml-3" disabled={!canReview || pending} onClick={() => {
            const left = view.branches.find(({ id }) => id === leftId)!;
            const right = view.branches.find(({ id }) => id === rightId)!;
            onCompare(left.id, right.id, left.name, right.name);
          }}>Compare branches</button>
          {!canReview ? <p className="mt-2 text-pretty text-sm text-amber-800">Choose two different branches.</p> : null}
        </div>
      </form>

      {view.proposals.length > 0 ? (
        <section aria-labelledby="saved-reviews" className="mt-10">
          <h2 id="saved-reviews" className="text-balance text-xl font-semibold">Pinned reviews</h2>
          <ul className="mt-4 divide-y divide-slate-200 border-y border-slate-200">
            {view.proposals.map((proposal) => (
              <li key={proposal.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium">{proposal.leftBranchName} + {proposal.rightBranchName}</p>
                  <p className="mt-1 text-pretty text-sm text-slate-600">
                    {proposal.status === "finalized" ? "Finalized" : proposal.ready ? "Ready to finalize" : `${proposal.unresolvedConflictCount ?? "Unknown"} decisions remain`}
                  </p>
                </div>
                {proposal.status === "draft" ? (
                  <button type="button" className={cn("secondary-button", "shrink-0")} onClick={() => onOpenProposal(proposal)}>
                    Resume review
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
