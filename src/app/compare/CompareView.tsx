import type { WorkspaceView } from "../../project-workspace/commands";
import type { SemanticDiff } from "../../semantic-engine";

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
  readonly side: "left" | "right";
  readonly branchName: string;
  readonly diff: SemanticDiff;
}) {
  const summary = counts(diff);
  return (
    <section aria-labelledby={`intent-${side}`} className="min-w-0">
      <h2
        id={`intent-${side}`}
        className="text-balance text-xl font-semibold"
      >
        Base → {branchName}
      </h2>
      <dl className="mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200">
        {Object.entries(summary).map(([label, value]) => (
          <div key={label} className="bg-white p-4">
            <dt className="text-xs font-medium capitalize text-slate-500">
              {label}
            </dt>
            <dd className="mt-2 text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function CompareView({
  view,
  pending,
  onReview,
}: {
  readonly view: Extract<WorkspaceView, { kind: "branch-comparison" }>;
  readonly pending: boolean;
  readonly onReview: () => void;
}) {
  return (
    <section aria-labelledby="compare-heading" className="mx-auto w-full max-w-5xl">
      <p className="text-pretty text-sm font-semibold text-blue-700">
        Shared-base comparison
      </p>
      <h1
        id="compare-heading"
        className="mt-3 text-balance text-3xl font-semibold sm:text-5xl"
      >
        Two branch intentions
      </h1>
      <p className="mt-4 max-w-2xl text-pretty text-slate-600">
        Each side is compared with the same base revision. Left is never treated
        as the baseline for Right.
      </p>
      <div className="mt-8 grid gap-8 border-y border-slate-200 py-8 lg:grid-cols-2">
        <Intention side="left" branchName={view.leftBranchName} diff={view.baseToLeftDiff} />
        <Intention side="right" branchName={view.rightBranchName} diff={view.baseToRightDiff} />
      </div>
      <button type="button" className="primary-button mt-8" onClick={onReview} disabled={pending}>
        Review merge
      </button>
    </section>
  );
}
