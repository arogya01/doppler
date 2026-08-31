import { useState } from "react";
import { MergeSchematic } from "./MergeSchematic";

interface ImportViewProps {
  readonly pending: boolean;
  readonly onLoadDemo: () => void;
  readonly onListProjects: () => void;
  readonly onImportSql: (input: { readonly projectName: string; readonly branchName: string; readonly sql: string }) => void;
  readonly onImportProject: (json: string) => void;
}

const metrics = [
  { value: "3", label: "Branches in the demo" },
  { value: "1", label: "Real conflict, proven" },
  { value: "0", label: "Accounts or servers" },
  { value: "100%", label: "Runs in this tab" },
] as const;

const steps = [
  {
    index: "01",
    title: "Import",
    body: "A supported PostgreSQL 17 schema is parsed in this tab. Anything outside the supported subset is rejected by name instead of guessed.",
  },
  {
    index: "02",
    title: "Branch",
    body: "Edit SQL in the workbench and pin the result as an immutable revision. Branches carry object identity, so a rename stays a rename.",
  },
  {
    index: "03",
    title: "Review",
    body: "Open a merge request between two branches. Doppler applies what it can prove against the shared ancestor and shows the proof for each decision.",
  },
  {
    index: "04",
    title: "Export",
    body: "Copy the canonical schema SQL for any revision, or a migration between any two pinned revisions. The same input always renders the same bytes.",
  },
] as const;

const guarantees = [
  {
    term: "No account",
    detail: "There is no sign-up and no server. Open the page and the demo project is one click away.",
  },
  {
    term: "No guessing",
    detail: "Unsupported SQL is named and refused. A merge either carries a proof or stops and asks you.",
  },
  {
    term: "No lock-in",
    detail: "Export the canonical schema, a migration between revisions, or the whole project as JSON.",
  },
] as const;

export function ImportView({ pending, onLoadDemo, onListProjects, onImportSql, onImportProject }: ImportViewProps) {
  const [sql, setSql] = useState("");
  const [projectName, setProjectName] = useState("My schema");
  const [branchName, setBranchName] = useState("main");
  const [projectJson, setProjectJson] = useState("");
  return (
    <div className="landing" aria-labelledby="doppler-heading">
      <section className="landing-hero">
        <div className="landing-hero-grid">
          <div className="landing-hero-copy">
            <p className="landing-badge landing-rise" style={{ animationDelay: "0ms" }}>
              <span className="landing-badge-dot" aria-hidden="true" />
              Local first <span data-role="sep" aria-hidden="true">/</span> PostgreSQL 17{" "}
              <span data-role="sep" aria-hidden="true">/</span> No account
            </p>
            <h1 id="doppler-heading" className="landing-title landing-rise" style={{ animationDelay: "60ms" }}>
              Review schema changes <em className="landing-accent">with proof</em>.
            </h1>
            <p className="landing-lead landing-rise" style={{ animationDelay: "120ms" }}>
              Two branches changed the same PostgreSQL schema. Doppler compares each one against
              their shared ancestor, merges what it can prove, and stops on what it cannot.
              Every decision carries the reasoning behind it.
            </p>

            <div className="landing-actions landing-rise" style={{ animationDelay: "180ms" }}>
              <button type="button" className="primary-button landing-cta" onClick={onLoadDemo} disabled={pending}>
                Load demo project
              </button>
              <button type="button" className="secondary-button landing-cta" onClick={onListProjects} disabled={pending}>
                Open saved projects
              </button>
            </div>
            <p className="landing-action-note landing-rise" style={{ animationDelay: "220ms" }}>
              Doppler Commerce Demo <span data-role="sep" aria-hidden="true">/</span> loads instantly
              <span data-role="sep" aria-hidden="true">/</span> nothing to install
            </p>
          </div>

          <figure className="landing-figure landing-rise" style={{ animationDelay: "160ms" }}>
            <div className="landing-figure-frame">
              <div className="landing-figure-bar">
                <span>reporting into checkout</span>
                <span className="landing-figure-verdict">Needs review</span>
              </div>
              <MergeSchematic />
            </div>
            <figcaption>
              The demo, drawn. <code>checkout</code> drops a column that <code>reporting</code> has
              just indexed. Neither branch knows about the other.
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="landing-section landing-metrics" aria-label="The demo at a glance">
        <div className="landing-section-inner">
          <div className="stat-strip landing-rise" style={{ animationDelay: "260ms" }}>
            {metrics.map((metric) => (
              <div key={metric.label}>
                <p className="stat-value">{metric.value}</p>
                <p className="stat-label">{metric.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="landing-section" data-tone="tinted" aria-labelledby="landing-steps-heading">
        <div className="landing-section-inner">
          <h2 id="landing-steps-heading" className="landing-section-label">
            How a review works
          </h2>
          <p className="landing-section-lead">
            Four moves, in order. Nothing leaves the browser at any of them.
          </p>
          <ol className="landing-step-list">
            {steps.map((step) => (
              <li key={step.index} className="landing-step">
                <span className="landing-step-index" aria-hidden="true">{step.index}</span>
                <h3 className="landing-step-title">{step.title}</h3>
                <p className="landing-step-body">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="landing-section" aria-labelledby="landing-start-heading">
        <div className="landing-section-inner">
          <h2 id="landing-start-heading" className="landing-section-label">
            Or start from your own schema
          </h2>
          <p className="landing-section-lead">
            Paste SQL to create a project, or restore one you exported earlier.
          </p>

          <div className="landing-start-grid">
            <form className="landing-panel" onSubmit={(event) => { event.preventDefault(); onImportSql({ projectName, branchName, sql }); }}>
              <p className="landing-panel-index" aria-hidden="true">Option A</p>
              <h3 className="section-title">Start from SQL</h3>
              <p className="muted-copy mt-2 text-pretty text-sm">Supported PostgreSQL 17 statements are parsed locally. Unsupported input creates no project.</p>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <label className="field-label grid gap-2">Project name<input className="field" value={projectName} onChange={(event) => setProjectName(event.target.value)} /></label>
                <label className="field-label grid gap-2">Initial branch name<input className="field" value={branchName} onChange={(event) => setBranchName(event.target.value)} /></label>
              </div>
              <label className="field-label mt-4 grid gap-2">PostgreSQL schema SQL<textarea className="field min-h-52 resize-y font-mono text-xs leading-6" value={sql} onChange={(event) => setSql(event.target.value)} spellCheck={false} placeholder={"CREATE TABLE public.widgets (\n  id uuid PRIMARY KEY,\n  label text NOT NULL\n);"} /></label>
              <button type="submit" className="primary-button mt-4" disabled={pending || sql.trim().length === 0}>Import PostgreSQL schema</button>
            </form>

            <form className="landing-panel" onSubmit={(event) => { event.preventDefault(); onImportProject(projectJson); }}>
              <p className="landing-panel-index" aria-hidden="true">Option B</p>
              <h3 className="section-title">Restore a project</h3>
              <p className="muted-copy mt-2 text-pretty text-sm">Paste a Doppler project backup to restore its identities, branches, and history.</p>
              <label className="field-label mt-5 grid gap-2">Project JSON<textarea className="field min-h-40 resize-y font-mono text-xs leading-6" value={projectJson} onChange={(event) => setProjectJson(event.target.value)} placeholder={'{ "formatVersion": 1, ... }'} /></label>
              <button type="submit" className="secondary-button mt-4" disabled={pending || projectJson.trim().length === 0}>Restore project</button>
            </form>
          </div>
        </div>
      </section>

      <section className="landing-closer" aria-labelledby="landing-closer-heading">
        <div className="landing-closer-panel">
          <h2 id="landing-closer-heading" className="landing-closer-title">
            A schema review you can hand to someone else.
          </h2>
          <dl className="landing-closer-list">
            {guarantees.map((guarantee) => (
              <div key={guarantee.term}>
                <dt>{guarantee.term}</dt>
                <dd>{guarantee.detail}</dd>
              </div>
            ))}
          </dl>
          <p className="landing-footnote">
            Projects live in this browser profile only, in IndexedDB. Clearing site data, switching
            profiles, or using a private window removes anything you have not exported.
          </p>
        </div>
      </section>
    </div>
  );
}
