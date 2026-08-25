import type { WorkspaceView } from "../../project-workspace/commands";

export function ExportView({ view, onBack }: { readonly view: Extract<WorkspaceView, { kind: "export" }>; readonly onBack: () => void }) {
  return (
    <section aria-labelledby="export-heading" className="mx-auto w-full max-w-4xl">
      <p className="text-pretty text-sm font-semibold text-blue-700">Export</p>
      <h1 id="export-heading" className="mt-3 text-balance text-3xl font-semibold sm:text-5xl">{view.branchName ? `Export ${view.branchName}` : "Portable project backup"}</h1>
      {view.format === "project-json" ? <p className="mt-4 max-w-2xl text-pretty text-amber-800">This file is a recovery backup, not deployment SQL. Keep it so the project can be restored locally.</p> : <p className="mt-4 max-w-2xl text-pretty text-slate-600">The output below was rendered from the finalized revision.</p>}
      <label className="mt-8 grid gap-2 text-sm font-medium text-slate-700">
        {view.format === "project-json" ? "Project JSON" : view.format === "schema-sql" ? "Canonical schema SQL" : "Migration SQL"}
        <textarea className="field min-h-80 resize-y font-mono text-xs leading-6" readOnly value={view.value} />
      </label>
      <button type="button" className="secondary-button mt-5" onClick={onBack}>
        Back to project
      </button>
    </section>
  );
}
