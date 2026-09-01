import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
} from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type {
  BranchId,
  IdentityDecision,
  ObjectId,
  RevisionId,
  SchemaOperation,
} from "../../semantic-engine";
import { NativeDialog } from "../NativeDialog";
import { Explorer } from "./Explorer";
import { Inspector } from "./Inspector";
import type { InspectorTab } from "./inspector-tabs";
import { RevisionBar } from "./RevisionBar";
import { changeObjectLabel, changeTypeLabel } from "./schema-tree";
import {
  SqlEditor,
  type SqlEditorHandle,
  type SqlEditorLocation,
} from "./SqlEditor";
import {
  boundedInspectorWidth,
  MAX_INSPECTOR_WIDTH_PX,
  minimumInspectorWidth,
  mobileTabLabel,
  mobileTabs,
  useWorkbenchLayout,
} from "./use-workbench-layout";
import {
  type SaveWorkingBufferInput,
  useWorkbenchAutosave,
} from "./use-workbench-autosave";
import { useWorkbenchOverlays } from "./use-workbench-overlays";

type Workbench = Extract<WorkspaceView, { kind: "workbench" }>;

interface WorkbenchFrameStyle extends CSSProperties {
  readonly "--workbench-inspector-width": string;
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

function BranchSelector({
  branches,
  currentBranchId,
  branchName,
  open,
  onToggle,
  onClose,
  onSelect,
}: {
  readonly branches: Workbench["branches"];
  readonly currentBranchId: BranchId;
  readonly branchName: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
  readonly onSelect: (branchId: BranchId) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    const currentIndex = branches.findIndex((b) => b.id === currentBranchId);
    setActiveIndex(currentIndex >= 0 ? currentIndex : 0);
    requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const items = list.querySelectorAll<HTMLLIElement>('[role="option"]');
      items[currentIndex >= 0 ? currentIndex : 0]?.focus();
    });
  }, [open, branches, currentBranchId]);

  function handleListKeyDown(event: ReactKeyboardEvent<HTMLUListElement>) {
    const count = branches.length;
    if (count === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (activeIndex + 1) % count;
      setActiveIndex(next);
      listRef.current?.querySelectorAll<HTMLLIElement>('[role="option"]')[next]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = (activeIndex - 1 + count) % count;
      setActiveIndex(prev);
      listRef.current?.querySelectorAll<HTMLLIElement>('[role="option"]')[prev]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
      listRef.current?.querySelectorAll<HTMLLIElement>('[role="option"]')[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(count - 1);
      listRef.current?.querySelectorAll<HTMLLIElement>('[role="option"]')[count - 1]?.focus();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const branch = branches[activeIndex];
      if (branch) onSelect(branch.id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div className="workbench-branch-selector">
      <button
        type="button"
        className="workbench-branch-button"
        aria-label="Source branch"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={onToggle}
      >
        {branchName}
      </button>
      {open ? (
        <ul
          ref={listRef}
          className="workbench-branch-menu"
          role="listbox"
          id="source-branch-list"
          onKeyDown={handleListKeyDown}
        >
          {branches.map((branch, index) => (
            <li
              key={branch.id}
              role="option"
              tabIndex={index === activeIndex ? 0 : -1}
              aria-selected={branch.id === currentBranchId}
              onClick={() => onSelect(branch.id)}
            >
              {branch.name}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

interface WorkbenchViewProps {
  readonly view: Workbench;
  readonly pending: boolean;
  readonly creatingRevision: boolean;
  readonly onSaveWorkingBuffer: (
    input: SaveWorkingBufferInput,
  ) => Promise<boolean>;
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

export function WorkbenchView(props: WorkbenchViewProps) {
  return (
    <WorkbenchController
      key={`${props.view.projectId}:${props.view.branchId}`}
      {...props}
    />
  );
}

function WorkbenchController({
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
  const storedLayout = view.analysis.buffer.paneLayout;
  const [message, setMessage] = useState("");
  const [selectedObjectId, setSelectedObjectId] = useState<ObjectId | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState<RevisionId | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("Changes");
  const sqlEditorRef = useRef<SqlEditorHandle>(null);
  const inspectorResizeRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startWidthPx: number;
  } | null>(null);
  const clearSelection = useCallback(() => {
    setSelectedObjectId(null);
    setSelectedNodeId(null);
    setSelectedRevisionId(null);
  }, []);
  const {
    profile,
    mobileTab,
    explorerOpen,
    inspectorOpen,
    inspectorWidthPx,
    explorerCollapsed,
    inspectorCollapsed,
    paneLayout,
    desktopColumns,
    selectMobileTab,
    setExplorerOpen,
    setInspectorOpen,
    setExplorerWidthPx,
    setInspectorWidthPx,
    setExplorerCollapsed,
    setInspectorCollapsed,
  } = useWorkbenchLayout(storedLayout);
  const {
    sql,
    setSql,
    setEditorSelection,
    saveBeforeRevision,
  } = useWorkbenchAutosave({
    buffer: view.analysis.buffer,
    branchId: view.branchId,
    paneLayout,
    pending,
    creatingRevision,
    selectedRevisionId,
    onSaveWorkingBuffer,
    onExternalBufferChange: clearSelection,
  });
  const {
    branchMenuOpen,
    mergeOpen,
    compareOpen,
    branchFromOpen,
    branchFromName,
    mergeTargetId,
    mergeButtonRef,
    setBranchMenuOpen,
    setMergeOpen,
    setCompareOpen,
    setBranchFromOpen,
    setBranchFromName,
    setMergeTargetId,
  } = useWorkbenchOverlays({
    branchId: view.branchId,
    defaultTargetBranchId: view.defaultTargetBranchId,
  });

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
  const frameStyle: WorkbenchFrameStyle = {
    "--workbench-inspector-width": `${inspectorWidthPx}px`,
    ...(desktopColumns ? { gridTemplateColumns: desktopColumns } : {}),
  };

  function startInspectorResize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    inspectorResizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidthPx: inspectorWidthPx,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function resizeInspector(event: PointerEvent<HTMLDivElement>) {
    const resize = inspectorResizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    setInspectorWidthPx(
      boundedInspectorWidth(
        resize.startWidthPx + resize.startX - event.clientX,
        profile,
      ),
    );
  }

  function finishInspectorResize(event: PointerEvent<HTMLDivElement>) {
    const resize = inspectorResizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    inspectorResizeRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }

  return (
    <div
      className="workbench-frame"
      data-profile={profile}
      data-mobile-tab={mobileTab}
      data-explorer-open={explorerOpen ? "true" : "false"}
      data-inspector-open={inspectorOpen ? "true" : "false"}
      aria-busy={creatingRevision || pending}
      style={frameStyle}
    >
      <header className="workbench-header" role="banner" aria-label="Workbench header">
        <div className="workbench-header-title">
          {view.projectName} / {view.branchName}
        </div>
        <BranchSelector
          branches={view.branches}
          currentBranchId={view.branchId}
          branchName={view.branchName}
          open={branchMenuOpen}
          onToggle={() => setBranchMenuOpen((open) => !open)}
          onClose={() => setBranchMenuOpen(false)}
          onSelect={(branchId) => {
            setBranchMenuOpen(false);
            if (branchId !== view.branchId) onOpenWorkbench(branchId);
          }}
        />
        <span>{relationText(view.aheadCount, view.behindCount)}</span>
        <span>
          {view.analysis.changeCount} working change
          {view.analysis.changeCount === 1 ? "" : "s"}
        </span>
        <span>{view.validationLabel}</span>
        <div className="workbench-header-actions">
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
        </div>
      </header>

      <div className="workbench-tablist-wrap">
        <div
          className="workbench-tablist"
          role="tablist"
          aria-label="Workbench panes"
          onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
            const currentIndex = mobileTabs.indexOf(mobileTab);
            if (event.key === "ArrowRight" || event.key === "ArrowDown") {
              event.preventDefault();
              const nextIndex = (currentIndex + 1) % mobileTabs.length;
              const next = mobileTabs[nextIndex];
              if (!next) return;
              selectMobileTab(next);
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
            }
            if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
              event.preventDefault();
              const prevIndex = (currentIndex - 1 + mobileTabs.length) % mobileTabs.length;
              const prev = mobileTabs[prevIndex];
              if (!prev) return;
              selectMobileTab(prev);
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[prevIndex]?.focus();
            }
          }}
        >
          {mobileTabs.map((tab) => (
            <button
              key={tab}
              type="button"
              className="workbench-tab"
              role="tab"
              aria-selected={mobileTab === tab}
              tabIndex={mobileTab === tab ? 0 : -1}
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
        hidden={profile !== "desktop"}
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
          savedSelection={selectedRevision ? null : view.analysis.buffer.editorSelection}
          baseSql={view.baseSql}
          snapshot={snapshot}
          editorRef={sqlEditorRef}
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
        aria-valuemin={minimumInspectorWidth(profile)}
        aria-valuemax={MAX_INSPECTOR_WIDTH_PX}
        aria-valuenow={inspectorWidthPx}
        aria-valuetext={`${inspectorWidthPx} pixels`}
        tabIndex={0}
        hidden={
          profile === "mobile" ||
          (profile === "tablet" && !inspectorOpen)
        }
        className="workbench-separator"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            setInspectorWidthPx((width) =>
              boundedInspectorWidth(width + 16, profile),
            );
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            setInspectorWidthPx((width) =>
              boundedInspectorWidth(width - 16, profile),
            );
          }
        }}
        onPointerDown={startInspectorResize}
        onPointerMove={resizeInspector}
        onPointerUp={finishInspectorResize}
        onPointerCancel={finishInspectorResize}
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
          onActivateDiagnostic={(location: SqlEditorLocation) => {
            if (location.kind === "object") {
              setSelectedObjectId(location.objectId);
              setSelectedNodeId(location.objectId);
              setSelectedRevisionId(null);
            }
            sqlEditorRef.current?.focusLocation(location);
          }}
        />
      </aside>

      <RevisionBar
        changeCount={view.analysis.changeCount}
        validationLabel={view.validationLabel}
        message={message}
        onMessageChange={setMessage}
        onCreateRevision={() => {
          void (async () => {
            const saved = await saveBeforeRevision();
            if (!saved) return;
            onCreateRevision(message);
          })();
        }}
        analysisBlockers={view.analysis.revisionBlockers}
        creatingRevision={creatingRevision}
        pending={pending}
      />

      <NativeDialog
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        labelledBy="compare-head-title"
      >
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
      </NativeDialog>

      <NativeDialog
        open={branchFromOpen}
        onClose={() => setBranchFromOpen(false)}
        labelledBy="branch-from-title"
      >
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
      </NativeDialog>

      <NativeDialog
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        labelledBy="open-merge-title"
      >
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
              onChange={(event) => {
                const selectedBranch = view.branches.find(
                  (branch) => branch.id === event.currentTarget.value,
                );
                if (selectedBranch) setMergeTargetId(selectedBranch.id);
              }}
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
      </NativeDialog>
    </div>
  );
}
