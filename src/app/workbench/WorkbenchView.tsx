import { useEffect, useMemo, useRef, useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type {
  EditorSelection,
  WorkbenchPaneLayout,
} from "../../project-workspace/working-buffer";
import type {
  BranchId,
  IdentityDecision,
  ObjectId,
  RevisionId,
  SchemaOperation,
} from "../../semantic-engine";
import { Explorer } from "./Explorer";
import { Inspector, type InspectorTab } from "./Inspector";
import { RevisionBar } from "./RevisionBar";
import { changeObjectLabel, changeTypeLabel } from "./schema-tree";
import { SqlEditor } from "./SqlEditor";

type Workbench = Extract<WorkspaceView, { kind: "workbench" }>;
const mobileTabs = ["explorer", "editor", "inspector"] as const;
type MobileTab = (typeof mobileTabs)[number];

function layoutProfile(): WorkbenchPaneLayout["profile"] {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "desktop";
  }
  if (window.matchMedia("(min-width: 1180px)").matches) return "desktop";
  if (window.matchMedia("(min-width: 640px)").matches) return "tablet";
  return "mobile";
}

function useLayoutProfile(): WorkbenchPaneLayout["profile"] {
  const [profile, setProfile] = useState<WorkbenchPaneLayout["profile"]>(layoutProfile);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const desktop = window.matchMedia("(min-width: 1180px)");
    const tablet = window.matchMedia("(min-width: 640px)");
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

function relationText(ahead: number | null, behind: number | null): string {
  const parts: string[] = [];
  if ((ahead ?? 0) > 0) {
    parts.push(`${ahead} revision${ahead === 1 ? "" : "s"} ahead`);
  }
  if ((behind ?? 0) > 0) {
    parts.push(`${behind} revision${behind === 1 ? "" : "s"} behind`);
  }
  return parts.length > 0 ? parts.join(", ") : "Up to date";
}

interface WorkbenchViewProps {
  readonly view: Workbench;
  readonly pending: boolean;
  readonly creatingRevision: boolean;
  readonly onSaveWorkingBuffer: (input: {
    readonly sql: string;
    readonly identityDecisions: Workbench["analysis"]["buffer"]["identityDecisions"];
    readonly editorSelection: EditorSelection | null;
    readonly paneLayout: WorkbenchPaneLayout | null;
  }) => void;
  readonly onCreateRevision: (message: string) => void;
  readonly onOpenWorkbench: (branchId: BranchId) => void;
  readonly onApplySchemaAction: (operation: SchemaOperation) => void;
  readonly onOpenMergeRequest: (targetBranchId: BranchId) => void;
  readonly onExportSchema: (revisionId: RevisionId) => void;
  readonly onExportMigration: (fromRevisionId: RevisionId, toRevisionId: RevisionId) => void;
  readonly onResolveIdentityQuestion: (decision: IdentityDecision) => void;
  readonly onDiscardWorkingBuffer: () => void;
  readonly onBranchFromWorkingBuffer: (name: string) => void;
  readonly nextObjectId: () => ObjectId;
}

export function WorkbenchView({
  view,
  pending,
  creatingRevision,
  onSaveWorkingBuffer,
  onCreateRevision,
  onOpenWorkbench,
  onApplySchemaAction,
  onOpenMergeRequest,
  onExportSchema,
  onExportMigration,
  onResolveIdentityQuestion,
  onDiscardWorkingBuffer,
  onBranchFromWorkingBuffer,
  nextObjectId,
}: WorkbenchViewProps) {
  const profile = useLayoutProfile();
  const storedLayout = view.analysis.buffer.paneLayout;
  const [sql, setSql] = useState(view.analysis.buffer.sql);
  const [message, setMessage] = useState("");
  const [selectedObjectId, setSelectedObjectId] = useState<ObjectId | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState<RevisionId | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("Changes");
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [branchFromOpen, setBranchFromOpen] = useState(false);
  const [branchFromName, setBranchFromName] = useState("");
  const [mergeTargetId, setMergeTargetId] = useState<BranchId>(
    view.defaultTargetBranchId ?? view.branchId,
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>(
    storedLayout?.mobileTab ?? "editor",
  );
  const [explorerOpen, setExplorerOpen] = useState(
    storedLayout ? !storedLayout.explorerCollapsed : false,
  );
  const [inspectorOpen, setInspectorOpen] = useState(
    storedLayout ? !storedLayout.inspectorCollapsed : false,
  );
  const [explorerWidthPx, setExplorerWidthPx] = useState(
    storedLayout?.explorerWidthPx ?? 240,
  );
  const [inspectorWidthPx, setInspectorWidthPx] = useState(
    storedLayout?.inspectorWidthPx ?? 320,
  );
  const [explorerCollapsed, setExplorerCollapsed] = useState(
    storedLayout?.explorerCollapsed ?? false,
  );
  const [inspectorCollapsed, setInspectorCollapsed] = useState(
    storedLayout?.inspectorCollapsed ?? false,
  );
  const [editorSelection, setEditorSelection] = useState<EditorSelection | null>(
    view.analysis.buffer.editorSelection,
  );
  const saveRef = useRef(onSaveWorkingBuffer);
  saveRef.current = onSaveWorkingBuffer;
  const lastSavedSql = useRef(view.analysis.buffer.sql);
  const mergeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (branchMenuOpen) {
        setBranchMenuOpen(false);
        event.preventDefault();
        return;
      }
      if (mergeOpen) {
        setMergeOpen(false);
        mergeButtonRef.current?.focus();
        event.preventDefault();
        return;
      }
      if (compareOpen) {
        setCompareOpen(false);
        event.preventDefault();
        return;
      }
      if (branchFromOpen) {
        setBranchFromOpen(false);
        event.preventDefault();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [branchMenuOpen, mergeOpen, compareOpen, branchFromOpen]);

  useEffect(() => {
    if (view.analysis.buffer.sql === lastSavedSql.current) return;
    lastSavedSql.current = view.analysis.buffer.sql;
    setSql(view.analysis.buffer.sql);
    setEditorSelection(view.analysis.buffer.editorSelection);
    setSelectedObjectId(null);
    setSelectedNodeId(null);
    setSelectedRevisionId(null);
  }, [view.analysis.buffer.sql, view.branchId]);

  const paneLayout = useMemo<WorkbenchPaneLayout>(
    () => ({
      profile,
      explorerWidthPx,
      inspectorWidthPx,
      explorerCollapsed,
      inspectorCollapsed,
      mobileTab,
    }),
    [
      profile,
      explorerWidthPx,
      inspectorWidthPx,
      explorerCollapsed,
      inspectorCollapsed,
      mobileTab,
    ],
  );

  useEffect(() => {
    if (pending || creatingRevision || selectedRevisionId) return;
    if (
      sql === view.analysis.buffer.sql &&
      JSON.stringify(paneLayout) === JSON.stringify(view.analysis.buffer.paneLayout)
    ) {
      return;
    }
    const timeout = window.setTimeout(() => {
      lastSavedSql.current = sql;
      saveRef.current({
        sql,
        identityDecisions: view.analysis.buffer.identityDecisions,
        editorSelection,
        paneLayout,
      });
    }, 150);
    return () => window.clearTimeout(timeout);
  }, [
    sql,
    paneLayout,
    pending,
    creatingRevision,
    selectedRevisionId,
    view.analysis.buffer.sql,
    view.analysis.buffer.paneLayout,
    view.analysis.buffer.identityDecisions,
    editorSelection,
  ]);

  const selectedRevision =
    view.recentRevisions.find((revision) => revision.id === selectedRevisionId) ??
    null;
  const snapshot = view.analysis.candidateSnapshot;
  const selectedObject = selectedObjectId
    ? snapshot?.objects[selectedObjectId] ??
      view.headSnapshot.objects[selectedObjectId] ??
      null
    : null;
  const editorValue = selectedRevision ? selectedRevision.sql : sql;
  const readOnly = selectedRevision !== null;
  const mergeEnabled = (view.aheadCount ?? 0) > 0;
  const explorerLandmark = profile === "tablet" ? "dialog" : "navigation";

  function selectMobileTab(tab: MobileTab) {
    setMobileTab(tab);
    setExplorerOpen(tab === "explorer");
    setInspectorOpen(tab === "inspector");
  }

  const desktopColumns =
    profile === "desktop"
      ? `${explorerCollapsed ? 0 : explorerWidthPx}px 4px minmax(0, 1fr) 4px ${inspectorCollapsed ? 0 : inspectorWidthPx}px`
      : undefined;

  return (
    <div
      className="workbench-frame"
      data-profile={profile}
      data-mobile-tab={mobileTab}
      data-explorer-open={explorerOpen ? "true" : "false"}
      data-inspector-open={inspectorOpen ? "true" : "false"}
      aria-busy={creatingRevision || pending}
      style={desktopColumns ? { gridTemplateColumns: desktopColumns } : undefined}
    >
      <header className="workbench-header" role="banner" aria-label="Workbench header">
        <div className="workbench-header-title">
          {view.projectName} / {view.branchName}
        </div>
        <div className="workbench-branch-selector">
          <button
            type="button"
            className="workbench-branch-button"
            aria-label="Source branch"
            aria-haspopup="listbox"
            aria-expanded={branchMenuOpen}
            onClick={() => setBranchMenuOpen((open) => !open)}
          >
            {view.branchName}
          </button>
          {branchMenuOpen ? (
            <ul className="workbench-branch-menu" role="listbox" id="source-branch-list">
              {view.branches.map((branch) => (
                <li
                  key={branch.id}
                  role="option"
                  aria-selected={branch.id === view.branchId}
                  onClick={() => {
                    setBranchMenuOpen(false);
                    if (branch.id !== view.branchId) onOpenWorkbench(branch.id);
                  }}
                >
                  {branch.name}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <span>{relationText(view.aheadCount, view.behindCount)}</span>
        <span>
          {view.analysis.changeCount} working change
          {view.analysis.changeCount === 1 ? "" : "s"}
        </span>
        <span>{view.validationLabel}</span>
        <button
          ref={mergeButtonRef}
          type="button"
          className="secondary-button"
          disabled={!mergeEnabled || pending}
          onClick={() => {
            setMergeTargetId(view.defaultTargetBranchId ?? view.branchId);
            setMergeOpen(true);
          }}
        >
          Open merge request
        </button>
      </header>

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

      <nav
        className="workbench-explorer workbench-pane"
        aria-label="Schema explorer"
        role={explorerLandmark}
        {...(profile === "tablet" ? { "aria-modal": explorerOpen } : {})}
      >
        <div className="workbench-pane-heading">
          <h2 className="workbench-pane-title">Explorer</h2>
          <button
            type="button"
            className="workbench-icon-button"
            onClick={() => setExplorerCollapsed((value) => !value)}
          >
            {explorerCollapsed ? "Expand explorer" : "Collapse explorer"}
          </button>
        </div>
        <Explorer
          view={view}
          selectedNodeId={selectedNodeId}
          selectedRevisionId={selectedRevisionId}
          onSelectNode={(nodeId, objectId) => {
            setSelectedNodeId(nodeId);
            setSelectedObjectId(objectId);
            setSelectedRevisionId(null);
            setInspectorTab("Changes");
          }}
          onSelectRevision={(revisionId) => {
            setSelectedRevisionId(revisionId);
            setSelectedObjectId(null);
            setSelectedNodeId(null);
            setInspectorTab("Changes");
          }}
        />
      </nav>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize explorer"
        tabIndex={0}
        className="workbench-separator"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            setExplorerWidthPx((width) => Math.max(160, width - 16));
          }
          if (event.key === "ArrowRight") {
            setExplorerWidthPx((width) => Math.min(480, width + 16));
          }
        }}
      />

      <section className="workbench-editor workbench-pane" aria-labelledby="schema-sql-heading">
        <div className="workbench-editor-header">
          <h2 id="schema-sql-heading" className="workbench-pane-title">
            schema.sql
          </h2>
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
        {selectedRevision ? (
          <p className="workbench-banner">
            Viewing revision {selectedRevision.message}
          </p>
        ) : null}
        {view.analysis.outOfDate ? (
          <div className="workbench-banner workbench-outdated">
            <p>Out of date</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setCompareOpen(true)}
              >
                Compare with branch head
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={pending}
                onClick={onDiscardWorkingBuffer}
              >
                Discard buffer
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setBranchFromName("");
                  setBranchFromOpen(true);
                }}
              >
                Create branch from buffer
              </button>
            </div>
          </div>
        ) : null}
        <SqlEditor
          sql={editorValue}
          readOnly={readOnly || creatingRevision}
          diagnostics={view.analysis.diagnostics}
          objectRanges={view.analysis.objectRanges}
          selectedObjectId={selectedObjectId}
          baseSql={view.baseSql}
          snapshot={snapshot}
          onChange={(nextSql, selection) => {
            if (readOnly) return;
            setSql(nextSql);
            setEditorSelection(selection);
          }}
        />
      </section>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize inspector"
        tabIndex={0}
        className="workbench-separator"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            setInspectorWidthPx((width) => Math.min(480, width + 16));
          }
          if (event.key === "ArrowRight") {
            setInspectorWidthPx((width) => Math.max(240, width - 16));
          }
        }}
      />

      <aside className="workbench-inspector workbench-pane" aria-label="Inspector">
        <div className="workbench-pane-heading">
          <h2 className="workbench-pane-title">Inspector</h2>
          <button
            type="button"
            className="workbench-icon-button"
            onClick={() => setInspectorCollapsed((value) => !value)}
          >
            {inspectorCollapsed ? "Expand inspector" : "Collapse inspector"}
          </button>
        </div>
        <Inspector
          view={view}
          tab={inspectorTab}
          onTabChange={setInspectorTab}
          selectedObject={selectedObject}
          onSelectObject={(objectId) => {
            setSelectedObjectId(objectId);
            setSelectedNodeId(objectId);
            setSelectedRevisionId(null);
          }}
          pending={pending}
          nextObjectId={nextObjectId}
          onApplySchemaAction={onApplySchemaAction}
          selectedRevision={selectedRevision}
          onExportSchema={onExportSchema}
          onExportMigration={onExportMigration}
          onResolveIdentityQuestion={onResolveIdentityQuestion}
        />
      </aside>

      <RevisionBar
        changeCount={view.analysis.changeCount}
        validationLabel={view.validationLabel}
        message={message}
        onMessageChange={setMessage}
        onCreateRevision={() => {
          if (sql !== view.analysis.buffer.sql) {
            onSaveWorkingBuffer({
              sql,
              identityDecisions: view.analysis.buffer.identityDecisions,
              editorSelection,
              paneLayout,
            });
          }
          onCreateRevision(message);
        }}
        analysisBlockers={view.analysis.revisionBlockers}
        creatingRevision={creatingRevision}
        pending={pending}
      />

      {compareOpen ? (
        <dialog className="new-branch-dialog" open aria-labelledby="compare-head-title">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setCompareOpen(false);
            }}
          >
            <h2 id="compare-head-title" className="section-title">
              Compare with branch head
            </h2>
            <p className="muted-copy mt-2 text-sm">
              Read-only comparison of the working buffer against the current branch head.
            </p>
            {view.headToBufferDiff ? (
              <ul className="workbench-change-list mt-4">
                {view.headToBufferDiff.changes.map((change, index) => (
                  <li key={`${change.kind}:${change.objectId}:${index}`}>
                    {changeObjectLabel(change, snapshot)} · {changeTypeLabel(change.kind)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="workbench-empty mt-4">
                The buffer cannot be compared until SQL parses into a snapshot.
              </p>
            )}
            <div className="mt-5">
              <button type="submit" className="secondary-button">
                Close
              </button>
            </div>
          </form>
        </dialog>
      ) : null}

      {branchFromOpen ? (
        <dialog className="new-branch-dialog" open aria-labelledby="branch-from-title">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!branchFromName.trim()) return;
              onBranchFromWorkingBuffer(branchFromName.trim());
              setBranchFromOpen(false);
            }}
          >
            <h2 id="branch-from-title" className="section-title">
              Create branch from buffer
            </h2>
            <label className="field-label mt-4 grid gap-2">
              Branch name
              <input
                className="field"
                value={branchFromName}
                onChange={(event) => setBranchFromName(event.target.value)}
              />
            </label>
            <div className="mt-5 flex gap-3">
              <button
                type="submit"
                className="primary-button"
                disabled={pending || !branchFromName.trim()}
              >
                Create branch from buffer
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setBranchFromOpen(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      ) : null}

      {mergeOpen ? (
        <dialog className="new-branch-dialog" open aria-labelledby="open-merge-title">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onOpenMergeRequest(mergeTargetId);
              setMergeOpen(false);
            }}
          >
            <h2 id="open-merge-title" className="section-title">
              Open merge request
            </h2>
            <label className="field-label mt-4 grid gap-2">
              Target branch
              <select
                className="field"
                value={mergeTargetId}
                onChange={(event) => setMergeTargetId(event.target.value as BranchId)}
              >
                {view.branches
                  .filter((branch) => branch.id !== view.branchId)
                  .map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
              </select>
            </label>
            <div className="mt-5 flex gap-3">
              <button type="submit" className="primary-button">
                Open merge request
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setMergeOpen(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}
