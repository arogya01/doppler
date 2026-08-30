import { EditorView } from "@codemirror/view";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState, type ComponentProps } from "react";
import { expect, test, vi } from "vitest";
import {
  commerceIds,
  commerceProjectIds,
  commerceValidatedSnapshot,
} from "../../fixtures/commerce-project";
import { postgresSchema } from "../../postgres-schema";
import type {
  ProjectWorkspace,
  WorkspaceCommand,
  WorkspaceResult,
  WorkspaceView,
} from "../../project-workspace/commands";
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
  type IdentityDecision,
  type ObjectId,
} from "../../semantic-engine";
import { App } from "../App";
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
  pending = false,
  onSaveWorkingBuffer = vi.fn(async () => true),
  onCreateRevision = vi.fn(),
}: {
  readonly diagnostics?: readonly WorkingDiagnostic[];
  readonly view?: Workbench;
  readonly pending?: boolean;
  readonly onSaveWorkingBuffer?: ComponentProps<
    typeof WorkbenchView
  >["onSaveWorkingBuffer"];
  readonly onCreateRevision?: ComponentProps<
    typeof WorkbenchView
  >["onCreateRevision"];
}) {
  return (
    <WorkbenchView
      view={view ?? workbenchView(diagnostics)}
      pending={pending}
      creatingRevision={false}
      onSaveWorkingBuffer={onSaveWorkingBuffer}
      onCreateRevision={onCreateRevision}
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

function workbenchViewWithValidChanges(): Workbench {
  const view = workbenchView();
  const addedIndex = commerceValidatedSnapshot.objects[commerceIds.customersNameIndex];
  if (!addedIndex) throw new Error("Expected customers name index fixture");
  return {
    ...view,
    analysis: {
      ...view.analysis,
      state: "valid-working-changes",
      changeCount: 1,
      candidateSnapshot: commerceValidatedSnapshot,
      workingChanges: {
        base: commerceValidatedSnapshot,
        target: commerceValidatedSnapshot,
        changes: [
          {
            kind: "added",
            objectId: commerceIds.customersNameIndex,
            objectKind: "index",
            address: ["public", "customers_name_idx"],
            target: addedIndex,
          },
        ],
      },
      migrationSql:
        'CREATE INDEX "customers_name_idx" ON "public"."customers" ("name");',
      migrationBlocker: null,
      revisionBlockers: [],
    },
  };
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

test("CodeMirror restores saved selection after StrictMode recreates the editor", () => {
  render(
    <StrictMode>
      <SqlEditor
        sql={sql}
        readOnly={false}
        diagnostics={[]}
        objectRanges={[]}
        selectedObjectId={null}
        savedSelection={{ from: 8, to: 13, scrollTop: 17.75 }}
        baseSql={sql}
        snapshot={commerceValidatedSnapshot}
        onChange={vi.fn()}
      />
    </StrictMode>,
  );

  expect(editorView().state.selection.main.from).toBe(8);
  expect(editorView().state.selection.main.to).toBe(13);
  expect(editorView().scrollDOM.scrollTop).toBe(17.75);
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

test("astral text keeps parser diagnostics aligned with CodeMirror offsets", async () => {
  const astralSql = "😀\0CREATE TABLE t (a integer);";
  const parsed = await postgresSchema.importSql({
    sql: astralSql,
    nextId: () => objectId("unused"),
  });
  expect(parsed.ok).toBe(false);
  if (parsed.ok) return;
  const problem = parsed.problems[0];
  if (!problem || problem.kind !== "sql-syntax") {
    throw new Error("Expected SQL syntax diagnostic");
  }
  const view = workbenchView([problem]);
  render(
    <WorkbenchHarness
      view={{
        ...view,
        baseSql: astralSql,
        branchHeadSql: astralSql,
        analysis: {
          ...view.analysis,
          buffer: { ...view.analysis.buffer, sql: astralSql },
          objectRanges: [],
        },
      }}
    />,
  );

  const user = userEvent.setup();
  await user.click(screen.getByRole("tab", { name: "Diagnostics" }));
  await user.click(
    screen.getByRole("button", {
      name: "Jump to SQL for SQL parsing failed.",
    }),
  );

  expect(editorView().state.selection.main.from).toBe(2);
  expect(editorView().state.selection.main.to).toBe(3);
  expect(editorView().state.sliceDoc(2, 3)).toBe("\0");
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
  const onSaveWorkingBuffer = vi.fn(async () => true);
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

test("failed autosave waits for a local change instead of retrying unchanged state", async () => {
  vi.useFakeTimers();
  try {
    const onSaveWorkingBuffer = vi.fn(async () => false);
    const { rerender } = render(
      <WorkbenchHarness onSaveWorkingBuffer={onSaveWorkingBuffer} />,
    );
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });
    onSaveWorkingBuffer.mockClear();

    act(() => {
      editorView().dispatch({ changes: { from: sql.length, insert: " " } });
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });
    expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(1);

    rerender(
      <WorkbenchHarness pending onSaveWorkingBuffer={onSaveWorkingBuffer} />,
    );
    rerender(
      <WorkbenchHarness pending={false} onSaveWorkingBuffer={onSaveWorkingBuffer} />,
    );
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });
    expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(1);

    act(() => {
      editorView().dispatch({ changes: { from: sql.length + 1, insert: " " } });
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });
    expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test("failed autosave retries once when only identity decisions change", async () => {
  vi.useFakeTimers();
  try {
    const initialView = workbenchView();
    const decision = {
      kind: "pair-as-rename",
      establishedObjectId: identityQuestion.establishedObjectId,
      establishedAddress: identityQuestion.establishedAddress,
      candidateAddress: identityQuestion.candidateAddress,
      objectKind: identityQuestion.objectKind,
    } satisfies IdentityDecision;
    const onSaveWorkingBuffer = vi.fn(async () => false);
    const { rerender } = render(
      <WorkbenchHarness
        view={initialView}
        onSaveWorkingBuffer={onSaveWorkingBuffer}
      />,
    );

    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });
    expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(1);

    rerender(
      <WorkbenchHarness
        view={initialView}
        pending
        onSaveWorkingBuffer={onSaveWorkingBuffer}
      />,
    );
    rerender(
      <WorkbenchHarness
        view={initialView}
        pending={false}
        onSaveWorkingBuffer={onSaveWorkingBuffer}
      />,
    );
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });
    expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(1);

    const decisionView: Workbench = {
      ...initialView,
      analysis: {
        ...initialView.analysis,
        buffer: {
          ...initialView.analysis.buffer,
          identityDecisions: [decision],
        },
      },
    };
    rerender(
      <WorkbenchHarness
        view={decisionView}
        onSaveWorkingBuffer={onSaveWorkingBuffer}
      />,
    );
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });

    expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(2);
    expect(onSaveWorkingBuffer).toHaveBeenLastCalledWith(
      expect.objectContaining({ identityDecisions: [decision] }),
    );
  } finally {
    vi.useRealTimers();
  }
});

test("tablet inspector resizes by pointer and persists the bounded width", () => {
  vi.useFakeTimers();
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === "(min-width: 640px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })),
  });
  try {
    const onSaveWorkingBuffer = vi.fn(async () => true);
    const { container } = render(
      <WorkbenchHarness onSaveWorkingBuffer={onSaveWorkingBuffer} />,
    );
    act(() => vi.advanceTimersByTime(150));
    onSaveWorkingBuffer.mockClear();

    const frame = container.querySelector(".workbench-frame");
    if (!(frame instanceof HTMLElement)) {
      throw new Error("Expected workbench frame");
    }
    expect(frame).toHaveAttribute("data-profile", "tablet");
    fireEvent.click(screen.getByRole("tab", { name: "Inspector" }));

    const separator = container.querySelector(
      '[role="separator"][aria-label="Resize inspector"]',
    );
    if (!(separator instanceof HTMLElement)) {
      throw new Error("Expected inspector resize separator");
    }
    expect(separator).not.toHaveAttribute("hidden");
    expect(separator).toHaveAttribute("aria-valuemin", "160");
    expect(separator).toHaveAttribute("aria-valuemax", "480");
    expect(separator).toHaveAttribute("aria-valuenow", "320");

    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    Object.defineProperties(separator, {
      setPointerCapture: { configurable: true, value: setPointerCapture },
      releasePointerCapture: {
        configurable: true,
        value: releasePointerCapture,
      },
    });
    fireEvent.pointerDown(separator, { pointerId: 7, clientX: 700 });
    fireEvent.pointerMove(separator, { pointerId: 7, clientX: 650 });
    fireEvent.pointerUp(separator, { pointerId: 7, clientX: 650 });

    expect(separator).toHaveAttribute("aria-valuenow", "370");
    expect(frame.style.getPropertyValue("--workbench-inspector-width")).toBe(
      "370px",
    );
    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(separator).toHaveAttribute("aria-valuenow", "386");
    expect(frame.style.getPropertyValue("--workbench-inspector-width")).toBe(
      "386px",
    );
    fireEvent.pointerDown(separator, { pointerId: 8, clientX: 650 });
    fireEvent.pointerCancel(separator, { pointerId: 8, clientX: 650 });
    fireEvent.pointerMove(separator, { pointerId: 8, clientX: 600 });
    expect(releasePointerCapture).toHaveBeenCalledWith(8);
    expect(separator).toHaveAttribute("aria-valuenow", "386");
    act(() => vi.advanceTimersByTime(150));
    expect(onSaveWorkingBuffer).toHaveBeenCalledWith(
      expect.objectContaining({
        paneLayout: expect.objectContaining({
          profile: "tablet",
          inspectorWidthPx: 386,
        }),
      }),
    );
  } finally {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: originalMatchMedia,
    });
    vi.useRealTimers();
  }
});

test("tablet inspector width is clamped and persisted when the profile becomes desktop", () => {
  vi.useFakeTimers();
  const originalMatchMedia = window.matchMedia;
  let desktopMatches = false;
  const profileListeners: Array<() => void> = [];
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      get matches() {
        return query === "(min-width: 1180px)"
          ? desktopMatches
          : query === "(min-width: 640px)";
      },
      media: query,
      onchange: null,
      addEventListener: vi.fn((_type: string, listener: () => void) => {
        if (
          query === "(min-width: 1180px)" ||
          query === "(min-width: 640px)"
        ) {
          profileListeners.push(listener);
        }
      }),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })),
  });
  try {
    const tabletView = workbenchView();
    const view: Workbench = {
      ...tabletView,
      analysis: {
        ...tabletView.analysis,
        buffer: {
          ...tabletView.analysis.buffer,
          paneLayout: {
            profile: "tablet",
            explorerWidthPx: 240,
            inspectorWidthPx: 160,
            explorerCollapsed: false,
            inspectorCollapsed: false,
            mobileTab: "editor",
          },
        },
      },
    };
    const onSaveWorkingBuffer = vi.fn(async () => true);
    const { container } = render(
      <WorkbenchHarness
        view={view}
        onSaveWorkingBuffer={onSaveWorkingBuffer}
      />,
    );
    const frame = container.querySelector(".workbench-frame");
    if (!(frame instanceof HTMLElement)) {
      throw new Error("Expected workbench frame");
    }
    const inspectorSeparator = container.querySelector(
      '[role="separator"][aria-label="Resize inspector"]',
    );
    if (!(inspectorSeparator instanceof HTMLElement)) {
      throw new Error("Expected inspector resize separator");
    }
    expect(frame).toHaveAttribute("data-profile", "tablet");
    expect(inspectorSeparator).toHaveAttribute("aria-valuenow", "160");

    desktopMatches = true;
    act(() => {
      profileListeners.forEach((listener) => listener());
    });

    expect(frame).toHaveAttribute("data-profile", "desktop");
    expect(inspectorSeparator).toHaveAttribute("aria-valuemin", "240");
    expect(inspectorSeparator).toHaveAttribute("aria-valuenow", "240");
    expect(frame.style.gridTemplateColumns).toContain("240px");
    act(() => vi.advanceTimersByTime(150));
    expect(onSaveWorkingBuffer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        paneLayout: expect.objectContaining({
          profile: "desktop",
          inspectorWidthPx: 240,
        }),
      }),
    );
  } finally {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: originalMatchMedia,
    });
    vi.useRealTimers();
  }
});

test("workbench autosaves scroll-only editor state with fractional precision", () => {
  vi.useFakeTimers();
  try {
    const onSaveWorkingBuffer = vi.fn(async () => true);
    render(<WorkbenchHarness onSaveWorkingBuffer={onSaveWorkingBuffer} />);
    act(() => vi.advanceTimersByTime(150));
    onSaveWorkingBuffer.mockClear();

    const view = editorView();
    view.scrollDOM.scrollTop = 23.625;
    fireEvent.scroll(view.scrollDOM);
    act(() => vi.advanceTimersByTime(149));
    expect(onSaveWorkingBuffer).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));

    expect(onSaveWorkingBuffer).toHaveBeenCalledTimes(1);
    expect(onSaveWorkingBuffer).toHaveBeenCalledWith(
      expect.objectContaining({
        editorSelection: expect.objectContaining({ scrollTop: 23.625 }),
      }),
    );
  } finally {
    vi.useRealTimers();
  }
});

test("equal-SQL branch switches reset branch-local editor, revision, message, and layout state", async () => {
  const first = workbenchView();
  const firstBranchId = branchId("branch_equal_first");
  const secondBranchId = branchId("branch_equal_second");
  const firstView: Workbench = {
    ...first,
    branchId: firstBranchId,
    branchName: "first",
    analysis: {
      ...first.analysis,
      buffer: {
        ...first.analysis.buffer,
        branchId: firstBranchId,
        editorSelection: { from: 4, to: 8, scrollTop: 2.5 },
        paneLayout: {
          profile: "desktop",
          explorerWidthPx: 176,
          inspectorWidthPx: 264,
          explorerCollapsed: false,
          inspectorCollapsed: false,
          mobileTab: "editor",
        },
      },
    },
  };
  const secondView: Workbench = {
    ...first,
    branchId: secondBranchId,
    branchName: "second",
    analysis: {
      ...first.analysis,
      buffer: {
        ...first.analysis.buffer,
        branchId: secondBranchId,
        editorSelection: { from: 15, to: 19, scrollTop: 9.75 },
        paneLayout: {
          profile: "desktop",
          explorerWidthPx: 384,
          inspectorWidthPx: 304,
          explorerCollapsed: false,
          inspectorCollapsed: false,
          mobileTab: "inspector",
        },
      },
    },
  };
  const { container, rerender } = render(<WorkbenchHarness view={firstView} />);
  fireEvent.change(screen.getByLabelText("Revision message"), {
    target: { value: "first branch draft" },
  });
  await userEvent.click(
    screen.getByRole("button", { name: "Import schema" }),
  );
  expect(screen.getByText("Viewing revision Import schema")).toBeVisible();

  rerender(<WorkbenchHarness view={secondView} />);

  expect(screen.queryByText("Viewing revision Import schema")).toBeNull();
  expect(screen.getByLabelText("Revision message")).toHaveValue("");
  expect(editorView().state.selection.main.from).toBe(15);
  expect(editorView().state.selection.main.to).toBe(19);
  expect(editorView().scrollDOM.scrollTop).toBe(9.75);
  expect(container.querySelector(".workbench-frame")).toHaveStyle({
    gridTemplateColumns: "384px 4px minmax(0, 1fr) 4px 304px",
  });
});

test("failed working-buffer save stops revision creation", async () => {
  const commands: WorkspaceCommand[] = [];
  const view = workbenchViewWithValidChanges();
  const workspace = {
    async execute(command: WorkspaceCommand): Promise<WorkspaceResult> {
      commands.push(command);
      if (command.kind === "save-working-buffer") {
        return {
          ok: false,
          problems: [
            {
              kind: "persistence-problem",
              operation: "save-working-buffer",
              reason: "forced-save-failure",
            },
          ],
        };
      }
      return { ok: true, view };
    },
  } satisfies ProjectWorkspace;
  render(<App workspace={workspace} />);
  fireEvent.click(screen.getByRole("button", { name: "Load demo project" }));
  await screen.findByRole("button", { name: "Create revision" });
  act(() => {
    editorView().dispatch({ changes: { from: sql.length, insert: " " } });
  });
  fireEvent.change(screen.getByLabelText("Revision message"), {
    target: { value: "Should not be created" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create revision" }));

  await waitFor(() =>
    expect(
      commands.some((command) => command.kind === "save-working-buffer"),
    ).toBe(true),
  );
  await screen.findByText("The action needs attention.");
  expect(commands.some((command) => command.kind === "create-revision")).toBe(
    false,
  );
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
