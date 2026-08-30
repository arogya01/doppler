import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type {
  EditorSelection,
  WorkbenchPaneLayout,
} from "../../project-workspace/working-buffer";
import type { RevisionId } from "../../semantic-engine";

type Workbench = Extract<WorkspaceView, { readonly kind: "workbench" }>;
type Buffer = Workbench["analysis"]["buffer"];

interface LocalState {
  readonly branchId: Workbench["branchId"];
  readonly sql: string;
  readonly identityDecisionsFingerprint: string;
  readonly editorSelection: EditorSelection | null;
  readonly paneLayout: WorkbenchPaneLayout;
}

export interface SaveWorkingBufferInput {
  readonly sql: string;
  readonly identityDecisions: Buffer["identityDecisions"];
  readonly editorSelection: EditorSelection | null;
  readonly paneLayout: WorkbenchPaneLayout | null;
}

function fingerprintSequence(values: readonly string[]): string {
  return `${values.length};${values
    .map((value) => `${value.length}:${value}`)
    .join("")}`;
}

function fingerprintIdentityDecisions(
  decisions: Buffer["identityDecisions"],
): string {
  return fingerprintSequence(
    decisions.map((decision) =>
      fingerprintSequence([
        decision.kind,
        decision.establishedObjectId,
        fingerprintSequence(decision.establishedAddress),
        fingerprintSequence(decision.candidateAddress),
        decision.objectKind,
      ]),
    ),
  );
}

function samePaneLayout(
  left: WorkbenchPaneLayout | null,
  right: WorkbenchPaneLayout | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.profile === right.profile &&
    left.explorerWidthPx === right.explorerWidthPx &&
    left.inspectorWidthPx === right.inspectorWidthPx &&
    left.explorerCollapsed === right.explorerCollapsed &&
    left.inspectorCollapsed === right.inspectorCollapsed &&
    left.mobileTab === right.mobileTab
  );
}

function sameEditorSelection(
  left: EditorSelection | null,
  right: EditorSelection | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.from === right.from &&
    left.to === right.to &&
    left.scrollTop === right.scrollTop
  );
}

function sameLocalState(left: LocalState, right: LocalState): boolean {
  return (
    left.branchId === right.branchId &&
    left.sql === right.sql &&
    left.identityDecisionsFingerprint ===
      right.identityDecisionsFingerprint &&
    sameEditorSelection(left.editorSelection, right.editorSelection) &&
    samePaneLayout(left.paneLayout, right.paneLayout)
  );
}

export function useWorkbenchAutosave({
  buffer,
  branchId,
  paneLayout,
  pending,
  creatingRevision,
  selectedRevisionId,
  onSaveWorkingBuffer,
  onExternalBufferChange,
}: {
  readonly buffer: Buffer;
  readonly branchId: Workbench["branchId"];
  readonly paneLayout: WorkbenchPaneLayout;
  readonly pending: boolean;
  readonly creatingRevision: boolean;
  readonly selectedRevisionId: RevisionId | null;
  readonly onSaveWorkingBuffer: (
    input: SaveWorkingBufferInput,
  ) => Promise<boolean>;
  readonly onExternalBufferChange: () => void;
}) {
  const [sql, setSql] = useState(buffer.sql);
  const [editorSelection, setEditorSelection] = useState<EditorSelection | null>(
    buffer.editorSelection,
  );
  const saveRef = useRef(onSaveWorkingBuffer);
  const externalBufferChangeRef = useRef(onExternalBufferChange);
  const lastSavedSql = useRef(buffer.sql);
  const localStateVersion = useRef(0);
  const failedVersion = useRef<number | null>(null);
  const inFlightVersion = useRef<number | null>(null);
  const observedLocalState = useRef<LocalState>({
    branchId,
    sql,
    identityDecisionsFingerprint: fingerprintIdentityDecisions(
      buffer.identityDecisions,
    ),
    editorSelection,
    paneLayout,
  });

  useEffect(() => {
    saveRef.current = onSaveWorkingBuffer;
  }, [onSaveWorkingBuffer]);

  useEffect(() => {
    externalBufferChangeRef.current = onExternalBufferChange;
  }, [onExternalBufferChange]);

  useEffect(() => {
    if (buffer.sql === lastSavedSql.current) return;
    lastSavedSql.current = buffer.sql;
    setSql(buffer.sql);
    setEditorSelection(buffer.editorSelection);
    externalBufferChangeRef.current();
  }, [branchId, buffer.editorSelection, buffer.sql]);

  useEffect(() => {
    const current: LocalState = {
      branchId,
      sql,
      identityDecisionsFingerprint: fingerprintIdentityDecisions(
        buffer.identityDecisions,
      ),
      editorSelection,
      paneLayout,
    };
    if (sameLocalState(observedLocalState.current, current)) return;
    observedLocalState.current = current;
    localStateVersion.current += 1;
  }, [branchId, buffer.identityDecisions, editorSelection, paneLayout, sql]);

  useEffect(() => {
    if (pending || creatingRevision || selectedRevisionId) return;
    if (
      sql === buffer.sql &&
      sameEditorSelection(editorSelection, buffer.editorSelection) &&
      samePaneLayout(paneLayout, buffer.paneLayout)
    ) {
      return;
    }
    const version = localStateVersion.current;
    if (
      failedVersion.current === version ||
      inFlightVersion.current === version
    ) {
      return;
    }
    const timeout = window.setTimeout(() => {
      inFlightVersion.current = version;
      lastSavedSql.current = sql;
      const input: SaveWorkingBufferInput = {
        sql,
        identityDecisions: buffer.identityDecisions,
        editorSelection,
        paneLayout,
      };
      void saveRef.current(input).then((saved) => {
        if (inFlightVersion.current === version) {
          inFlightVersion.current = null;
        }
        if (saved) return;
        failedVersion.current = version;
      });
    }, 150);
    return () => window.clearTimeout(timeout);
  }, [
    buffer.identityDecisions,
    buffer.paneLayout,
    buffer.sql,
    creatingRevision,
    editorSelection,
    paneLayout,
    pending,
    selectedRevisionId,
    sql,
  ]);

  const saveBeforeRevision = useCallback(async () => {
    if (sql === buffer.sql) return true;
    return onSaveWorkingBuffer({
      sql,
      identityDecisions: buffer.identityDecisions,
      editorSelection,
      paneLayout,
    });
  }, [buffer.identityDecisions, buffer.sql, editorSelection, onSaveWorkingBuffer, paneLayout, sql]);

  return {
    sql,
    setSql,
    editorSelection,
    setEditorSelection,
    saveBeforeRevision,
  };
}
