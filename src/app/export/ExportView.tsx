import { useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";

type ExportWorkspaceView = Extract<WorkspaceView, { kind: "export" }>;

function exportTitle(view: ExportWorkspaceView): string {
  if (view.format === "project-json") return "Portable project backup";
  if (view.format === "schema-sql") {
    return view.branchName ? `Export ${view.branchName}` : "Export schema";
  }
  return `Migration from ${view.sourceBranchName} to ${view.targetBranchName}`;
}

function downloadFilename(view: ExportWorkspaceView): string {
  if (view.format === "project-json") return "doppler-project.json";
  if (view.format === "schema-sql") return "schema.sql";
  return "migration.sql";
}

function downloadMimeType(view: ExportWorkspaceView): string {
  if (view.format === "project-json") return "application/json";
  return "text/sql";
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
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    void navigator.clipboard.writeText(view.value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleDownload() {
    const blob = new Blob([view.value], { type: downloadMimeType(view) });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = downloadFilename(view);
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  return (
    <section aria-labelledby="export-heading" className="page-view page-view-narrow">
      <div className="page-band">
        <p className="page-eyebrow">Export</p>
        <h1 id="export-heading" className="page-title">{exportTitle(view)}</h1>
        {view.format === "project-json" ? <p className="warning-copy page-subtitle">This file is a recovery backup, not deployment SQL. Keep it so the project can be restored locally.</p> : <p className="page-subtitle">The output below was rendered from the finalized revision.</p>}
      </div>
      {view.format === "schema-sql" ? (
        <dl className="surface-card surface-card-pad text-sm">
          <dt className="card-label">Finalized revision</dt>
          <dd className="mt-2 break-words font-mono text-xs">{view.revisionId}</dd>
        </dl>
      ) : null}
      {view.format === "migration-sql" ? (
        <dl className="surface-card surface-card-pad grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="card-label">From {view.sourceBranchName}</dt>
            <dd className="mt-2 break-words font-mono text-xs">{view.fromRevisionId}</dd>
          </div>
          <div>
            <dt className="card-label">To {view.targetBranchName}</dt>
            <dd className="mt-2 break-words font-mono text-xs">{view.toRevisionId}</dd>
          </div>
        </dl>
      ) : null}
      <label className="field-label mt-6 grid gap-2">
        {view.format === "project-json" ? "Project JSON" : view.format === "schema-sql" ? "Canonical schema SQL" : "Migration SQL"}
        <textarea className="field min-h-80 resize-y font-mono text-xs leading-6" readOnly value={view.value} />
      </label>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" className="primary-button" onClick={handleCopy}>
          {copied ? "Copied" : "Copy to clipboard"}
        </button>
        <button type="button" className="secondary-button" onClick={handleDownload}>
          Download file
        </button>
        <button type="button" className="secondary-button" onClick={onBack} disabled={pending}>
          Back to project
        </button>
      </div>
    </section>
  );
}
