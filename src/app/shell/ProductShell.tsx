import { useEffect, useState, type ReactNode } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import { blockerSentence } from "../../project-workspace/working-buffer";
import { AppHeader, type SaveState } from "../AppHeader";

export type ProductSurface = "home" | "workbench" | "merge-request" | "supporting";

const mobileTabs = ["explorer", "editor", "inspector"] as const;
type MobileTab = (typeof mobileTabs)[number];

const inspectorTabs = [
  "Changes",
  "Schema Studio",
  "Diagnostics",
  "Generated migration",
] as const;
type InspectorTab = (typeof inspectorTabs)[number];

export function surfaceForView(view: WorkspaceView | null): ProductSurface {
  if (view?.kind === "project-home") return "home";
  if (view?.kind === "workbench") return "workbench";
  if (view?.kind === "review") return "merge-request";
  return "supporting";
}

interface ProductShellProps {
  readonly projectName: string | null;
  readonly defaultTargetBranchName: string | null;
  readonly saveState: SaveState;
  readonly surface: ProductSurface;
  readonly announcement: string;
  readonly onImport?: () => void;
  readonly onNewBranch?: () => void;
  readonly children: ReactNode;
}

export function ProductShell({
  projectName,
  defaultTargetBranchName,
  saveState,
  surface,
  announcement,
  onImport,
  onNewBranch,
  children,
}: ProductShellProps) {
  const projectOpen = projectName !== null && projectName.length > 0;
  return (
    <>
      <AppHeader
        projectName={projectName}
        defaultTargetBranchName={defaultTargetBranchName}
        saveState={saveState}
        {...(projectOpen && onImport ? { onImport } : {})}
        {...(projectOpen && onNewBranch ? { onNewBranch } : {})}
      />
      <main
        className={
          surface === "workbench"
            ? "app-main workbench-main min-h-dvh"
            : "app-main min-h-dvh px-4 py-10 sm:px-8 sm:py-14 lg:px-12"
        }
        data-surface={surface}
      >
        {children}
        <div aria-live="polite" className="sr-only">
          {announcement}
        </div>
      </main>
    </>
  );
}

function useLayoutProfile(): "desktop" | "tablet" | "mobile" {
  const [profile, setProfile] = useState<"desktop" | "tablet" | "mobile">("desktop");
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const desktop = window.matchMedia("(min-width: 1180px)");
    const tablet = window.matchMedia("(min-width: 768px)");
    const update = () => {
      setProfile(desktop.matches ? "desktop" : tablet.matches ? "tablet" : "mobile");
    };
    update();
    desktop.addEventListener("change", update);
    tablet.addEventListener("change", update);
    return () => {
      desktop.removeEventListener("change", update);
      tablet.removeEventListener("change", update);
    };
  }, []);
  return profile;
}

function mobileTabLabel(tab: MobileTab): "Explorer" | "Editor" | "Inspector" {
  if (tab === "explorer") return "Explorer";
  if (tab === "editor") return "Editor";
  return "Inspector";
}

export function WorkbenchFrame({
  view,
}: {
  readonly view: Extract<WorkspaceView, { kind: "workbench" }>;
}) {
  const profile = useLayoutProfile();
  const [mobileTab, setMobileTab] = useState<MobileTab>(
    view.analysis.buffer.paneLayout?.mobileTab ?? "editor",
  );
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("Changes");
  const blocker = view.analysis.revisionBlockers[0];

  function selectMobileTab(tab: MobileTab) {
    setMobileTab(tab);
    setExplorerOpen(tab === "explorer");
    setInspectorOpen(tab === "inspector");
  }

  return (
    <div
      className="workbench-frame"
      data-profile={profile}
      data-mobile-tab={mobileTab}
      data-explorer-open={explorerOpen ? "true" : "false"}
      data-inspector-open={inspectorOpen ? "true" : "false"}
    >
      <div className="workbench-tablist-wrap">
        <div className="workbench-tablist" role="tablist" aria-label="Workbench panes">
          {mobileTabs.map((tab) => (
            <button
              key={tab}
              type="button"
              className="workbench-tab"
              role="tab"
              aria-selected={mobileTab === tab}
              onClick={() => selectMobileTab(tab)}
            >
              {mobileTabLabel(tab)}
            </button>
          ))}
        </div>
      </div>

      <nav className="workbench-explorer" aria-label="Schema explorer">
        <h2 className="workbench-pane-title">Explorer</h2>
        <section className="workbench-explorer-section" aria-labelledby="working-changes-heading">
          <h3 id="working-changes-heading" className="workbench-section-label">
            Working Changes
          </h3>
        </section>
        <section className="workbench-explorer-section" aria-labelledby="schema-objects-heading">
          <h3 id="schema-objects-heading" className="workbench-section-label">
            Schema
          </h3>
        </section>
        <section className="workbench-explorer-section" aria-labelledby="revisions-heading">
          <h3 id="revisions-heading" className="workbench-section-label">
            Revisions
          </h3>
        </section>
      </nav>

      <section className="workbench-editor" aria-label="schema.sql">
        <div className="workbench-editor-header">
          <h2 className="workbench-pane-title">schema.sql</h2>
          <div className="workbench-pane-toggles">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setExplorerOpen((open) => !open)}
            >
              {explorerOpen ? "Close explorer" : "Open explorer"}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setInspectorOpen((open) => !open)}
            >
              {inspectorOpen ? "Close inspector" : "Open inspector"}
            </button>
          </div>
        </div>
        <pre className="workbench-sql">{view.analysis.buffer.sql}</pre>
      </section>

      <aside className="workbench-inspector" aria-label="Inspector">
        <h2 className="workbench-pane-title">Inspector</h2>
        <div className="workbench-tablist" role="tablist" aria-label="Inspector views">
          {inspectorTabs.map((tab) => (
            <button
              key={tab}
              type="button"
              className="workbench-tab"
              role="tab"
              aria-selected={inspectorTab === tab}
              onClick={() => setInspectorTab(tab)}
            >
              {tab}
            </button>
          ))}
        </div>
      </aside>

      <footer className="workbench-revision-bar" role="contentinfo" aria-label="Create revision">
        <span>
          {view.analysis.changeCount} working change
          {view.analysis.changeCount === 1 ? "" : "s"}
        </span>
        <span>{view.validationLabel}</span>
        <label className="workbench-revision-message">
          Revision message
          <input className="field" disabled value="" />
        </label>
        <button type="button" className="primary-button" disabled>
          Create revision
        </button>
        {blocker ? <span>{blockerSentence(blocker)}</span> : null}
      </footer>
    </div>
  );
}
