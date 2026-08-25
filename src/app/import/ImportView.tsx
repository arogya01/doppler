import { useState } from "react";

interface ImportViewProps {
  readonly pending: boolean;
  readonly onLoadDemo: () => void;
  readonly onListProjects: () => void;
  readonly onImportSql: (input: { readonly projectName: string; readonly branchName: string; readonly sql: string }) => void;
  readonly onImportProject: (json: string) => void;
}

export function ImportView({ pending, onLoadDemo, onListProjects, onImportSql, onImportProject }: ImportViewProps) {
  const [sql, setSql] = useState("");
  const [projectName, setProjectName] = useState("My schema");
  const [branchName, setBranchName] = useState("main");
  const [projectJson, setProjectJson] = useState("");
  return (
    <section aria-labelledby="doppler-heading" className="mx-auto w-full max-w-5xl">
      <p className="text-pretty text-sm font-semibold text-blue-700">Doppler</p>
      <h1 id="doppler-heading" className="mt-4 max-w-3xl text-balance text-4xl leading-tight font-semibold sm:text-6xl">Review schema changes with proof</h1>
      <p className="mt-6 max-w-2xl text-pretty text-lg leading-8 text-slate-600">Import a PostgreSQL schema, compare two branches, and resolve only what needs a human.</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <button type="button" className="primary-button" onClick={onLoadDemo} disabled={pending}>Load demo project</button>
        <button type="button" className="secondary-button" onClick={onListProjects} disabled={pending}>Open saved projects</button>
      </div>

      <div className="mt-14 grid gap-8 border-t border-slate-200 pt-10 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.65fr)]">
        <form onSubmit={(event) => { event.preventDefault(); onImportSql({ projectName, branchName, sql }); }}>
          <h2 className="text-balance text-2xl font-semibold">Start from SQL</h2>
          <p className="mt-2 text-pretty text-sm text-slate-600">Supported PostgreSQL 17 statements are parsed locally. Unsupported input creates no project.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2 text-sm font-medium text-slate-700">Project name<input className="field" value={projectName} onChange={(event) => setProjectName(event.target.value)} /></label>
            <label className="grid gap-2 text-sm font-medium text-slate-700">Initial branch name<input className="field" value={branchName} onChange={(event) => setBranchName(event.target.value)} /></label>
          </div>
          <label className="mt-4 grid gap-2 text-sm font-medium text-slate-700">PostgreSQL schema SQL<textarea className="field min-h-52 resize-y font-mono text-xs leading-6" value={sql} onChange={(event) => setSql(event.target.value)} spellCheck={false} /></label>
          <button type="submit" className="primary-button mt-4" disabled={pending || sql.trim().length === 0}>Import schema</button>
        </form>

        <form className="border-t border-slate-200 pt-8 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8" onSubmit={(event) => { event.preventDefault(); onImportProject(projectJson); }}>
          <h2 className="text-balance text-2xl font-semibold">Restore a project</h2>
          <p className="mt-2 text-pretty text-sm text-slate-600">Paste a Doppler project backup to restore its identities, branches, and history.</p>
          <label className="mt-5 grid gap-2 text-sm font-medium text-slate-700">Project JSON<textarea className="field min-h-40 resize-y font-mono text-xs leading-6" value={projectJson} onChange={(event) => setProjectJson(event.target.value)} /></label>
          <button type="submit" className="secondary-button mt-4" disabled={pending || projectJson.trim().length === 0}>Restore project</button>
        </form>
      </div>
    </section>
  );
}
