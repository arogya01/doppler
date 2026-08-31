import { useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type { BranchId, SemanticDiff } from "../../semantic-engine";

function counts(diff: SemanticDiff) {
  const added = diff.changes.filter(({ kind }) => kind === "added").length;
  const removed = diff.changes.filter(({ kind }) => kind === "removed").length;
  return { added, removed, modified: diff.changes.length - added - removed };
}

function Intention({
  side,
  branchName,
  diff,
}: {
  readonly side: "first" | "second";
  readonly branchName: string;
  readonly diff: SemanticDiff;
}) {
  const summary = counts(diff);
  return (
    <section
      aria-labelledby={`intent-${side}`}
      className="compare-card surface-card surface-card-pad"
      data-side={side}
    >
      <p className="card-label">Intent of {side} branch</p>
      <h2 id={`intent-${side}`} className="section-title mt-3">
        Shared ancestor → {branchName}
      </h2>
      <ul className="compare-change-list">
        {diff.changes.map((change) => (
          <li key={`${change.kind}:${change.objectId}`} data-kind={change.kind}>
            {change.kind} · {change.objectId}
          </li>
        ))}
      </ul>
      <dl className="compare-counts">
        {Object.entries(summary).map(([label, value]) => (
          <div key={label}>
            <dt className="stat-label">{label}</dt>
            <dd className="stat-value">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function CompareView({
  view,
  pending,
  onChangeEndpoints,
  onOpenMergeRequest,
}: {
  readonly view: Extract<WorkspaceView, { kind: "branch-comparison" }>;
  readonly pending: boolean;
  readonly onChangeEndpoints: (firstBranchId: BranchId, secondBranchId: BranchId) => void;
  readonly onOpenMergeRequest: (sourceBranchId: BranchId, targetBranchId: BranchId) => void;
}) {
  const [sourceId, setSourceId] = useState<BranchId | "">("");
  const [targetId, setTargetId] = useState<BranchId | "">("");
  const canOpen =
    sourceId.length > 0 &&
    targetId.length > 0 &&
    sourceId !== targetId;

  return (
    <section aria-labelledby="compare-heading" className="page-view">
      <div className="page-band">
        <p className="page-eyebrow">Read only</p>
        <h1 id="compare-heading" className="page-title">
          Compare branches
        </h1>
        <p className="page-subtitle">
          Read-only comparison against the unique shared ancestor{" "}
          {view.baseRevisionId.slice(-12)}. This does not create a merge request
          until you choose a source and a target.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="field-label grid gap-2">
          First branch
          <select
            className="field"
            aria-label="First branch"
            value={view.first.branchId}
            onChange={(event) =>
              onChangeEndpoints(event.target.value as BranchId, view.second.branchId)
            }
          >
            {view.branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label grid gap-2">
          Second branch
          <select
            className="field"
            aria-label="Second branch"
            value={view.second.branchId}
            onChange={(event) =>
              onChangeEndpoints(view.first.branchId, event.target.value as BranchId)
            }
          >
            {view.branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <Intention side="first" branchName={view.first.branchName} diff={view.ancestorToFirstDiff} />
        <Intention side="second" branchName={view.second.branchName} diff={view.ancestorToSecondDiff} />
      </div>
      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        <label className="field-label grid gap-2">
          Source branch
          <select
            className="field"
            aria-label="Source branch"
            value={sourceId}
            onChange={(event) => setSourceId(event.target.value as BranchId)}
          >
            <option value="">Select source</option>
            {view.branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label grid gap-2">
          Target branch
          <select
            className="field"
            aria-label="Target branch"
            value={targetId}
            onChange={(event) => setTargetId(event.target.value as BranchId)}
          >
            <option value="">Select target</option>
            {view.branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button
        type="button"
        className="primary-button mt-4"
        disabled={pending || !canOpen}
        onClick={() => {
          if (canOpen) onOpenMergeRequest(sourceId as BranchId, targetId as BranchId);
        }}
      >
        Open merge request
      </button>
    </section>
  );
}
