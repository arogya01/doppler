import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type {
  EditorSelection,
  WorkbenchPaneLayout,
} from "../../project-workspace/working-buffer";
import type { RevisionId } from "../../semantic-engine";

type Workbench = Extract<WorkspaceView, { readonly kind: "workbench" }>;
type Buffer = Workbench["analysis"]["buffer"];

export interface SaveWorkingBufferInput {
  readonly sql: string;
  readonly identityDecisions: Buffer["identityDecisions"];
  readonly editorSelection: EditorSelection | null;
  readonly paneLayout: WorkbenchPaneLayout | null;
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
    if (pending || creatingRevision || selectedRevisionId) return;
    if (
      sql === buffer.sql &&
      sameEditorSelection(editorSelection, buffer.editorSelection) &&
      samePaneLayout(paneLayout, buffer.paneLayout)
    ) {
      return;
    }
    const timeout = window.setTimeout(() => {
      lastSavedSql.current = sql;
      void saveRef.current({
        sql,
        identityDecisions: buffer.identityDecisions,
        editorSelection,
        paneLayout,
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
