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
  readonly side: "first" | "second";
  readonly branchName: string;
  readonly diff: SemanticDiff;
}) {
  const summary = counts(diff);
  return (
    <section aria-labelledby={`intent-${side}`} className="min-w-0">
      <h2 id={`intent-${side}`} className="section-title">
        Shared ancestor → {branchName}
      </h2>
      <dl className="mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-neutral-200 bg-neutral-200">
        {Object.entries(summary).map(([label, value]) => (
          <div key={label} className="bg-white p-4">
            <dt className="text-xs font-medium capitalize text-neutral-500">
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
}: {
  readonly view: Extract<WorkspaceView, { kind: "branch-comparison" }>;
  readonly pending: boolean;
}) {
  return (
    <section aria-labelledby="compare-heading" className="page-view">
      <p className="page-eyebrow">
        Shared-base comparison
      </p>
      <h1
        id="compare-heading"
        className="page-title"
      >
        Compare branches
      </h1>
      <p className="page-subtitle">
        Each endpoint is compared with the unique shared ancestor. This view does
        not open a merge request.
      </p>
      <div className="mt-8 grid gap-8 border-y border-neutral-200 py-8 lg:grid-cols-2">
        <Intention side="first" branchName={view.first.branchName} diff={view.ancestorToFirstDiff} />
        <Intention side="second" branchName={view.second.branchName} diff={view.ancestorToSecondDiff} />
      </div>
    </section>
  );
}
