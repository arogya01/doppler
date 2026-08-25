import type { WorkspaceView } from "../../project-workspace/commands";

type ExportWorkspaceView = Extract<WorkspaceView, { kind: "export" }>;

function exportTitle(view: ExportWorkspaceView): string {
  if (view.format === "project-json") return "Portable project backup";
  if (view.format === "schema-sql") return `Export ${view.resultBranchName}`;
  return `Migration from ${view.sourceBranchName} to ${view.targetBranchName}`;
}

export function ExportView({
  view,
  pending,
  onBack,
}: {
  readonly view: ExportWorkspaceView;
  readonly pending: boolean;
  readonly onBack: () => void;
}) {
  return (
    <section aria-labelledby="export-heading" className="mx-auto w-full max-w-4xl">
      <p className="text-pretty text-sm font-semibold text-blue-700">Export</p>
      <h1 id="export-heading" className="mt-3 text-balance text-3xl font-semibold sm:text-5xl">{exportTitle(view)}</h1>
      {view.format === "project-json" ? <p className="mt-4 max-w-2xl text-pretty text-amber-800">This file is a recovery backup, not deployment SQL. Keep it so the project can be restored locally.</p> : <p className="mt-4 max-w-2xl text-pretty text-slate-600">The output below was rendered from the finalized revision.</p>}
      {view.format === "schema-sql" ? (
        <dl className="mt-6 text-sm">
          <dt className="font-medium text-slate-500">Finalized revision</dt>
          <dd className="mt-1 break-words font-mono text-xs">{view.revisionId}</dd>
        </dl>
      ) : null}
      {view.format === "migration-sql" ? (
        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-medium text-slate-500">From {view.sourceBranchName}</dt>
            <dd className="mt-1 break-words font-mono text-xs">{view.fromRevisionId}</dd>
          </div>
          <div>
            <dt className="font-medium text-slate-500">To {view.targetBranchName}</dt>
            <dd className="mt-1 break-words font-mono text-xs">{view.toRevisionId}</dd>
          </div>
        </dl>
      ) : null}
      <label className="mt-8 grid gap-2 text-sm font-medium text-slate-700">
        {view.format === "project-json" ? "Project JSON" : view.format === "schema-sql" ? "Canonical schema SQL" : "Migration SQL"}
        <textarea className="field min-h-80 resize-y font-mono text-xs leading-6" readOnly value={view.value} />
      </label>
      <button type="button" className="secondary-button mt-5" onClick={onBack} disabled={pending}>
        Back to project
      </button>
    </section>
  );
}
