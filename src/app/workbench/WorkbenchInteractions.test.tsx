import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import {
  commerceIds,
  commerceProjectIds,
  commerceValidatedSnapshot,
} from "../../fixtures/commerce-project";
import type { WorkspaceView } from "../../project-workspace/commands";
import type { IdentityQuestion } from "../../project-workspace/identity-reconciliation";
import type {
  WorkingBufferAnalysis,
  WorkingDiagnostic,
} from "../../project-workspace/working-buffer";
import {
  branchId,
  objectId,
  projectId,
  revisionId,
  type ObjectId,
} from "../../semantic-engine";
import { Explorer } from "./Explorer";
import { SqlEditor } from "./SqlEditor";
import { WorkbenchView } from "./WorkbenchView";

type Workbench = Extract<WorkspaceView, { readonly kind: "workbench" }>;

const sql = [
  'CREATE TABLE "public"."customers" ("id" uuid);',
  'CREATE TABLE "public"."orders" ("id" bigint);',
].join("\n");

const establishedClientsId = objectId("table_established_clients");
const identityQuestion: IdentityQuestion = {
  establishedObjectId: establishedClientsId,
  establishedAddress: ["public", "clients"],
  candidateAddress: ["public", "customers"],
  objectKind: "table",
  evidence: {
    eligible: true,
    codes: ["same-object-kind", "shared-name-token"],
    baseObjectId: establishedClientsId,
    candidateObjectId: commerceIds.customers,
    baseNameTokens: ["clients"],
    candidateNameTokens: ["customers"],
    sharedNameTokens: [],
    baseStructuralSignature: "table",
    candidateStructuralSignature: "table",
  },
};

function workingAnalysis(
  diagnostics: readonly WorkingDiagnostic[] = [],
): WorkingBufferAnalysis {
  const invalidSchema = diagnostics.some(
    (diagnostic) => diagnostic.kind === "invalid-schema",
  );
  const invalidSql = diagnostics.some(
    (diagnostic) => diagnostic.kind === "sql-syntax",
  );
  const unsupportedSql = diagnostics.some(
    (diagnostic) => diagnostic.kind === "unsupported-sql",
  );
  const identityDiagnostic = diagnostics.find(
    (diagnostic) => diagnostic.kind === "identity-question",
  );
  const shared = {
    buffer: {
      projectId: projectId("project_workbench_test"),
      branchId: branchId("branch_workbench_test"),
      baseRevisionId: revisionId("revision_workbench_test"),
      sql,
      identityDecisions: [],
      editorSelection: null,
      paneLayout: null,
      updatedAt: "2026-08-30T00:00:00.000Z",
    },
    outOfDate: false,
    diagnostics,
    identityQuestions: [],
    changeCount: 0,
    objectRanges: [
      { objectId: commerceIds.customers, from: 0, to: 48 },
      { objectId: commerceIds.orders, from: 49, to: sql.length },
    ],
  } as const;
  if (invalidSql) {
    return {
      ...shared,
      state: "invalid-sql",
      candidateSnapshot: null,
      workingChanges: null,
      migrationSql: null,
      migrationBlocker: "SQL parsing failed.",
      revisionBlockers: [{ kind: "sql-parse-failed" }],
    };
  }
  if (invalidSchema) {
    return {
      ...shared,
      state: "invalid-schema",
      candidateSnapshot: null,
      workingChanges: null,
      migrationSql: null,
      migrationBlocker: "The candidate snapshot is invalid.",
      revisionBlockers: [{ kind: "invalid-candidate-snapshot" }],
    };
  }
  if (unsupportedSql) {
    return {
      ...shared,
      state: "unsupported-sql",
      candidateSnapshot: null,
      workingChanges: null,
      migrationSql: null,
      migrationBlocker: "Unsupported SQL.",
      revisionBlockers: [{ kind: "unsupported-sql" }],
    };
  }
  if (identityDiagnostic?.kind === "identity-question") {
    return {
      ...shared,
      state: "unresolved-identity-question",
      candidateSnapshot: commerceValidatedSnapshot,
      workingChanges: {
        base: commerceValidatedSnapshot,
        target: commerceValidatedSnapshot,
        changes: [],
      },
      identityQuestions: [identityDiagnostic.question],
      migrationSql: null,
      migrationBlocker: "Unresolved identity question.",
      revisionBlockers: [{ kind: "unresolved-identity-question" }],
    };
  }
  return {
    ...shared,
    state: "clean",
    candidateSnapshot: commerceValidatedSnapshot,
    workingChanges: {
      base: commerceValidatedSnapshot,
      target: commerceValidatedSnapshot,
      changes: [],
    },
    migrationSql: null,
    migrationBlocker: "No working changes.",
    revisionBlockers: [{ kind: "no-working-changes" }],
  };
}

function workbenchView(
  diagnostics: readonly WorkingDiagnostic[] = [],
): Workbench {
  return {
    kind: "workbench",
    projectId: projectId("project_workbench_test"),
    projectName: "Workbench test",
    branchId: branchId("branch_workbench_test"),
    branchName: "checkout",
    defaultTargetBranchId: branchId("branch_main"),
    defaultTargetBranchName: "main",
    aheadCount: 0,
    behindCount: 0,
    analysis: workingAnalysis(diagnostics),
    branches: [
      { id: branchId("branch_workbench_test"), name: "checkout" },
      { id: branchId("branch_main"), name: "main" },
    ],
    validationLabel: diagnostics.length === 0 ? "Schema valid" : "Needs attention",
    headSnapshot: commerceValidatedSnapshot,
    baseSql: sql,
    branchHeadSql: sql,
    headToBufferDiff: null,
    recentRevisions: [
      {
        id: commerceProjectIds.baseRevision,
        message: "Import schema",
        createdAt: "2026-08-29T00:00:00.000Z",
        parentCount: 0,
        evidenceKind: "import",
        sql,
        parentRevisionId: null,
        parentDiff: null,
        snapshot: commerceValidatedSnapshot,
      },
    ],
  };
}

function WorkbenchHarness({
  diagnostics = [],
  view,
  onSaveWorkingBuffer = vi.fn(),
}: {
  readonly diagnostics?: readonly WorkingDiagnostic[];
  readonly view?: Workbench;
  readonly onSaveWorkingBuffer?: () => void;
}) {
  return (
    <WorkbenchView
      view={view ?? workbenchView(diagnostics)}
      pending={false}
      creatingRevision={false}
      onSaveWorkingBuffer={onSaveWorkingBuffer}
      onCreateRevision={vi.fn()}
      onOpenWorkbench={vi.fn()}
      onApplySchemaAction={vi.fn()}
      onOpenMergeRequest={vi.fn()}
      onExportSchema={vi.fn()}
      onExportMigration={vi.fn()}
      onResolveIdentityQuestion={vi.fn()}
      onDiscardWorkingBuffer={vi.fn()}
      onBranchFromWorkingBuffer={vi.fn()}
      nextObjectId={() => objectId("object_next")}
    />
  );
}

function editorView(): EditorView {
  const textbox = screen.getByRole("textbox", { name: "schema.sql" });
  const editor = textbox.closest(".cm-editor") ?? textbox;
  if (!(editor instanceof HTMLElement)) {
    throw new Error("Expected CodeMirror editor element");
  }
  const view = EditorView.findFromDOM(editor);
  if (!view) throw new Error("Expected CodeMirror editor view");
  return view;
}

test("schema tree uses one roving tab stop and supports the standard tree keys", async () => {
  const user = userEvent.setup();
  const selections: { nodeId: string; objectId: ObjectId | null }[] = [];

  function Harness() {
    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
    return (
      <Explorer
        view={workbenchView()}
        selectedNodeId={selectedNodeId}
        selectedRevisionId={null}
        onSelectNode={(nodeId, selectedObjectId) => {
          selections.push({ nodeId, objectId: selectedObjectId });
          setSelectedNodeId(nodeId);
        }}
        onSelectRevision={vi.fn()}
      />
    );
  }

  render(<Harness />);
  const tree = screen.getByRole("tree", { name: "Schema" });
  const publicNode = within(tree).getByRole("treeitem", { name: "public" });
  const customersNode = within(tree).getByRole("treeitem", { name: "customers" });
  const customersIdNode = within(tree).getByRole("treeitem", {
    name: "customers.id",
  });
  const lastNode = within(tree).getByRole("treeitem", {
    name: "payments_order_idx",
  });

  expect(within(tree).getAllByRole("treeitem").filter((node) => node.tabIndex === 0)).toEqual([
    publicNode,
  ]);
  publicNode.focus();
  await user.keyboard("{ArrowRight}");
  expect(customersNode).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(customersIdNode).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(customersIdNode).not.toHaveFocus();
  await user.keyboard("{ArrowUp}");
  expect(customersIdNode).toHaveFocus();
  await user.keyboard("{End}");
  expect(lastNode).toHaveFocus();
  await user.keyboard("{Home}");
  expect(publicNode).toHaveFocus();
  await user.keyboard("{ArrowLeft}");
  expect(publicNode).toHaveAttribute("aria-expanded", "false");
  await user.keyboard("{ArrowRight}");
  expect(publicNode).toHaveAttribute("aria-expanded", "true");
  await user.keyboard("{ArrowRight}{Enter}");
  expect(selections.at(-1)).toEqual({
    nodeId: commerceIds.customers,
    objectId: commerceIds.customers,
  });
  await user.keyboard(" ");
  expect(selections.at(-1)).toEqual({
    nodeId: commerceIds.customers,
    objectId: commerceIds.customers,
  });
  await user.keyboard("{ArrowLeft}");
  expect(
    within(tree).getByRole("treeitem", { name: "customers" }),
  ).toHaveAttribute("aria-expanded", "false");
  await user.keyboard("{ArrowLeft}");
  expect(publicNode).toHaveFocus();
  expect(within(tree).getAllByRole("treeitem").filter((node) => node.tabIndex === 0)).toEqual([
    publicNode,
  ]);
});

test("CodeMirror restores and clamps saved selection with fractional scroll", () => {
  const { rerender } = render(
    <SqlEditor
      sql={sql}
      readOnly={false}
      diagnostics={[]}
      objectRanges={[]}
      selectedObjectId={null}
      savedSelection={{ from: 7, to: 10_000, scrollTop: 12.5 }}
      baseSql={sql}
      snapshot={commerceValidatedSnapshot}
      onChange={vi.fn()}
    />,
  );
  const view = editorView();
  expect(view.state.selection.main.from).toBe(7);
  expect(view.state.selection.main.to).toBe(sql.length);
  expect(view.scrollDOM.scrollTop).toBe(12.5);

  view.dispatch({ selection: { anchor: 2, head: 4 } });
  rerender(
    <SqlEditor
      sql={sql}
      readOnly={false}
      diagnostics={[]}
      objectRanges={[]}
      selectedObjectId={null}
      savedSelection={{ from: 7, to: 10_000, scrollTop: 12.5 }}
      baseSql={sql}
      snapshot={commerceValidatedSnapshot}
      onChange={vi.fn()}
    />,
  );
  expect(view.state.selection.main.from).toBe(2);
  expect(view.state.selection.main.to).toBe(4);
});

test("workbench restores editor state from its working buffer record", () => {
  const view = workbenchView();
  render(
    <WorkbenchHarness
      view={{
        ...view,
        analysis: {
          ...view.analysis,
          buffer: {
            ...view.analysis.buffer,
            editorSelection: { from: 5, to: 9, scrollTop: 3.25 },
          },
        },
      }}
    />,
  );

  expect(editorView().state.selection.main.from).toBe(5);
  expect(editorView().state.selection.main.to).toBe(9);
  expect(editorView().scrollDOM.scrollTop).toBe(3.25);
});

test("parse diagnostics focus CodeMirror and select the source range", async () => {
  const user = userEvent.setup();
  render(
    <WorkbenchHarness
      diagnostics={[
        { kind: "sql-syntax", message: "Unexpected token.", position: 7 },
      ]}
    />,
  );
  await user.click(screen.getByRole("tab", { name: "Diagnostics" }));
  await user.click(screen.getByRole("button", { name: "Jump to SQL for SQL parsing failed." }));

  expect(editorView().state.selection.main.from).toBe(7);
  expect(editorView().state.selection.main.to).toBe(8);
  expect(screen.getByRole("textbox", { name: "schema.sql" })).toHaveFocus();
});

test("object diagnostics focus CodeMirror and select the object's SQL", async () => {
  const user = userEvent.setup();
  render(
    <WorkbenchHarness
      diagnostics={[
        {
          kind: "invalid-schema",
          problems: [
            {
              kind: "invalid-address",
              objectId: commerceIds.orders,
              reason: "namespace-mismatch",
            },
          ],
        },
      ]}
    />,
  );
  await user.click(screen.getByRole("tab", { name: "Diagnostics" }));
  await user.click(
    screen.getByRole("button", {
      name: "Jump to SQL for The candidate snapshot is invalid.",
    }),
  );

  expect(editorView().state.selection.main.from).toBe(49);
  expect(editorView().state.selection.main.to).toBe(sql.length);
  expect(screen.getByRole("textbox", { name: "schema.sql" })).toHaveFocus();
});

test("identity-question diagnostics select the candidate object's SQL", async () => {
  const user = userEvent.setup();
  render(
    <WorkbenchHarness
      diagnostics={[{ kind: "identity-question", question: identityQuestion }]}
    />,
  );
  await user.click(screen.getByRole("tab", { name: "Diagnostics" }));
  await user.click(
    screen.getByRole("button", {
      name: "Jump to SQL for Unresolved identity question.",
    }),
  );

  expect(editorView().state.selection.main.from).toBe(0);
  expect(editorView().state.selection.main.to).toBe(48);
  expect(screen.getByRole("textbox", { name: "schema.sql" })).toHaveFocus();
});

test("diagnostics without a source range or object remain static", async () => {
  const user = userEvent.setup();
  render(
    <WorkbenchHarness
      diagnostics={[
        { kind: "unsupported-sql", message: "CREATE VIEW is unsupported." },
      ]}
    />,
  );
  await user.click(screen.getByRole("tab", { name: "Diagnostics" }));
  const panel = screen.getByRole("tabpanel");
  const item = within(panel).getByText("Unsupported SQL.").closest("li");
  if (!item) throw new Error("Expected unsupported diagnostic item");
  expect(within(item).queryByRole("button")).toBeNull();
});

test("selecting an object scrolls inside CodeMirror without document scrolling", () => {
  const windowScroll = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  const documentScroll = vi.fn();
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = documentScroll;
  const { rerender } = render(
    <SqlEditor
      sql={sql}
      readOnly={false}
      diagnostics={[]}
      objectRanges={[{ objectId: commerceIds.orders, from: 49, to: sql.length }]}
      selectedObjectId={null}
      savedSelection={null}
      baseSql={sql}
      snapshot={commerceValidatedSnapshot}
      onChange={vi.fn()}
    />,
  );

  rerender(
    <SqlEditor
      sql={sql}
      readOnly={false}
      diagnostics={[]}
      objectRanges={[{ objectId: commerceIds.orders, from: 49, to: sql.length }]}
      selectedObjectId={commerceIds.orders}
      savedSelection={null}
      baseSql={sql}
      snapshot={commerceValidatedSnapshot}
      onChange={vi.fn()}
    />,
  );

  expect(editorView().state.selection.main.from).toBe(49);
  expect(editorView().state.selection.main.to).toBe(sql.length);
  expect(windowScroll).not.toHaveBeenCalled();
  expect(documentScroll).not.toHaveBeenCalled();
  Element.prototype.scrollIntoView = originalScrollIntoView;
});

test("workbench autosave coalesces pane changes and persists the final layout", () => {
  vi.useFakeTimers();
  const onSaveWorkingBuffer = vi.fn();
  render(<WorkbenchHarness onSaveWorkingBuffer={onSaveWorkingBuffer} />);
  act(() => vi.advanceTimersByTime(150));
  onSaveWorkingBuffer.mockClear();

  const separator = screen.getByRole("separator", { name: "Resize explorer" });
  fireEvent.keyDown(separator, { key: "ArrowRight" });
  fireEvent.keyDown(separator, { key: "ArrowRight" });
  act(() => vi.advanceTimersByTime(149));
  expect(onSaveWorkingBuffer).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(1);
  expect(onSaveWorkingBuffer).toHaveBeenCalledWith(
    expect.objectContaining({
      paneLayout: expect.objectContaining({ explorerWidthPx: 272 }),
    }),
  );
  vi.useRealTimers();
});

test("Escape closes the merge dialog and returns focus to its trigger", async () => {
  const user = userEvent.setup();
  render(
    <WorkbenchHarness view={{ ...workbenchView(), aheadCount: 1 }} />,
  );
  const trigger = screen.getByRole("button", { name: "Open merge request" });
  await user.click(trigger);
  expect(screen.getByRole("dialog", { name: "Open merge request" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Open merge request" })).toBeNull();
  expect(trigger).toHaveFocus();
});
