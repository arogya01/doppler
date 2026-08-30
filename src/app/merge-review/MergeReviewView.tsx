import { useRef, useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type { ConflictResolution, MergeProof } from "../../semantic-engine";
import { ChangeCard } from "./ChangeCard";
import { ConsumerEvidence } from "./ConsumerEvidence";
import { ProofDetails } from "./ProofDetails";
import { SnapshotOutline } from "./SnapshotOutline";

interface MergeReviewViewProps {
  readonly view: Extract<WorkspaceView, { kind: "review" }>;
  readonly pending: boolean;
  readonly onResolve: (resolution: ConflictResolution) => void;
  readonly onFinalize: (branchName: string) => void;
}

type Filter = "all" | "unresolved" | "automatic";

function intentSummary(facts: MergeProof["leftIntent"]): string {
  return facts.length > 0
    ? facts.map(({ summary }) => summary).join(" ")
    : "No change recorded.";
}

function BranchIntentionComparison({
  proof,
  leftName,
  rightName,
}: {
  readonly proof: MergeProof;
  readonly leftName: string;
  readonly rightName: string;
}) {
  return (
    <div className="comparison-scroll">
      <table className="intent-comparison">
        <caption>Branch intentions</caption>
        <thead>
          <tr>
            <th scope="col">Merge input</th>
            <th scope="col">Recorded intention</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{leftName}</th>
            <td>{intentSummary(proof.leftIntent)}</td>
          </tr>
          <tr>
            <th scope="row">{rightName}</th>
            <td>{intentSummary(proof.rightIntent)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function MergeReviewView({
  view,
  pending,
  onResolve,
  onFinalize,
}: MergeReviewViewProps) {
  const defaultCard = view.proposal.changeCards.find(
    ({ status }) => status === "unresolved",
  ) ?? view.proposal.changeCards[0];
  const [selectedKey, setSelectedKey] = useState(defaultCard?.proofKey ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [resultBranchName, setResultBranchName] = useState("merged-result");
  const finalizeDialogRef = useRef<HTMLDialogElement>(null);
  const filteredCards = view.proposal.changeCards.filter(
    (card) => filter === "all" || card.status === filter,
  );
  const selectedProof = view.proposal.proofs.find(
    ({ proofKey }) => proofKey === selectedKey,
  ) ?? view.proposal.proofs[0];
  const conflict = selectedProof
    ? view.conflicts.find(({ proofKey }) => proofKey === selectedProof.proofKey)
    : undefined;
  const automaticCount = view.proposal.changeCards.filter(
    ({ status }) => status === "automatic",
  ).length;
  const unresolvedCount = view.conflicts.length;
  const decisionLabel = `${unresolvedCount} ${unresolvedCount === 1 ? "decision" : "decisions"} ${unresolvedCount === 1 ? "needs" : "need"} you`;

  const openFinalizeDialog = () => {
    const dialog = finalizeDialogRef.current;
    if (!dialog || !view.ready || pending) return;
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
      return;
    }
    dialog.setAttribute("open", "");
  };

  const closeFinalizeDialog = () => {
    const dialog = finalizeDialogRef.current;
    if (!dialog) return;
    if (typeof dialog.close === "function") {
      dialog.close();
      return;
    }
    dialog.removeAttribute("open");
  };

  return (
    <section aria-labelledby="review-heading" className="merge-review">
      <header className="review-heading">
        <div>
          <p className="section-label">Pinned merge proposal</p>
          <div className="review-title-row">
            <h1 id="review-heading">{view.sourceBranchName} {"->"} {view.targetBranchName}</h1>
            <span className={view.ready ? "badge badge-resolved" : "badge badge-unresolved"}>
              {view.ready ? "Ready" : `${unresolvedCount} decision${unresolvedCount === 1 ? "" : "s"}`}
            </span>
          </div>
          <p className="review-subtitle">
            Reviewing exact saved revisions. Branch updates cannot change this proposal.
          </p>
        </div>

        <dl aria-label="Proposal outline" className="revision-list">
          <div>
            <dt>Shared base</dt>
            <dd className="font-mono">{view.baseRevisionId}</dd>
          </div>
          <div>
            <dt>{view.targetBranchName}</dt>
            <dd className="font-mono">{view.targetRevisionId}</dd>
          </div>
          <div>
            <dt>{view.sourceBranchName}</dt>
            <dd className="font-mono">{view.sourceRevisionId}</dd>
          </div>
        </dl>
      </header>

      <section aria-label="Merge readiness" className="readiness-summary">
        <div>
          <span>Automatic changes</span>
          <strong className="tabular-nums">{automaticCount}</strong>
        </div>
        <div>
          <span>Decisions required</span>
          <strong className={unresolvedCount > 0 ? "summary-unresolved tabular-nums" : "summary-resolved tabular-nums"}>
            {unresolvedCount}
          </strong>
        </div>
        <div>
          <span>Readiness</span>
          <strong className={view.ready ? "summary-resolved" : "summary-unresolved"}>
            {view.ready ? "Ready to finalize" : decisionLabel}
          </strong>
        </div>
      </section>

      <div className="review-workspace">
        <aside aria-labelledby="queue-heading" className="change-queue">
          <div className="queue-heading">
            <div>
              <h2 id="queue-heading">Change queue</h2>
              <span className="queue-count tabular-nums">
                {filteredCards.length} change{filteredCards.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="filter-bar" aria-label="Filter changes">
              {(["all", "unresolved", "automatic"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={filter === value ? "filter-button-active" : "filter-button"}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {value === "all" ? "All" : value === "unresolved" ? "Needs you" : "Automatic"}
                </button>
              ))}
            </div>
          </div>
          <div className="change-list">
            {filteredCards.length > 0 ? (
              filteredCards.map((card) => (
                <ChangeCard
                  key={card.key}
                  card={card}
                  selected={card.proofKey === selectedProof?.proofKey}
                  onSelect={() => setSelectedKey(card.proofKey)}
                />
              ))
            ) : (
              <div className="queue-empty">
                <p>No changes match this filter.</p>
                <button type="button" className="secondary-button" onClick={() => setFilter("all")}>
                  Show all changes
                </button>
              </div>
            )}
          </div>
        </aside>

        <div className="decision-column">
          {selectedProof ? (
            <>
              <article className="decision-card" aria-labelledby="decision-heading">
                <div className="decision-topline">
                  <span className={`badge badge-${selectedProof.status}`}>
                    {selectedProof.status === "unresolved"
                      ? "Needs you"
                      : selectedProof.status === "resolved"
                        ? "Resolved"
                        : "Automatic"}
                  </span>
                  <code>{selectedProof.rule.code}</code>
                </div>
                <h2 id="decision-heading">{selectedProof.conclusion}</h2>
                <BranchIntentionComparison
                  proof={selectedProof}
                  leftName={view.targetBranchName}
                  rightName={view.sourceBranchName}
                />

                {conflict ? (
                  <div className="consequence-note" role="note">
                    <strong>Consequence</strong>
                    <span>
                      Doppler cannot combine both branch intentions. Choose which result enters the proposed snapshot.
                    </span>
                  </div>
                ) : (
                  <p className="decision-result">
                    {selectedProof.status === "resolved"
                      ? "This decision is recorded and the proposed snapshot validates."
                      : "Doppler can include this change without a reviewer decision."}
                  </p>
                )}

                {conflict ? (
                  <section aria-labelledby="resolution-heading" className="resolution-section">
                    <h3 id="resolution-heading">Choose the intended result</h3>
                    <p>This changes the proposed snapshot only. The pinned branches stay unchanged.</p>
                    <div className="resolution-group" role="group" aria-label="Resolve conflict">
                      <button type="button" className="resolution-button" aria-label={`Use ${view.targetBranchName} branch`} disabled={pending} onClick={() => onResolve({ kind: "use-left", conflictId: conflict.id })}>
                        <strong>Use {view.targetBranchName} branch</strong>
                        <span>Keep the {view.targetBranchName} intention.</span>
                      </button>
                      <button type="button" className="resolution-button" aria-label={`Use ${view.sourceBranchName} branch`} disabled={pending} onClick={() => onResolve({ kind: "use-right", conflictId: conflict.id })}>
                        <strong>Use {view.sourceBranchName} branch</strong>
                        <span>Keep the {view.sourceBranchName} intention.</span>
                      </button>
                      <button type="button" className="resolution-button" aria-label="Keep base" disabled={pending} onClick={() => onResolve({ kind: "keep-base", conflictId: conflict.id })}>
                        <strong>Keep base</strong>
                        <span>Use the shared base for this decision.</span>
                      </button>
                    </div>
                  </section>
                ) : null}
              </article>

              <div className="evidence-grid">
                <ProofDetails proof={selectedProof} leftName={view.targetBranchName} rightName={view.sourceBranchName} />
                <ConsumerEvidence evidence={view.consumerEvidence} proofObjectIds={selectedProof.objectIds} />
              </div>
            </>
          ) : (
            <div className="decision-empty"><p>Select a change to inspect its proof.</p></div>
          )}
        </div>
      </div>

      <SnapshotOutline snapshot={view.proposal.proposedSnapshot} />

      <footer className="finalization-gate" aria-label="Finalize merge">
        <div className="finalization-gate-inner">
          <div>
            <strong>{view.ready ? "Finalization available" : "Finalization blocked"}</strong>
            <span>{view.ready ? "All decisions are recorded and validation passes." : "Resolve every decision and pass validation before finalizing."}</span>
          </div>
          <button type="button" className="primary-button" disabled={!view.ready || pending} onClick={openFinalizeDialog}>
            Finalize merge
          </button>
        </div>
      </footer>

      <dialog ref={finalizeDialogRef} className="finalize-dialog" aria-labelledby="finalize-dialog-heading" aria-describedby="finalize-dialog-description">
        <form method="dialog" onSubmit={(event) => {
          event.preventDefault();
          const branchName = resultBranchName.trim();
          if (branchName.length === 0 || pending) return;
          closeFinalizeDialog();
          onFinalize(branchName);
        }}>
          <div className="dialog-heading">
            <h2 id="finalize-dialog-heading">Create result branch</h2>
            <p id="finalize-dialog-description">Save the validated snapshot as a new local branch.</p>
          </div>
          <label>
            Result branch name
            <input className="field" value={resultBranchName} onChange={(event) => setResultBranchName(event.target.value)} autoComplete="off" required />
          </label>
          <div className="dialog-actions">
            <button type="button" className="secondary-button" onClick={closeFinalizeDialog}>Cancel</button>
            <button type="submit" className="primary-button" disabled={resultBranchName.trim().length === 0 || pending}>Create result branch</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
