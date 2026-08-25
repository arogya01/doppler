import type { WorkspaceView } from "../../project-workspace/commands";

export function CompareView({ view, leftName, rightName, onReview }: { readonly view: Extract<WorkspaceView, { kind: "compare" }>; readonly leftName: string; readonly rightName: string; readonly onReview: () => void }) {
  const added = view.diff.changes.filter(({ kind }) => kind === "added").length;
  const removed = view.diff.changes.filter(({ kind }) => kind === "removed").length;
  const modified = view.diff.changes.length - added - removed;
  return (
    <section aria-labelledby="compare-heading" className="mx-auto w-full max-w-5xl">
      <p className="text-pretty text-sm font-semibold text-blue-700">Semantic comparison</p>
      <h1 id="compare-heading" className="mt-3 text-balance text-3xl font-semibold sm:text-5xl">{leftName} → {rightName}</h1>
      <p className="mt-4 max-w-2xl text-pretty text-slate-600">This preview describes object-level changes. Merge review adds the shared base, both intentions, and proof.</p>
      <dl className="mt-8 grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200">
        <div className="bg-white p-5"><dt className="text-xs font-medium text-slate-500">Added</dt><dd className="mt-2 text-2xl font-semibold tabular-nums">{added}</dd></div>
        <div className="bg-white p-5"><dt className="text-xs font-medium text-slate-500">Modified</dt><dd className="mt-2 text-2xl font-semibold tabular-nums">{modified}</dd></div>
        <div className="bg-white p-5"><dt className="text-xs font-medium text-slate-500">Removed</dt><dd className="mt-2 text-2xl font-semibold tabular-nums">{removed}</dd></div>
      </dl>
      <button type="button" className="primary-button mt-8" onClick={onReview}>Continue to merge review</button>
    </section>
  );
}
