import { useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type { ConflictResolution } from "../../semantic-engine";
import { ChangeCard } from "./ChangeCard";
import { ProofDetails } from "./ProofDetails";
import { SnapshotOutline } from "./SnapshotOutline";

interface MergeReviewViewProps {
  readonly view: Extract<WorkspaceView, { kind: "review" }>;
  readonly pending: boolean;
  readonly onResolve: (resolution: ConflictResolution) => void;
  readonly onFinalize: (branchName: string) => void;
}

type Filter = "all" | "unresolved" | "automatic";

export function MergeReviewView({ view, pending, onResolve, onFinalize }: MergeReviewViewProps) {
  const defaultCard = view.proposal.changeCards.find(({ status }) => status === "unresolved") ?? view.proposal.changeCards[0];
  const [selectedKey, setSelectedKey] = useState(defaultCard?.proofKey ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [showFinalize, setShowFinalize] = useState(false);
  const [resultBranchName, setResultBranchName] = useState("merged-result");
  const filteredCards = view.proposal.changeCards.filter((card) => filter === "all" || card.status === filter);
  const selectedProof = view.proposal.proofs.find(({ proofKey }) => proofKey === selectedKey) ?? view.proposal.proofs[0];
  const conflict = selectedProof ? view.conflicts.find(({ proofKey }) => proofKey === selectedProof.proofKey) : undefined;
  const automaticCount = view.proposal.changeCards.filter(({ status }) => status === "automatic").length;
  const unresolvedCount = view.conflicts.length;
  const decisionLabel = `${unresolvedCount} ${unresolvedCount === 1 ? "decision" : "decisions"} ${unresolvedCount === 1 ? "needs" : "need"} you`;

  return (
    <section aria-labelledby="review-heading" className="mx-auto w-full max-w-7xl">
      <header className="border-b border-slate-200 pb-7">
        <p className="text-pretty text-sm font-semibold text-blue-700">Pinned merge review</p>
        <h1 id="review-heading" className="mt-3 text-balance text-3xl font-semibold sm:text-5xl">
          {view.leftBranchName} + {view.rightBranchName}
        </h1>
        <p className="mt-3 max-w-3xl text-pretty text-slate-600">Reviewing exact saved revisions. Moving either branch later will not change this proposal.</p>
        <dl aria-label="Proposal outline" className="mt-6 grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="font-medium text-slate-500">Shared base</dt>
            <dd className="mt-1 break-words font-mono text-xs text-slate-800">{view.baseRevisionId}</dd>
          </div>
          <div>
            <dt className="font-medium text-slate-500">{view.leftBranchName}</dt>
            <dd className="mt-1 break-words font-mono text-xs text-slate-800">{view.leftRevisionId}</dd>
          </div>
          <div>
            <dt className="font-medium text-slate-500">{view.rightBranchName}</dt>
            <dd className="mt-1 break-words font-mono text-xs text-slate-800">{view.rightRevisionId}</dd>
          </div>
        </dl>
      </header>

      <section aria-label="Merge readiness" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-3">
        <div className="bg-white p-4 sm:p-5"><p className="text-xs font-medium text-slate-500">Automatic</p><p className="mt-2 text-2xl font-semibold tabular-nums">{automaticCount}</p></div>
        <div className="bg-white p-4 sm:p-5"><p className="text-xs font-medium text-slate-500">Needs review</p><p className="mt-2 text-2xl font-semibold tabular-nums">{unresolvedCount}</p></div>
        <div className="col-span-2 bg-white p-4 sm:col-span-1 sm:p-5"><p className="text-xs font-medium text-slate-500">Readiness</p><p className="mt-2 font-semibold">{view.ready ? "Ready to finalize" : decisionLabel}</p></div>
      </section>

      <SnapshotOutline snapshot={view.proposal.proposedSnapshot} />

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
        <aside aria-label="Change queue" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap gap-2 border-b border-slate-200 p-3" aria-label="Filter changes">
            {(["all", "unresolved", "automatic"] as const).map((value) => (
              <button key={value} type="button" className={filter === value ? "filter-button-active" : "filter-button"} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                {value === "all" ? "All" : value === "unresolved" ? "Needs you" : "Automatic"}
              </button>
            ))}
          </div>
          {filteredCards.length > 0 ? filteredCards.map((card) => <ChangeCard key={card.key} card={card} selected={card.proofKey === selectedProof?.proofKey} onSelect={() => setSelectedKey(card.proofKey)} />) : <p className="p-5 text-pretty text-sm text-slate-600">No changes match this filter.</p>}
        </aside>

        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 sm:p-8">
          {selectedProof ? <ProofDetails proof={selectedProof} leftName={view.leftBranchName} rightName={view.rightBranchName} /> : <p className="text-pretty text-slate-600">Select a change to inspect its proof.</p>}
          {conflict ? (
            <section aria-labelledby="resolution-heading" className="mt-8 border-t border-slate-200 pt-6">
              <h3 id="resolution-heading" className="text-balance text-lg font-semibold">Choose the intended result</h3>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <button type="button" className="secondary-button" disabled={pending} onClick={() => onResolve({ kind: "use-left", conflictId: conflict.id })}>Use {view.leftBranchName} branch</button>
                <button type="button" className="secondary-button" disabled={pending} onClick={() => onResolve({ kind: "use-right", conflictId: conflict.id })}>Use {view.rightBranchName} branch</button>
                <button type="button" className="secondary-button" disabled={pending} onClick={() => onResolve({ kind: "keep-base", conflictId: conflict.id })}>Keep base</button>
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <footer className="mt-8 border-t border-slate-200 pt-6">
        <button type="button" className="primary-button" disabled={!view.ready || pending} onClick={() => setShowFinalize(true)}>Finalize merge</button>
        {!view.ready ? <p className="mt-2 text-pretty text-sm text-slate-600">Resolve every decision and pass validation before finalizing.</p> : null}
        {showFinalize ? (
          <form className="mt-5 max-w-md rounded-xl border border-slate-200 bg-white p-5" onSubmit={(event) => { event.preventDefault(); onFinalize(resultBranchName); }}>
            <label className="grid gap-2 text-sm font-medium text-slate-700">Result branch name<input className="field" value={resultBranchName} onChange={(event) => setResultBranchName(event.target.value)} /></label>
            <button type="submit" className="primary-button mt-4" disabled={resultBranchName.trim().length === 0 || pending}>Create result branch</button>
          </form>
        ) : null}
      </footer>
    </section>
  );
}
