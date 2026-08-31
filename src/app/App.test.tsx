import { startCompletion } from "@codemirror/autocomplete";
import { undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { proofScenarios, type MergeProofScenario } from "../fixtures/proof-scenarios";
import {
  commerceIds,
  commerceProjectDocument,
  commerceProjectIds,
  commerceValidatedSnapshot,
} from "../fixtures/commerce-project";
import { commerceConsumerInventory } from "../fixtures/commerce-consumers";
import {
  consumerId,
  type ConsumerEvidence,
} from "../consumer-impact/model";
import { objectKindRegistry } from "../object-kinds/registry";
import { InMemoryProjectRepository } from "../persistence/in-memory";
import type {
  ProjectWorkspace,
  WorkspaceCommand,
  WorkspaceResult,
  WorkspaceView,
} from "../project-workspace/commands";
import {
  branchId,
  conflictId,
  createSemanticEngine,
  objectId,
  projectId,
  proposalId,
  revisionId,
  type MergeProposalContent,
} from "../semantic-engine";
import { createProjectWorkspace } from "../project-workspace/workspace";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorBoundary";
import { safeDiagnosticFromError } from "./diagnostic";
import { createBrowserRuntime } from "./runtime";
import "./styles.css";

const engine = createSemanticEngine(objectKindRegistry);
function conflictFixture(): MergeProofScenario {
  const scenario = proofScenarios.find(
    (candidate): candidate is MergeProofScenario =>
      candidate.kind === "merge" &&
      candidate.name === "drop opposed by a new dependency stays explicit",
  );
  if (!scenario) throw new Error("Conflict proof scenario is unavailable");
  return scenario;
}
const conflictScenario = conflictFixture();

function analyze(resolved: boolean): MergeProposalContent {
  const result = engine.analyzeMerge({
    ...conflictScenario.input,
    resolutions: resolved ? (conflictScenario.resolutions ?? []) : [],
  });
  if (!result.ok) throw new Error("Invalid merge fixture");
  return result.value;
}
const unresolvedConflictProposal = analyze(false);

const projectView: Extract<WorkspaceView, { kind: "project-home" }> = {
  kind: "project-home",
  projectId: projectId("project_ui"),
  name: "Checkout schema",
  defaultTargetBranchId: branchId("branch_main"),
  defaultTargetBranchName: "main",
  saveState: "saved",
  continueWorking: {
    kind: "recent-branch",
    branchId: conflictScenario.pins.right.branchId,
    branchName: "reporting",
  },
  branches: [
    {
      id: conflictScenario.pins.left.branchId,
      name: "checkout",
      headRevisionId: conflictScenario.pins.left.revisionId,
      headMessage: "Remove orders.status",
      aheadCount: 1,
      behindCount: 0,
      workingChangeCount: 0,
      nextAction: "open-workbench",
    },
    {
      id: branchId("branch_main"),
      name: "main",
      headRevisionId: conflictScenario.pins.baseRevisionId,
      headMessage: "Import PostgreSQL schema",
      aheadCount: 0,
      behindCount: 0,
      workingChangeCount: 0,
      nextAction: "open-workbench",
    },
    {
      id: conflictScenario.pins.right.branchId,
      name: "reporting",
      headRevisionId: conflictScenario.pins.right.revisionId,
      headMessage: "Add orders_status_idx",
      aheadCount: 1,
      behindCount: 0,
      workingChangeCount: 0,
      nextAction: "open-workbench",
    },
  ],
  mergeRequests: [
    {
      id: proposalId("proposal_ui_review"),
      title: "reporting -> checkout",
      sourceBranchName: "reporting",
      targetBranchName: "checkout",
      status: "conflicts",
      conflictCount: 1,
      ageKind: "known",
      createdAt: "2026-08-25T00:03:00.000Z",
      ageLabel: "0 minutes ago",
      sourceRevisionId: conflictScenario.pins.right.revisionId,
      targetRevisionId: conflictScenario.pins.left.revisionId,
    },
  ],
  recentRevisions: [
    {
      id: conflictScenario.pins.right.revisionId,
      message: "Add orders_status_idx",
      branchName: "reporting",
      authorLabel: "Local user",
      createdAt: "2026-08-25T00:02:00.000Z",
      relativeTimeLabel: "1 minute ago",
      parentCount: 1,
      abbreviatedId: conflictScenario.pins.right.revisionId.slice(-12),
    },
  ],
};

function targetToResultDiff(proposal: MergeProposalContent) {
  const compared = engine.compareSnapshots({
    base: proposal.left,
    target: proposal.proposedSnapshot,
  });
  if (!compared.ok) throw new Error("target-to-result diff unavailable");
  return compared.value;
}

function reviewView(
  resolved: boolean,
  consumerEvidence: ConsumerEvidence = { kind: "unavailable" },
): Extract<WorkspaceView, { kind: "merge-request" }> {
  const proposal = analyze(resolved);
  return {
    kind: "merge-request",
    projectId: projectView.projectId,
    proposalId: proposalId("proposal_ui_review"),
    title: "reporting -> checkout",
    baseRevisionId: conflictScenario.pins.baseRevisionId,
    sourceRevisionId: conflictScenario.pins.right.revisionId,
    targetRevisionId: conflictScenario.pins.left.revisionId,
    sourceBranchId: conflictScenario.pins.right.branchId,
    sourceBranchName: "reporting",
    targetBranchId: conflictScenario.pins.left.branchId,
    targetBranchName: "checkout",
    sourceHeadMessage: "Add orders_status_idx",
    targetHeadMessage: "Remove orders.status",
    proposal,
    conflicts: proposal.conflicts,
    status: proposal.conflicts.length === 0 ? "ready" : "conflicts",
    ready: proposal.conflicts.length === 0 && proposal.validation.every(({ ok }) => ok),
    migrationBlocker: null,
    migrationSql: resolved
      ? 'ALTER TABLE "public"."orders" ADD COLUMN "status" text;'
      : null,
    targetToResultDiff: targetToResultDiff(proposal),
    finalizedRevisionId: null,
    consumerEvidence,
  };
}

function branchComparisonView(
  firstBranchName = "checkout",
  secondBranchName = "reporting",
): Extract<WorkspaceView, { kind: "branch-comparison" }> {
  const proposal = analyze(false);
  return {
    kind: "branch-comparison",
    projectId: projectView.projectId,
    baseRevisionId: conflictScenario.pins.baseRevisionId,
    first: {
      branchId: conflictScenario.pins.left.branchId,
      branchName: firstBranchName,
      revisionId: conflictScenario.pins.left.revisionId,
      revisionMessage: "Remove orders.status",
    },
    second: {
      branchId: conflictScenario.pins.right.branchId,
      branchName: secondBranchName,
      revisionId: conflictScenario.pins.right.revisionId,
      revisionMessage: "Add orders_status_idx",
    },
    comparisonBasis: "unique-shared-ancestor",
    ancestorToFirstDiff: proposal.leftDiff,
    ancestorToSecondDiff: proposal.rightDiff,
    branches: projectView.branches.map(({ id, name }) => ({ id, name })),
  };
}

type WorkbenchView = Extract<WorkspaceView, { kind: "workbench" }>;
type WorkingBufferAnalysis = WorkbenchView["analysis"];
type AnalysisSharedFields = Pick<
  WorkingBufferAnalysis,
  | "buffer"
  | "outOfDate"
  | "diagnostics"
  | "identityQuestions"
  | "changeCount"
  | "objectRanges"
  | "revisionBlockers"
>;

function analysisSharedFields(
  overrides: Partial<AnalysisSharedFields> = {},
): AnalysisSharedFields {
  const source = projectView.branches.find((branch) => branch.name === "checkout")!;
  return {
    buffer: {
      projectId: projectView.projectId,
      branchId: source.id,
      baseRevisionId: source.headRevisionId,
      sql: 'CREATE TABLE "public"."orders" ();',
      identityDecisions: [],
      editorSelection: null,
      paneLayout: null,
      updatedAt: "2026-08-29T00:00:00.000Z",
    },
    outOfDate: false,
    diagnostics: [],
    identityQuestions: [],
    changeCount: 0,
    objectRanges: [],
    revisionBlockers: [],
    ...overrides,
  };
}

function unchangedSnapshotDiff() {
  return {
    base: commerceValidatedSnapshot,
    target: commerceValidatedSnapshot,
    changes: [],
  };
}

function cleanAnalysis(): Extract<
  WorkingBufferAnalysis,
  { readonly state: "clean" }
> {
  return {
    ...analysisSharedFields({
      revisionBlockers: [{ kind: "no-working-changes" }],
    }),
    state: "clean",
    candidateSnapshot: commerceValidatedSnapshot,
    workingChanges: unchangedSnapshotDiff(),
    migrationSql: null,
    migrationBlocker: "No working changes.",
  };
}

function invalidSqlAnalysis(): Extract<
  WorkingBufferAnalysis,
  { readonly state: "invalid-sql" }
> {
  return {
    ...analysisSharedFields({
      diagnostics: [
        { kind: "sql-syntax", message: "SQL parsing failed.", position: 12 },
      ],
      revisionBlockers: [{ kind: "sql-parse-failed" }],
    }),
    state: "invalid-sql",
    candidateSnapshot: null,
    workingChanges: null,
    migrationSql: null,
    migrationBlocker: "SQL parsing failed.",
  };
}

function unsupportedSqlAnalysis(): Extract<
  WorkingBufferAnalysis,
  { readonly state: "unsupported-sql" }
> {
  return {
    ...analysisSharedFields({
      diagnostics: [
        {
          kind: "unsupported-sql",
          message: "CREATE VIEW is not supported.",
        },
      ],
      revisionBlockers: [{ kind: "unsupported-sql" }],
    }),
    state: "unsupported-sql",
    candidateSnapshot: null,
    workingChanges: null,
    migrationSql: null,
    migrationBlocker: "Unsupported SQL.",
  };
}

function invalidSchemaAnalysis(): Extract<
  WorkingBufferAnalysis,
  { readonly state: "invalid-schema" }
> {
  return {
    ...analysisSharedFields({
      diagnostics: [{ kind: "invalid-schema", problems: [] }],
      revisionBlockers: [{ kind: "invalid-candidate-snapshot" }],
    }),
    state: "invalid-schema",
    candidateSnapshot: null,
    workingChanges: null,
    migrationSql: null,
    migrationBlocker: "The candidate snapshot is invalid.",
  };
}

function unresolvedIdentityAnalysis(
  question: Extract<
    WorkingBufferAnalysis,
    { readonly state: "unresolved-identity-question" }
  >["identityQuestions"][number],
): Extract<
  WorkingBufferAnalysis,
  { readonly state: "unresolved-identity-question" }
> {
  return {
    ...analysisSharedFields({
      diagnostics: [{ kind: "identity-question", question }],
      identityQuestions: [question],
      revisionBlockers: [{ kind: "unresolved-identity-question" }],
    }),
    state: "unresolved-identity-question",
    candidateSnapshot: commerceValidatedSnapshot,
    workingChanges: unchangedSnapshotDiff(),
    migrationSql: null,
    migrationBlocker: "Unresolved identity question.",
  };
}

function outOfDateAnalysis(): Extract<
  WorkingBufferAnalysis,
  { readonly state: "out-of-date" }
> {
  return {
    ...analysisSharedFields({
      outOfDate: true,
      diagnostics: [
        {
          kind: "out-of-date",
          baseRevisionId: commerceProjectIds.baseRevision,
          branchHeadRevisionId: commerceProjectIds.leftRevision,
        },
      ],
      revisionBlockers: [{ kind: "out-of-date" }],
    }),
    state: "out-of-date",
    candidateSnapshot: commerceValidatedSnapshot,
    workingChanges: unchangedSnapshotDiff(),
    migrationSql: null,
    migrationBlocker: "Working buffer is out of date.",
  };
}

function workbenchView(
  analysis: WorkingBufferAnalysis = cleanAnalysis(),
  view: Partial<Omit<WorkbenchView, "analysis" | "kind">> = {},
): WorkbenchView {
  const main = projectView.branches.find((branch) => branch.name === "main")!;
  const source = projectView.branches.find((branch) => branch.name === "checkout")!;
  return {
    kind: "workbench",
    projectId: projectView.projectId,
    projectName: projectView.name,
    branchId: source.id,
    branchName: source.name,
    defaultTargetBranchId: main.id,
    defaultTargetBranchName: main.name,
    aheadCount: 1,
    behindCount: 0,
    analysis,
    branches: projectView.branches.map(({ id, name }) => ({ id, name })),
    validationLabel: "Schema valid",
    headSnapshot: commerceValidatedSnapshot,
    baseSql: 'CREATE TABLE "public"."orders" ();',
    branchHeadSql: 'CREATE TABLE "public"."orders" ();',
    headToBufferDiff: null,
    recentRevisions: [],
    ...view,
  };
}

const customersIndex = commerceValidatedSnapshot.objects[commerceIds.customersNameIndex]!;
const validWorkingChangesAnalysis: Extract<
  WorkingBufferAnalysis,
  { readonly state: "valid-working-changes" }
> = {
  ...analysisSharedFields({ changeCount: 1 }),
  state: "valid-working-changes",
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
        target: customersIndex,
      },
    ],
  },
  migrationSql:
    'CREATE INDEX "customers_name_idx" ON "public"."customers" ("name");',
  migrationBlocker: null,
};
const workbenchViewWithValidChanges = workbenchView(
  validWorkingChangesAnalysis,
);
const workbenchViewClean = workbenchView();

function reviewerWorkspace() {
  const commands: WorkspaceCommand[] = [];
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    commands.push(command);
    switch (command.kind) {
      case "reset-demo":
        return { ok: true, view: projectView };
      case "open-proposal":
        return { ok: true, view: reviewView(false) };
      case "compare-branches":
        return { ok: true, view: branchComparisonView() };
      case "resolve-conflict":
        return { ok: true, view: reviewView(true) };
      case "finalize-merge":
        return {
          ok: true,
          view: {
            ...reviewView(true),
            status: "merged",
            ready: false,
            finalizedRevisionId: revisionId("revision_ui_merged"),
          },
        };
      default:
        return { ok: true, view: projectView };
    }
  });
  return { workspace: { execute } satisfies ProjectWorkspace, commands };
}

test("shell uses the locked workbench tokens, spacing scale, and sentence-case titles", async () => {
  const user = userEvent.setup();
  let resolveReview!: (result: WorkspaceResult) => void;
  const delayedReview = new Promise<WorkspaceResult>((resolve) => {
    resolveReview = resolve;
  });
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "open-proposal") return delayedReview;
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));

  const styles = getComputedStyle(document.documentElement);
  expect(styles.getPropertyValue("--surface-page").trim()).toBe("#F7F7F5");
  expect(styles.getPropertyValue("--text-primary").trim()).toBe("#111318");
  expect(styles.getPropertyValue("--text-secondary").trim()).toBe("#667085");
  expect(styles.getPropertyValue("--border-default").trim()).toBe("#D9DDE4");
  expect(styles.getPropertyValue("--accent").trim()).toBe("#2563EB");
  expect(styles.getPropertyValue("--success").trim()).toBe("#067647");
  expect(styles.getPropertyValue("--warning").trim()).toBe("#B54708");
  expect(styles.getPropertyValue("--danger").trim()).toBe("#B42318");
  expect(styles.getPropertyValue("--space-1").trim()).toBe("4px");
  expect(styles.getPropertyValue("--space-2").trim()).toBe("8px");
  expect(styles.getPropertyValue("--space-3").trim()).toBe("12px");
  expect(styles.getPropertyValue("--space-4").trim()).toBe("16px");
  expect(styles.getPropertyValue("--space-5").trim()).toBe("24px");
  expect(styles.getPropertyValue("--space-6").trim()).toBe("32px");
  expect(styles.getPropertyValue("--row-dense").trim()).toBe("32px");
  expect(styles.getPropertyValue("--row-dense-max").trim()).toBe("36px");
  expect(styles.getPropertyValue("--radius-pill").trim()).toBe("999px");

  const header = screen.getByRole("banner");
  expect(within(header).getByText("Checkout schema")).toBeVisible();
  expect(within(header).getByText("main")).toBeVisible();
  expect(within(header).getByText("Saved locally")).toBeVisible();
  expect(within(header).getByRole("button", { name: "Import" })).toBeVisible();
  expect(within(header).getByRole("button", { name: "New branch" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: /review schema changes with proof/i })).toBeNull();
  expect(document.body.textContent ?? "").not.toMatch(/\p{Extended_Pictographic}/u);

  const pill = document.querySelector(".status-pill");
  expect(pill).not.toBeNull();
  expect(getComputedStyle(pill!).borderRadius).toBe("999px");
  expect(getComputedStyle(document.querySelector(".dense-row")!).minHeight).toMatch(/32px|36px/);

  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  expect(within(screen.getByRole("banner")).getByText("Saving")).toBeVisible();
  await act(async () => {
    resolveReview({ ok: true, view: reviewView(false) });
    await delayedReview;
  });
});

test("workbench shell frames explorer, editor, and inspector across layout profiles", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo" || command.kind === "open-workbench") {
      return { ok: true, view: workbenchView() };
    }
    return { ok: true, view: workbenchView() };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));

  expect(screen.getByRole("navigation", { name: "Schema explorer" })).toBeVisible();
  expect(screen.getByRole("region", { name: "schema.sql" })).toBeVisible();
  expect(screen.getByRole("complementary", { name: "Inspector" })).toBeVisible();
  expect(screen.getByRole("contentinfo", { name: "Revision bar" })).toBeVisible();
  const tabs = screen.getByRole("tablist", { name: "Workbench panes" });
  expect(within(tabs).getByRole("tab", { name: "Explorer" })).toBeVisible();
  expect(within(tabs).getByRole("tab", { name: "Editor" })).toBeVisible();
  expect(within(tabs).getByRole("tab", { name: "Inspector" })).toBeVisible();
  expect(document.querySelector(".workbench-frame")).not.toBeNull();
});

test("opens a directional merge request with branch-named conflict copy", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));

  expect(screen.getByRole("heading", { name: "reporting -> checkout" })).toBeVisible();
  expect(screen.getByText("Conflicts")).toBeVisible();
  expect(screen.getByText(/Add orders_status_idx/)).toBeVisible();
  expect(screen.getByText(/Remove orders.status/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Refresh proposal" })).toBeNull();
  const pins = screen.getByText("Revision pins").closest("details");
  expect(pins).not.toBeNull();
  await user.click(screen.getByText("Revision pins"));
  expect(within(pins as HTMLElement).getByText(conflictScenario.pins.right.revisionId)).toBeVisible();
  expect(within(pins as HTMLElement).getByText(conflictScenario.pins.left.revisionId)).toBeVisible();
  expect(within(pins as HTMLElement).getByText(conflictScenario.pins.baseRevisionId)).toBeVisible();

  const tabs = screen.getByRole("tablist", { name: "Merge request" });
  expect(within(tabs).getByRole("tab", { name: "Overview" })).toBeVisible();
  expect(within(tabs).getByRole("tab", { name: "Schema diff" })).toBeVisible();
  expect(within(tabs).getByRole("tab", { name: "Schema Studio" })).toBeVisible();
  expect(within(tabs).getByRole("tab", { name: "Migration SQL" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Migration SQL" })).toBeDisabled();

  const overview = screen.getByRole("tabpanel", { name: "Overview" });
  const headings = within(overview).getAllByRole("heading").map((heading) => heading.textContent ?? "");
  const order = [
    "Outcome",
    "Unresolved decisions",
    "Auto-merged changes",
    "Schema validation",
    "Merge Proof",
    "Declared consumers",
    "Merge schema",
  ].map((label) => headings.findIndex((text) => text.includes(label)));
  expect(order.every((index) => index >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((left, right) => left - right));

  expect(screen.queryByText(/^Left$/)).toBeNull();
  expect(screen.queryByText(/^Right$/)).toBeNull();
  expect(screen.getByRole("button", { name: "Use checkout branch" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Use reporting branch" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Keep shared ancestor" })).toBeVisible();
  expect(screen.getByText(/what reporting changed/i)).toBeVisible();
  expect(screen.getByText(/what checkout changed/i)).toBeVisible();
  expect(screen.getByText(/cannot apply automatically/i)).toBeVisible();
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeDisabled();
  expect(screen.queryByRole("heading", { name: "Compare branches" })).toBeNull();
});

test("schema diff compares the target as before with synchronized SQL panes", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("tab", { name: "Schema diff" }));

  expect(screen.getByRole("region", { name: "Schema diff" })).toBeVisible();
  expect(screen.getByText("Before · checkout")).toBeVisible();
  expect(screen.getByText("After · proposed result")).toBeVisible();
  const cards = screen.getAllByRole("button", { name: /added|removed|renamed|changed/i });
  expect(cards.length).toBeGreaterThan(0);
  const addedStatus = screen.getByRole("button", { name: "Added public.orders.status" });
  expect(addedStatus).toBeVisible();
  addedStatus.focus();
  await user.keyboard("{Enter}");
  const beforeSql = screen.getByLabelText("Target SQL");
  const afterSql = screen.getByLabelText("Proposed result SQL");
  expect(beforeSql).toHaveAttribute("aria-readonly", "true");
  expect(afterSql).toHaveAttribute("aria-readonly", "true");
  expect((afterSql as HTMLTextAreaElement).value).toContain("status");
  expect(afterSql).toHaveAttribute("data-synced-range");
  expect(beforeSql).toHaveAttribute("data-selected-object");
  expect(afterSql).toHaveAttribute("data-selected-object");
  expect(beforeSql.getAttribute("data-selected-object")).toBe(
    afterSql.getAttribute("data-selected-object"),
  );

  await user.click(screen.getByRole("tab", { name: "Overview" }));
  await user.click(screen.getByRole("button", { name: "Use reporting branch" }));
  await user.click(screen.getByRole("tab", { name: "Schema diff" }));
  expect(screen.getByRole("button", { name: "Added public.orders.orders_status_idx" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Added public.orders.orders_status_idx" }));
  expect(
    (screen.getByLabelText("Proposed result SQL") as HTMLTextAreaElement).value,
  ).toContain("orders_status_idx");
});

test("hides refresh while pins match and shows it when the request is out of date", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "refresh-proposal") {
      return { ok: true, view: reviewView(false) };
    }
    return {
      ok: true,
      view: { ...reviewView(false), status: "out-of-date", ready: false },
    };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  expect(screen.getByRole("button", { name: "Refresh proposal" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Refresh proposal" }));
  expect(execute.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "refresh-proposal" });
});

test("keeps migration SQL unavailable until the proposed schema is valid", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  const migrationTab = screen.getByRole("tab", { name: "Migration SQL" });
  expect(migrationTab).toBeDisabled();
  await user.click(migrationTab);
  expect(migrationTab).toHaveAttribute("aria-selected", "false");
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  screen.getByRole("tab", { name: "Schema Studio" }).focus();
  await user.tab();
  expect(migrationTab).not.toHaveFocus();
  expect(screen.getByText("Migration SQL unavailable")).toBeVisible();
});

test("falls back to Overview when selected migration SQL becomes unavailable", async () => {
  const available: Extract<WorkspaceView, { kind: "merge-request" }> = {
    ...reviewView(true),
    status: "out-of-date",
    ready: false,
    migrationSql: 'ALTER TABLE "public"."orders" ADD COLUMN "status" text;',
  };
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "open-proposal") return { ok: true, view: available };
    if (command.kind === "refresh-proposal") {
      return { ok: true, view: reviewView(false) };
    }
    return { ok: true, view: projectView };
  });
  const user = userEvent.setup();
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("tab", { name: "Migration SQL" }));
  expect(screen.getByRole("tab", { name: "Migration SQL" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await user.click(screen.getByRole("button", { name: "Refresh proposal" }));
  expect(screen.getByRole("tab", { name: "Migration SQL" })).toBeDisabled();
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.queryByRole("textbox", { name: "Migration SQL" })).toBeNull();
});

test("reveals proof evidence and enables finalization only after resolution", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = reviewerWorkspace();
  render(<App workspace={workspace} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));

  expect(screen.getByText("1 decision needs you")).toBeVisible();
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Why is this blocked?" }));
  expect(screen.getByText(/depends on/i)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeEnabled();

  expect(commands.map(({ kind }) => kind)).toEqual([
    "reset-demo",
    "open-proposal",
    "resolve-conflict",
  ]);
});

test("keeps the fixed finalization gate blocked while a decision is unresolved", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));

  const gate = screen.getByRole("contentinfo", { name: "Merge schema" });
  expect(within(gate).getByText("Merge blocked")).toBeVisible();
  expect(within(gate).getByRole("button", { name: "Merge schema" })).toBeDisabled();
});

test("shows only declarations matching the selected proof and states the evidence boundary", async () => {
  const unresolvedProof = unresolvedConflictProposal.proofs.find(
    ({ status }) => status === "unresolved",
  );
  if (!unresolvedProof?.objectIds[0]) throw new Error("Unresolved proof object is unavailable");
  const evidence = {
    kind: "declared",
    coverage: "incomplete",
    consumers: [
      {
        id: consumerId("consumer_matching"),
        projectId: projectView.projectId,
        displayName: "Matching application",
        targetObjectIds: [unresolvedProof.objectIds[0]],
        source: { kind: "service-manifest", label: "matching/schema.yml" },
        lastVerifiedAt: "2026-08-26T00:00:00.000Z",
      },
      {
        id: consumerId("consumer_unrelated"),
        projectId: projectView.projectId,
        displayName: "Unrelated application",
        targetObjectIds: [objectId("object_unrelated")],
        source: { kind: "owner-declaration", label: "Unrelated team" },
        lastVerifiedAt: "2026-08-20T00:00:00.000Z",
      },
    ],
  } satisfies ConsumerEvidence;
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare-branches") return { ok: true, view: branchComparisonView() };
    return { ok: true, view: reviewView(false, evidence) };
  });
  const user = userEvent.setup();
  render(<App workspace={{ execute }} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));

  const region = screen.getByRole("complementary", { name: "Application evidence" });
  expect(within(region).getByText("Application evidence, not Merge Proof")).toBeVisible();
  expect(within(region).getByText(/Coverage is incomplete/)).toBeVisible();
  expect(within(region).getByText("Matching application")).toBeVisible();
  expect(within(region).queryByText("Unrelated application")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeDisabled();
});

test("explains empty and unavailable application evidence without implying safety", async () => {
  const emptyEvidence = {
    kind: "declared",
    coverage: "incomplete",
    consumers: [],
  } satisfies ConsumerEvidence;
  const { unmount } = render(
    <App workspace={{ execute: async () => ({ ok: true, view: reviewView(false, emptyEvidence) }) }} />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  expect(screen.getByText(/absence of a declaration does not prove absence of a consumer/i)).toBeVisible();

  unmount();
  render(
    <App workspace={{ execute: async () => ({ ok: true, view: reviewView(false) }) }} />,
  );
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  expect(screen.getByText(/no inventory source is connected/i)).toBeVisible();
});

test("keeps declared consumers incomplete and never a merge gate", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));

  expect(screen.getByRole("heading", { name: "Declared consumers that need review" })).toBeVisible();
  expect(screen.getByText(/can be stale or incomplete/i)).toBeVisible();
  expect(screen.queryByRole("heading", { name: /^Declared consumers$/ })).toBeNull();
  expect(screen.queryByText(/will break/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Deploy" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Finalize merge" })).toBeNull();
  expect(screen.getByText("Schema valid")).toBeVisible();
  expect(screen.getByText("Declared consumer review")).toBeVisible();
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeDisabled();
});

test("opens finalization in a native dialog", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  const { container } = render(<App workspace={workspace} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));
  expect(screen.getByText("Merge ready")).toBeVisible();
  expect(screen.getByText("Migration SQL generated")).toBeVisible();
  const mergeButton = screen.getByRole("button", { name: "Merge schema" });
  expect(mergeButton).toBeEnabled();
  await user.click(mergeButton);

  const dialog = container.querySelector("dialog");
  expect(dialog).toBeInstanceOf(HTMLDialogElement);
  expect(dialog).toHaveAttribute("open");
  expect(screen.getByRole("dialog", { name: "Merge schema" })).toBeVisible();
  expect(screen.getByText(/create one two-parent revision/i)).toBeVisible();
  expect(screen.getByText(/advance checkout/i)).toBeVisible();
  expect(screen.getByText(/leave reporting unchanged/i)).toBeVisible();
  expect(screen.getByText(/preserve this merge request and proof as review history/i)).toBeVisible();
  expect(screen.getByLabelText("Revision message")).toHaveValue("Merge reporting into checkout");
  expect(screen.queryByLabelText("Result branch name")).toBeNull();
  expect(within(dialog as HTMLElement).getByRole("button", { name: "Merge schema" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(mergeButton).toHaveFocus();
});

test("keeps unsupported SQL editable and reports its exact parser path", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "import-sql") {
      return {
        ok: false,
        problems: [
          {
            kind: "sql-import-failed",
            problems: [
              {
                kind: "unsupported-construct",
                path: "stmts[0].stmt.ViewStmt",
                construct: "CREATE VIEW",
              },
            ],
          },
        ],
      };
    }
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);

  await user.type(screen.getByLabelText("PostgreSQL schema SQL"), "CREATE VIEW active_orders AS SELECT 1;");
  await user.click(screen.getByRole("button", { name: "Import PostgreSQL schema" }));

  expect(screen.getByText(/CREATE VIEW is not supported/)).toBeVisible();
  expect(screen.getByText(/stmts\[0\]\.stmt\.ViewStmt/)).toBeVisible();
  expect(screen.getByLabelText("PostgreSQL schema SQL")).toHaveValue("CREATE VIEW active_orders AS SELECT 1;");
});

test("shows an automatic-only proposal as immediately ready", async () => {
  const automaticScenario = proofScenarios.find(
    (scenario) => scenario.kind === "merge" && scenario.name === "rename plus new index merges automatically",
  );
  if (!automaticScenario || automaticScenario.kind !== "merge") throw new Error("Automatic scenario missing");
  const analyzed = engine.analyzeMerge(automaticScenario.input);
  if (!analyzed.ok) throw new Error("Automatic scenario invalid");
  const automaticReview: Extract<WorkspaceView, { kind: "merge-request" }> = {
    kind: "merge-request",
    projectId: projectView.projectId,
    proposalId: proposalId("proposal_automatic"),
    title: `${automaticScenario.pins.right.branchName} -> ${automaticScenario.pins.left.branchName}`,
    baseRevisionId: automaticScenario.pins.baseRevisionId,
    sourceRevisionId: automaticScenario.pins.right.revisionId,
    targetRevisionId: automaticScenario.pins.left.revisionId,
    sourceBranchId: automaticScenario.pins.right.branchId,
    sourceBranchName: automaticScenario.pins.right.branchName,
    targetBranchId: automaticScenario.pins.left.branchId,
    targetBranchName: automaticScenario.pins.left.branchName,
    sourceHeadMessage: "Add reporting index",
    targetHeadMessage: "Rename customers",
    proposal: analyzed.value,
    conflicts: [],
    status: "ready",
    ready: true,
    migrationBlocker: null,
    migrationSql: null,
    targetToResultDiff: targetToResultDiff(analyzed.value),
    finalizedRevisionId: null,
    consumerEvidence: { kind: "unavailable" },
  };
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare-branches") {
      return {
        ok: true,
        view: branchComparisonView(
          automaticReview.targetBranchName,
          automaticReview.sourceBranchName,
        ),
      };
    }
    return { ok: true, view: automaticReview };
  });
  const user = userEvent.setup();
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));

  expect(screen.getByText("Merge ready")).toBeVisible();
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeEnabled();
  expect(screen.queryByText(/decision needs you/)).not.toBeInTheDocument();
});

test("built-in demo keeps declared consumer evidence outside merge readiness", async () => {
  const workspace = createProjectWorkspace({
    repository: new InMemoryProjectRepository(),
    demoProject: commerceProjectDocument,
    consumerInventory: commerceConsumerInventory,
  });

  await workspace.execute({ kind: "reset-demo" });
  expect(await workspace.execute({
    kind: "compare-branches",
    projectId: commerceProjectIds.project,
    firstBranchId: commerceProjectIds.leftBranch,
    secondBranchId: commerceProjectIds.rightBranch,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "branch-comparison",
      first: { branchName: "checkout" },
      second: { branchName: "reporting" },
    },
  });
  const reviewed = await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_builtin_demo"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-28T00:00:00.000Z",
  });

  expect(reviewed).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      sourceBranchName: "reporting",
      targetBranchName: "checkout",
      ready: false,
      conflicts: [{ rule: { code: "drop-versus-new-dependency" } }],
      consumerEvidence: {
        kind: "declared",
        coverage: "incomplete",
        consumers: [
          { displayName: "Checkout API", targetObjectIds: [commerceIds.orderStatus] },
          { displayName: "Reporting worker", targetObjectIds: [commerceIds.orderStatus] },
        ],
      },
    },
  });
  const resolved = await workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_builtin_demo"),
    resolution: {
      kind: "use-right",
      conflictId: conflictId("conflict|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status"),
    },
    updatedAt: "2026-08-28T00:01:00.000Z",
  });
  expect(resolved).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      ready: true,
      consumerEvidence: {
        kind: "declared",
        consumers: [
          { displayName: "Checkout API" },
          { displayName: "Reporting worker" },
        ],
      },
    },
  });
  expect(await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_builtin_demo"),
    revisionId: revisionId("revision_builtin_demo_result"),
    message: "Merge reporting into checkout",
    createdAt: "2026-08-28T00:02:00.000Z",
    updatedAt: "2026-08-28T00:02:00.000Z",
  })).toMatchObject({
    ok: true,
    view: { kind: "merge-request", status: "merged", ready: false },
  });
});

test("recovers a stale resolution by reopening the pinned proposal", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare-branches") return { ok: true, view: branchComparisonView() };
    if (command.kind === "open-proposal") return { ok: true, view: reviewView(false) };
    if (command.kind === "resolve-conflict") {
      return {
        ok: false,
        problems: [{ kind: "stale-or-duplicate-resolution", proposalId: reviewView(false).proposalId, problems: [{ kind: "invalid-conflict-resolution", reason: "stale-conflict" }] }],
      };
    }
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));

  expect(screen.getByText(/review changed while you were working/i)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Reload pinned review" }));
  expect(execute.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "open-proposal", proposalId: proposalId("proposal_ui_review") });
});

test("progressively discloses the structured proof without replacing its conclusion", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  const proof = reviewView(false).proposal.proofs.find(({ status }) => status === "unresolved")!;

  expect(screen.getByRole("heading", { name: proof.conclusion })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Base facts" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Why is this blocked?" }));
  expect(screen.getByRole("heading", { name: "Base facts" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "checkout intention" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "reporting intention" })).toBeVisible();
  expect(screen.getByText(`Rule: ${proof.rule.summary}`)).toBeVisible();
});

test("warns that project JSON is a recovery artifact", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "export-project-json") return { ok: true, view: { kind: "export", projectId: projectView.projectId, format: "project-json", value: "{}" } };
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Export project backup" }));

  expect(screen.getByText(/recovery backup, not deployment SQL/i)).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Project JSON" })).toHaveValue("{}");
});

test("offers a redacted diagnostic when the interface crashes", async () => {
  const user = userEvent.setup();
  const createObjectURL = vi.fn(() => "blob:diagnostic");
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  function BrokenView(): never { throw new Error("password=secret; project payload"); }

  render(<ErrorBoundary><BrokenView /></ErrorBoundary>);
  expect(screen.getByRole("heading", { name: "The review workspace stopped" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Download redacted diagnostic" }));
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(click).toHaveBeenCalledOnce();
});

test("uses semantic landmarks and native controls at the narrow layout boundary", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  const { container } = render(<App workspace={workspace} />);
  expect(screen.getByRole("main")).toHaveClass("min-h-dvh");
  expect(container.querySelector("[class*='overflow-x']")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  expect(screen.getByLabelText("First branch")).toBeInstanceOf(HTMLSelectElement);
  expect(screen.getByLabelText("Second branch")).toBeInstanceOf(HTMLSelectElement);
});

test("previews a semantic comparison before opening a proof review", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare-branches") return { ok: true, view: branchComparisonView() };
    return { ok: true, view: reviewView(false) };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));

  expect(screen.getByRole("heading", { name: "Shared ancestor → checkout" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Shared ancestor → reporting" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Review merge" })).not.toBeInTheDocument();
});

test("rejects a second review command while the first is still active", async () => {
  const user = userEvent.setup();
  let resolveReview!: (result: WorkspaceResult) => void;
  const delayedReview = new Promise<WorkspaceResult>((resolve) => {
    resolveReview = resolve;
  });
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "open-proposal") return delayedReview;
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));

  const reviewButton = screen.getByRole("button", { name: "Open merge request" });
  act(() => {
    reviewButton.click();
    reviewButton.click();
  });

  expect(
    execute.mock.calls.filter(([command]) => command.kind === "open-proposal"),
  ).toHaveLength(1);
  expect(reviewButton).toBeDisabled();
  await act(async () => {
    resolveReview({ ok: true, view: reviewView(false) });
    await delayedReview;
  });
  expect(screen.getByRole("heading", { name: "reporting -> checkout" })).toBeVisible();
});

test("confirms target advancement without creating a result branch", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));
  await user.click(screen.getByRole("button", { name: "Merge schema" }));
  const dialog = screen.getByRole("dialog", { name: "Merge schema" });
  await user.clear(within(dialog).getByLabelText("Revision message"));
  await user.type(within(dialog).getByLabelText("Revision message"), "Merge reporting into checkout");
  await user.click(within(dialog).getByRole("button", { name: "Merge schema" }));

  expect(screen.getByRole("heading", { name: "reporting -> checkout" })).toBeVisible();
  expect(screen.getByText("Merged")).toBeVisible();
  expect(commands.at(-1)).toMatchObject({
    kind: "finalize-merge",
    message: "Merge reporting into checkout",
  });
  expect(commands.at(-1)).not.toHaveProperty("resultBranchId");
  expect(commands.at(-1)).not.toHaveProperty("resultBranchName");
});

test("reports syntax positions and keeps retry choices beside the failed action", async () => {
  const user = userEvent.setup();
  let exportAttempts = 0;
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "export-project-json") {
      exportAttempts += 1;
      return { ok: false, problems: [{ kind: "persistence-problem", operation: "load", reason: "temporarily-unavailable" }] };
    }
    if (command.kind === "import-sql") {
      return { ok: false, problems: [{ kind: "sql-import-failed", problems: [{ kind: "sql-syntax", message: "Unexpected token", position: 21 }] }] };
    }
    return { ok: true, view: projectView };
  });
  const { unmount } = render(<App workspace={{ execute }} />);
  await user.type(screen.getByLabelText("PostgreSQL schema SQL"), "CREATE TABLE broken (");
  await user.click(screen.getByRole("button", { name: "Import PostgreSQL schema" }));
  expect(screen.getByText(/Unexpected token at character 21/)).toBeVisible();
  unmount();

  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Export project backup" }));
  expect(screen.getByRole("button", { name: "Retry action" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Export project backup" })).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "Retry action" }));
  expect(exportAttempts).toBe(2);
});

test("submits supported SQL without duplicating the engine's identity allocation", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> =>
    command.kind === "import-sql" ? { ok: true, view: projectView } : { ok: true, view: projectView },
  );
  render(<App workspace={{ execute }} />);
  await user.type(
    screen.getByLabelText("PostgreSQL schema SQL"),
    "CREATE TABLE public.items (id uuid PRIMARY KEY);",
  );
  await user.click(screen.getByRole("button", { name: "Import PostgreSQL schema" }));

  expect(screen.getByRole("heading", { name: "Checkout schema" })).toBeVisible();
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0]?.[0]).toMatchObject({ kind: "import-sql" });
  expect(execute.mock.calls[0]?.[0]).not.toHaveProperty("objectIds");
});

test("creates a branch from the selected branch's latest head", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "New branch" }));
  const dialog = screen.getByRole("dialog", { name: "New branch" });
  await user.type(within(dialog).getByLabelText("Branch name"), "after-change");
  await user.selectOptions(within(dialog).getByLabelText("Starting branch"), "checkout");
  await user.click(within(dialog).getByRole("button", { name: "Create branch" }));

  expect(
    execute.mock.calls.find(([command]) => command.kind === "create-branch")?.[0],
  ).toMatchObject({
    kind: "create-branch",
    branchName: "after-change",
    fromRevisionId: conflictScenario.pins.left.revisionId,
  });
});

test("creates collision-free identities for repeated browser actions", () => {
  let sequence = 0;
  const runtime = createBrowserRuntime(() => `uuid-${sequence++}`);
  const ids = [
    runtime.proposalId(),
    runtime.proposalId(),
    runtime.resultRevisionId(),
    runtime.resultRevisionId(),
    runtime.importProjectId(),
    runtime.importProjectId(),
    runtime.importRevisionId(),
    runtime.importRevisionId(),
    runtime.importBranchId(),
    runtime.importBranchId(),
  ];

  expect(new Set(ids).size).toBe(ids.length);
});

test("builds fatal diagnostics from stable metadata without raw errors", () => {
  const raw = "password=secret CREATE TABLE private_customer_names stack at /Users/alice";
  const diagnostic = safeDiagnosticFromError(new Error(raw), "import-sql");
  const serialized = JSON.stringify(diagnostic);

  expect(diagnostic).toMatchObject({
    appVersion: "0.1.0",
    projectFormatVersion: 1,
    stage: "import-sql",
    codes: ["workspace-execution-threw"],
    proofFacts: [],
  });
  expect(serialized).not.toContain("secret");
  expect(serialized).not.toContain("CREATE TABLE");
  expect(serialized).not.toContain("private_customer_names");
  expect(serialized).not.toContain("/Users/alice");
});

test("turns an unexpected async workspace throw into safe fatal recovery", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (): Promise<WorkspaceResult> => {
    throw new Error("password=secret CREATE TABLE private_customer_names");
  });
  render(<App workspace={{ execute }} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));

  expect(
    await screen.findByRole("heading", { name: "The review workspace stopped" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Download redacted diagnostic" }),
  ).toBeEnabled();
  expect(document.body.textContent).not.toContain("secret");
  expect(document.body.textContent).not.toContain("private_customer_names");
});

test("lists and reopens a saved local project", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "list-projects") {
      return {
        ok: true,
        view: {
          kind: "project-list",
          projects: [
            {
              id: projectView.projectId,
              name: projectView.name,
              updatedAt: "2026-08-25T01:00:00.000Z",
            },
          ],
        },
      };
    }
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);

  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  expect(screen.getByRole("heading", { name: "Saved projects" })).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Open Checkout schema" }),
  );
  expect(screen.getByRole("heading", { name: "Checkout schema" })).toBeVisible();
  expect(execute.mock.calls.map(([command]) => command.kind)).toEqual([
    "list-projects",
    "open-project",
  ]);
});

test("keeps import navigation disabled while a saved project is opening", async () => {
  const user = userEvent.setup();
  let resolveOpen!: (result: WorkspaceResult) => void;
  const delayedOpen = new Promise<WorkspaceResult>((resolve) => {
    resolveOpen = resolve;
  });
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "list-projects") {
      return {
        ok: true,
        view: {
          kind: "project-list",
          projects: [
            {
              id: projectView.projectId,
              name: projectView.name,
              updatedAt: "2026-08-25T01:00:00.000Z",
            },
          ],
        },
      };
    }
    if (command.kind === "open-project") return delayedOpen;
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  await user.click(screen.getByRole("button", { name: "Open Checkout schema" }));

  const importButton = screen.getByRole("button", {
    name: "Import another schema",
  });
  expect(importButton).toBeDisabled();
  importButton.click();
  expect(screen.getByRole("heading", { name: "Saved projects" })).toBeVisible();
  await act(async () => {
    resolveOpen({ ok: true, view: projectView });
    await delayedOpen;
  });
  expect(screen.getByRole("heading", { name: "Checkout schema" })).toBeVisible();
});

test("gives an empty local workspace one clear way to import", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (): Promise<WorkspaceResult> => ({
    ok: true,
    view: { kind: "project-list", projects: [] },
  }));
  render(<App workspace={{ execute }} />);

  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  expect(screen.getByText("No projects are saved in this browser yet.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Import your first schema" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Import your first schema" }));
  expect(screen.getByRole("heading", { name: "Start from SQL" })).toBeVisible();
});

test("imports SQL, creates two branches, and compares both intentions from base", async () => {
  const user = userEvent.setup();
  const mainId = branchId("branch_import_main");
  let branches: Extract<WorkspaceView, { kind: "project-home" }>["branches"] = [
    {
      id: mainId,
      name: "main",
      headRevisionId: conflictScenario.pins.baseRevisionId,
      headMessage: "Import PostgreSQL schema",
      aheadCount: 0,
      behindCount: 0,
      workingChangeCount: 0,
      nextAction: "open-workbench",
    },
  ];
  const project = (): Extract<WorkspaceView, { kind: "project-home" }> => ({
    kind: "project-home",
    projectId: projectId("project_import_journey"),
    name: "Imported checkout",
    defaultTargetBranchId: mainId,
    defaultTargetBranchName: "main",
    saveState: "saved",
    continueWorking: {
      kind: "recent-branch",
      branchId: branches[branches.length - 1]!.id,
      branchName: branches[branches.length - 1]!.name,
    },
    branches,
    mergeRequests: [],
    recentRevisions: [
      {
        id: conflictScenario.pins.baseRevisionId,
        message: "Import PostgreSQL schema",
        branchName: "main",
        authorLabel: "Local user",
        createdAt: "2026-08-25T00:00:00.000Z",
        relativeTimeLabel: "0 minutes ago",
        parentCount: 0,
        abbreviatedId: conflictScenario.pins.baseRevisionId.slice(-12),
      },
    ],
  });
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "import-sql") return { ok: true, view: project() };
    if (command.kind === "create-branch") {
      branches = [
        ...branches,
        {
          id: command.branchId,
          name: command.branchName,
          headRevisionId: command.fromRevisionId,
          headMessage: "Import PostgreSQL schema",
          aheadCount: 0,
          behindCount: 0,
          workingChangeCount: 0,
          nextAction: "open-workbench",
        },
      ];
      return { ok: true, view: project() };
    }
    if (command.kind === "compare-branches") {
      const first = branches.find(({ id }) => id === command.firstBranchId)!;
      const second = branches.find(({ id }) => id === command.secondBranchId)!;
      return {
        ok: true,
        view: {
          ...branchComparisonView(first.name, second.name),
          projectId: project().projectId,
          first: {
            branchId: first.id,
            branchName: first.name,
            revisionId: first.headRevisionId,
            revisionMessage: "",
          },
          second: {
            branchId: second.id,
            branchName: second.name,
            revisionId: second.headRevisionId,
            revisionMessage: "",
          },
          branches: branches.map(({ id, name }) => ({ id, name })),
        },
      };
    }
    return { ok: true, view: project() };
  });
  render(<App workspace={{ execute }} />);

  await user.type(
    screen.getByLabelText("PostgreSQL schema SQL"),
    "CREATE TABLE public.items (id uuid PRIMARY KEY);",
  );
  await user.click(screen.getByRole("button", { name: "Import PostgreSQL schema" }));
  expect(screen.getByRole("heading", { name: "Continue working on main" })).toBeVisible();
  expect(screen.queryByText("Create your first branch")).not.toBeInTheDocument();

  await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "New branch" }));
  let dialog = screen.getByRole("dialog", { name: "New branch" });
  await user.type(within(dialog).getByLabelText("Branch name"), "checkout");
  await user.click(within(dialog).getByRole("button", { name: "Create branch" }));
  await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "New branch" }));
  dialog = screen.getByRole("dialog", { name: "New branch" });
  await user.clear(within(dialog).getByLabelText("Branch name"));
  await user.type(within(dialog).getByLabelText("Branch name"), "reporting");
  await user.click(within(dialog).getByRole("button", { name: "Create branch" }));

  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  expect(screen.getByRole("heading", { name: "Shared ancestor → checkout" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Shared ancestor → reporting" })).toBeVisible();
  expect(execute.mock.calls.filter(([command]) => command.kind === "create-branch")).toHaveLength(2);
  expect(execute.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "compare-branches" });
});

test("renders Schema Studio objects for the proposed result", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("tab", { name: "Schema Studio" }));

  const studio = screen.getByLabelText("Schema Studio");
  expect(studio).toBeVisible();
  expect(studio).toHaveAttribute("data-mode", "proposed-vs-target");
  expect(within(studio).getByText("public.customers")).toBeVisible();
  expect(within(studio).getByText("public.orders")).toBeVisible();
});

test("exports a finalized schema and a migration from the selected pinned parent", async () => {
  const user = userEvent.setup();
  const finalizedRevisionId = conflictScenario.pins.baseRevisionId;
  const finalizedProject: Extract<WorkspaceView, { kind: "project-home" }> = {
    ...projectView,
    mergeRequests: [
      {
        id: proposalId("proposal_finalized_ui"),
        title: "reporting -> checkout",
        sourceBranchName: "reporting",
        targetBranchName: "checkout",
        status: "merged",
        conflictCount: 0,
        ageKind: "known",
        createdAt: "2026-08-25T00:04:00.000Z",
        ageLabel: "0 minutes ago",
        sourceRevisionId: conflictScenario.pins.right.revisionId,
        targetRevisionId: conflictScenario.pins.left.revisionId,
        finalizedRevisionId,
      },
    ],
  };
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: finalizedProject };
    if (command.kind === "open-project") return { ok: true, view: finalizedProject };
    if (command.kind === "prepare-schema-export") {
      return {
        ok: true,
        view: {
          kind: "export",
          projectId: finalizedProject.projectId,
          format: "schema-sql",
          value: "CREATE TABLE public.orders ();",
          revisionId: command.revisionId,
          branchId: conflictScenario.pins.left.branchId,
          branchName: "checkout",
        },
      };
    }
    if (command.kind === "prepare-migration-export") {
      return {
        ok: true,
        view: {
          kind: "export",
          projectId: finalizedProject.projectId,
          format: "migration-sql",
          value: "ALTER TABLE public.orders;",
          fromRevisionId: command.fromRevisionId,
          toRevisionId: command.toRevisionId,
          sourceBranchId: conflictScenario.pins.right.branchId,
          sourceBranchName: "reporting",
          targetBranchId: conflictScenario.pins.left.branchId,
          targetBranchName: "checkout",
        },
      };
    }
    return { ok: true, view: finalizedProject };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(
    screen.getByRole("button", { name: "Export checkout schema" }),
  );
  expect(screen.getByRole("textbox", { name: "Canonical schema SQL" })).toHaveValue(
    "CREATE TABLE public.orders ();",
  );
  expect(execute.mock.calls.at(-1)?.[0]).toMatchObject({
    kind: "prepare-schema-export",
    revisionId: finalizedRevisionId,
  });
  await user.click(screen.getByRole("button", { name: "Back to project" }));
  await user.selectOptions(
    screen.getByLabelText("Migration starting branch"),
    "reporting",
  );
  await user.click(screen.getByRole("button", { name: "Export migration" }));

  expect(
    screen.getByRole("heading", {
      name: "Migration from reporting to checkout",
    }),
  ).toBeVisible();
  expect(screen.getByText(conflictScenario.pins.right.revisionId)).toBeVisible();
  expect(screen.getByText(finalizedRevisionId)).toBeVisible();
  expect(screen.queryByText(/backup/i)).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Migration SQL" })).toHaveValue("ALTER TABLE public.orders;");
  expect(execute.mock.calls.at(-1)?.[0]).toMatchObject({
    kind: "prepare-migration-export",
    fromRevisionId: conflictScenario.pins.right.revisionId,
    toRevisionId: finalizedRevisionId,
  });
});

test("shows structured semantic problem codes and object identities", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    return {
      ok: false,
      problems: [
        {
          kind: "semantic-calculation-failed",
          problems: [
            {
              kind: "dependency-cycle",
              objectIds: [objectId("column_order_status"), objectId("index_orders_status")],
            },
          ],
        },
      ],
    };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));

  expect(screen.getByText("dependency-cycle")).toBeVisible();
  expect(screen.getByText(/column_order_status/)).toBeVisible();
  expect(screen.getByText(/index_orders_status/)).toBeVisible();
});

function recordingWorkspace(inner: ProjectWorkspace) {
  const commands: WorkspaceCommand[] = [];
  return {
    commands,
    workspace: {
      async execute(command: WorkspaceCommand) {
        commands.push(command);
        return inner.execute(command);
      },
    } satisfies ProjectWorkspace,
  };
}

test("project home opens on current work instead of an import form", async () => {
  const user = userEvent.setup();
  const workspace = createProjectWorkspace({
    repository: new InMemoryProjectRepository(),
    demoProject: commerceProjectDocument,
  });
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));

  expect(screen.getByRole("heading", { name: "Doppler Commerce Demo" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: /review schema changes with proof/i })).toBeNull();
  expect(within(screen.getByRole("banner")).getByText("main")).toBeVisible();
  const continueCard = screen.getByRole("region", { name: "Continue working on reporting" });
  expect(within(continueCard).getByRole("heading", { name: "Continue working on reporting" })).toBeVisible();
  expect(within(continueCard).getByRole("button", { name: "Open workbench" })).toBeVisible();
  expect(within(continueCard).getByRole("button", { name: "Create branch" })).toBeVisible();

  const checkoutRow = screen.getByRole("listitem", { name: /checkout/i });
  expect(within(checkoutRow).getByText("Remove orders.status")).toBeVisible();
  expect(within(checkoutRow).getByText("1 revision ahead")).toBeVisible();
  expect(within(checkoutRow).getByRole("button", { name: "Open workbench" })).toBeVisible();
  const checkoutId = commerceProjectIds.leftRevision.slice(-12);
  const checkoutIdNode = within(checkoutRow).getByText(checkoutId);
  expect(checkoutIdNode).toHaveClass("font-mono");
  expect(checkoutRow).not.toHaveAccessibleName(new RegExp(commerceProjectIds.leftRevision));

  expect(screen.getByText("No open merge requests.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Add orders_status_idx" })).toBeVisible();
  const revisionList = screen.getByRole("heading", { name: "Recent revisions" }).closest("section");
  if (!revisionList) throw new Error("Expected recent revisions section");
  const revisionRow = within(revisionList).getByRole("listitem", { name: "Add orders_status_idx" });
  expect(within(revisionRow).getByText("Local user")).toBeVisible();
  expect(within(revisionRow).getByLabelText("Revision graph")).toHaveAttribute(
    "data-parent-count",
    "1",
  );
  expect(within(revisionRow).getByText(commerceProjectIds.rightRevision.slice(-12))).toHaveClass(
    "font-mono",
  );

  expect(within(screen.getByRole("banner")).getByRole("button", { name: "New branch" })).toBeVisible();
  const compareButton = screen.getByRole("button", { name: "Compare branches" });
  expect(compareButton).toBeVisible();
  const checkoutWorkbench = within(checkoutRow).getByRole("button", { name: "Open workbench" });
  expect(
    checkoutWorkbench.compareDocumentPosition(compareButton) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("continue-working card shows invalid SQL and open workbench", async () => {
  const user = userEvent.setup();
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql: "CREATE TABLE public.broken (;",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T05:00:00.000Z",
  });
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  await user.click(screen.getByRole("button", { name: "Open Doppler Commerce Demo" }));

  const continueCard = screen.getByRole("region", { name: /Continue working on checkout/ });
  expect(within(continueCard).getByRole("heading", { name: /Continue working on checkout/ })).toBeVisible();
  expect(within(continueCard).getByText(/Invalid SQL/)).toBeVisible();
  expect(within(continueCard).getByRole("button", { name: "Open workbench" })).toBeVisible();
});

test("empty workspace copy names the first import action", async () => {
  render(<App workspace={{ execute: async () => ({ ok: true, view: { kind: "project-list", projects: [] } }) }} />);
  expect(screen.getByRole("heading", { name: "Start from SQL" })).toBeVisible();
  expect(
    screen.getByText(
      "Supported PostgreSQL 17 statements are parsed locally. Unsupported input creates no project.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Import PostgreSQL schema" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Load demo project" })).toBeVisible();
});

test("importing a one-table schema lands on project home for main", async () => {
  const user = userEvent.setup();
  const workspace = createProjectWorkspace({
    repository: new InMemoryProjectRepository(),
    nextObjectId: (() => {
      let n = 0;
      return () => objectId(`home_import_${++n}`);
    })(),
  });
  render(<App workspace={workspace} />);
  await user.clear(screen.getByLabelText("Project name"));
  await user.type(screen.getByLabelText("Project name"), "One table");
  await user.type(
    screen.getByLabelText("PostgreSQL schema SQL"),
    "CREATE TABLE public.items (id uuid PRIMARY KEY);",
  );
  await user.click(screen.getByRole("button", { name: "Import PostgreSQL schema" }));

  expect(screen.getByRole("heading", { name: "One table" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Continue working on main" })).toBeVisible();
  expect(screen.queryByText("Create your first branch")).not.toBeInTheDocument();
});

test("compare branches is a read-only two-endpoint tool", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = recordingWorkspace(
    createProjectWorkspace({
      repository: new InMemoryProjectRepository(),
      demoProject: commerceProjectDocument,
    }),
  );
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  expect(screen.getByRole("heading", { name: "Compare branches" })).toBeVisible();
  expect(
    screen.getByText(/Read-only comparison against the unique shared ancestor/i),
  ).toBeVisible();
  expect(screen.getByLabelText("First branch")).toHaveDisplayValue("checkout");
  expect(screen.getByLabelText("Second branch")).toHaveDisplayValue("reporting");
  expect(screen.queryByRole("heading", { name: /Base →/ })).toBeNull();
  expect(screen.queryByText(/^Left$/)).toBeNull();
  expect(screen.queryByText(/^Right$/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Review merge" })).toBeNull();
  expect(screen.getByRole("button", { name: "Open merge request" })).toBeDisabled();
  await user.selectOptions(screen.getByLabelText("Source branch"), "reporting");
  await user.selectOptions(screen.getByLabelText("Target branch"), "checkout");
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  expect(commands.map(({ kind }) => kind)).toContain("open-merge-request");
  expect(commands.filter(({ kind }) => kind === "open-merge-request")).toEqual([
    expect.objectContaining({
      sourceBranchId: commerceProjectIds.rightBranch,
      targetBranchId: commerceProjectIds.leftBranch,
    }),
  ]);
});

function demoWorkspace() {
  return createProjectWorkspace({
    repository: new InMemoryProjectRepository(),
    demoProject: commerceProjectDocument,
    nextObjectId: (() => {
      let n = 0;
      return () => objectId(`workbench_${++n}`);
    })(),
  });
}

async function openCheckoutWorkbench(
  user: ReturnType<typeof userEvent.setup>,
) {
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  const checkoutRow = screen.getByRole("listitem", {
    name: /checkout: Remove orders.status/,
  });
  await user.click(within(checkoutRow).getByRole("button", { name: "Open workbench" }));
  expect(
    await screen.findByRole("banner", { name: "Workbench header" }),
  ).toBeVisible();
}

function schemaEditor() {
  return screen.getByRole("textbox", { name: "schema.sql" });
}

function schemaEditorView() {
  const editor = (schemaEditor().closest(".cm-editor") ?? schemaEditor()) as HTMLElement;
  const view = EditorView.findFromDOM(editor);
  if (!view) throw new Error("Expected a CodeMirror editor view");
  return view;
}

async function setSchemaSql(sql: string) {
  const textarea = schemaEditor();
  if (textarea instanceof HTMLTextAreaElement) {
    fireEvent.change(textarea, { target: { value: sql } });
    return;
  }
  await act(async () => {
    const view = schemaEditorView();
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: sql },
    });
  });
}

test("workbench header shows the source branch, relation, and validation", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);

  const header = screen.getByRole("banner", { name: "Workbench header" });
  expect(header).toHaveTextContent(/Doppler Commerce Demo \/ checkout/);
  expect(screen.getByLabelText("Source branch")).toHaveTextContent("checkout");
  expect(screen.getByLabelText("Source branch")).not.toHaveAttribute("hidden");
  expect(within(header).getByText("1 revision ahead")).toBeVisible();
  expect(within(header).getByText("0 working changes")).toBeVisible();
  expect(within(header).getByText("Schema valid")).toBeVisible();
});

test("changing the workbench branch selector opens that branch", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = recordingWorkspace(demoWorkspace());
  render(<App workspace={workspace} />);
  await openCheckoutWorkbench(user);

  await user.click(screen.getByLabelText("Source branch"));
  await user.click(screen.getByRole("option", { name: "reporting" }));

  expect(commands.filter(({ kind }) => kind === "open-workbench")).toEqual([
    expect.objectContaining({
      kind: "open-workbench",
      branchId: commerceProjectIds.leftBranch,
    }),
    expect.objectContaining({
      kind: "open-workbench",
      branchId: commerceProjectIds.rightBranch,
    }),
  ]);
});

test("workbench explorer lists schema objects, working changes, and revisions", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);

  expect(screen.getByRole("navigation", { name: "Schema explorer" })).toBeVisible();
  expect(screen.getByRole("region", { name: "schema.sql" })).toBeVisible();
  expect(screen.getByRole("complementary", { name: "Inspector" })).toBeVisible();
  expect(screen.getByRole("contentinfo", { name: "Revision bar" })).toBeVisible();

  const tree = screen.getByRole("tree", { name: "Schema" });
  for (const name of [
    "public",
    "customers",
    "customers.id",
    "customers.email",
    "customers.name",
    "customers_pkey",
    "customers_email_key",
    "customers_name_idx",
    "orders",
    "orders_customer_fkey",
    "payments",
  ]) {
    expect(within(tree).getByRole("treeitem", { name })).toBeVisible();
  }

  await user.click(within(tree).getByRole("treeitem", { name: "customers.email" }));
  expect(within(tree).getByRole("treeitem", { name: "customers.email" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const inspector = screen.getByRole("complementary", { name: "Inspector" });
  expect(within(inspector).getByRole("tab", { name: "Changes" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(within(inspector).getByText("customers.email")).toBeVisible();

  expect(screen.getByRole("heading", { name: "Working Changes" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Revisions" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Remove orders.status" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Schema Studio" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Diagnostics" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Generated migration" })).toBeVisible();

  for (const pane of document.querySelectorAll(".workbench-pane")) {
    expect(getComputedStyle(pane).borderRadius).toBe("0px");
  }
});

test("revision bar names the blocker next to Create revision", async () => {
  const user = userEvent.setup();
  const workspace = demoWorkspace();
  render(<App workspace={workspace} />);
  await openCheckoutWorkbench(user);

  const bar = screen.getByRole("contentinfo", { name: "Revision bar" });
  expect(within(bar).getByLabelText("Revision message")).toBeVisible();
  expect(within(bar).getByRole("button", { name: "Create revision" })).toBeDisabled();
  expect(within(bar).getByText("No working changes.")).toBeVisible();
  expect(within(bar).getByText("No working changes.")).not.toHaveAttribute("title");

  const original = schemaEditorView().state.doc.toString();
  await setSchemaSql("CREATE TABLE public.broken (;");
  expect(
    await within(bar).findByText("SQL parsing failed.", {}, { timeout: 8000 }),
  ).toBeVisible();

  await setSchemaSql("CREATE VIEW public.v AS SELECT 1;");
  expect(
    await within(bar).findByText("Unsupported SQL.", {}, { timeout: 8000 }),
  ).toBeVisible();

  await setSchemaSql(
    "CREATE TABLE child (parent_id integer, CONSTRAINT child_parent_fkey FOREIGN KEY (parent_id) REFERENCES missing (id));",
  );
  expect(
    await within(bar).findByText("The candidate snapshot is invalid.", {}, { timeout: 8000 }),
  ).toBeVisible();

  await setSchemaSql(original.replaceAll('"customers"', '"clients"'));
  expect(
    await within(bar).findByText("Unresolved identity question.", {}, { timeout: 8000 }),
  ).toBeVisible();

  await setSchemaSql(
    `${original}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`,
  );
  expect(
    await within(bar).findByText("Enter a revision message.", {}, { timeout: 8000 }),
  ).toBeVisible();
  expect(screen.getAllByText(/working change/).length).toBeGreaterThan(0);
  expect(screen.getAllByText("Schema valid").length).toBeGreaterThan(0);
}, 30000);

test("out-of-date working buffer blocks revision creation", async () => {
  const user = userEvent.setup();
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  await repository.saveWorkingBuffer({
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T06:00:00.000Z",
  });
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  await user.click(screen.getByRole("button", { name: "Open Doppler Commerce Demo" }));
  const checkoutRow = screen.getByRole("listitem", { name: /checkout:/ });
  await user.click(within(checkoutRow).getByRole("button", { name: "Open workbench" }));
  expect(await screen.findByText("Working buffer is out of date.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Create revision" })).toBeDisabled();
});

test("selecting a revision shows a read-only snapshot, parent diff, and export actions", async () => {
  const user = userEvent.setup();
  const inner = demoWorkspace();
  const commands: WorkspaceCommand[] = [];
  let lastWorkbench: Extract<WorkspaceView, { kind: "workbench" }> | null = null;
  const workspace: ProjectWorkspace = {
    async execute(command) {
      commands.push(command);
      if (
        command.kind === "prepare-schema-export" ||
        command.kind === "prepare-migration-export"
      ) {
        return { ok: true, view: lastWorkbench! };
      }
      const result = await inner.execute(command);
      if (result.ok && result.view.kind === "workbench") {
        lastWorkbench = result.view;
      }
      return result;
    },
  };
  render(<App workspace={workspace} />);
  await openCheckoutWorkbench(user);

  await user.click(screen.getByRole("button", { name: "Remove orders.status" }));
  expect(screen.getByText("Viewing revision Remove orders.status")).toBeVisible();
  expect(schemaEditor()).toHaveAttribute("aria-readonly", "true");
  expect(screen.getByRole("region", { name: "Parent diff" })).toBeVisible();
  expect(screen.getByText("operation")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Export schema" }));
  await user.click(screen.getByRole("button", { name: "Export migration" }));
  expect(commands.filter(({ kind }) => kind === "prepare-schema-export")).toEqual([
    expect.objectContaining({
      kind: "prepare-schema-export",
      revisionId: commerceProjectIds.leftRevision,
    }),
  ]);
  expect(commands.filter(({ kind }) => kind === "prepare-migration-export")).toEqual([
    expect.objectContaining({
      kind: "prepare-migration-export",
      fromRevisionId: commerceProjectIds.baseRevision,
      toRevisionId: commerceProjectIds.leftRevision,
    }),
  ]);
});

test("Add column and Rename table edit schema.sql without creating a revision", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = recordingWorkspace(demoWorkspace());
  render(<App workspace={workspace} />);
  await openCheckoutWorkbench(user);
  await user.click(screen.getByRole("treeitem", { name: "customers" }));
  await user.click(screen.getByRole("button", { name: "Rename table" }));
  const rename = screen.getByRole("dialog", { name: "Rename table" });
  await user.clear(within(rename).getByLabelText("New name"));
  await user.type(within(rename).getByLabelText("New name"), "clients");
  await user.click(within(rename).getByRole("button", { name: "Rename table" }));
  expect(commands.filter(({ kind }) => kind === "apply-schema-action")).toEqual([
    expect.objectContaining({
      operation: {
        kind: "rename-object",
        objectId: commerceIds.customers,
        name: "clients",
      },
    }),
  ]);
  expect(commands.some(({ kind }) => kind === "create-revision")).toBe(false);

  await user.click(screen.getByRole("treeitem", { name: "orders" }));
  await user.click(screen.getByRole("button", { name: "Add column" }));
  const add = screen.getByRole("dialog", { name: "Add column" });
  await user.type(within(add).getByLabelText("Column name"), "notes");
  await user.selectOptions(within(add).getByLabelText("Type"), "text");
  await user.click(within(add).getByRole("button", { name: "Add column" }));
  expect(commands).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "apply-schema-action",
        operation: expect.objectContaining({ kind: "add-column" }),
      }),
    ]),
  );
});

test("structured actions are disabled when SQL is invalid", async () => {
  const user = userEvent.setup();
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql: "CREATE TABLE public.broken (;",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T06:10:00.000Z",
  });
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  await user.click(screen.getByRole("button", { name: "Open Doppler Commerce Demo" }));
  const checkoutRow = screen.getByRole("listitem", { name: /checkout:/ });
  await user.click(within(checkoutRow).getByRole("button", { name: "Open workbench" }));
  expect(
    await screen.findAllByText("SQL parsing failed."),
  ).not.toHaveLength(0);
  expect(screen.getByRole("button", { name: "Rename table" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add column" })).toBeDisabled();
  expect(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByText(
      "SQL parsing failed.",
    ),
  ).toBeVisible();
});

test("identity questions can be paired as rename or kept as delete and add", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const original = schemaEditorView().state.doc.toString();
  await setSchemaSql(original.replaceAll('"customers"', '"clients"'));
  const pairButton = await screen.findByRole(
    "button",
    { name: "Pair as rename" },
    { timeout: 8000 },
  );
  expect(pairButton).toBeVisible();
  expect(screen.getByRole("button", { name: "Keep as delete and add" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Create revision" })).toBeDisabled();
  await user.click(pairButton);
  const workingChanges = screen.getByRole("heading", { name: "Working Changes" }).closest("section");
  expect(await within(workingChanges!).findByText("Renamed")).toBeVisible();
  await user.type(screen.getByLabelText("Revision message"), "Rename customers");
  expect(screen.getByRole("button", { name: "Create revision" })).toBeEnabled();
}, 20000);

test("keeping an identity question as delete and add does not report a rename", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const original = schemaEditorView().state.doc.toString();
  await setSchemaSql(original.replaceAll('"customers"', '"clients"'));
  expect(
    await screen.findByRole("button", { name: "Keep as delete and add" }, { timeout: 8000 }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Keep as delete and add" }));
  const workingChanges = screen.getByRole("heading", { name: "Working Changes" }).closest("section");
  expect(await within(workingChanges!).findAllByText("Added")).not.toHaveLength(0);
  expect(within(workingChanges!).getAllByText("Removed").length).toBeGreaterThan(0);
  expect(within(workingChanges!).queryByText("Renamed")).not.toBeInTheDocument();
}, 20000);

test("out-of-date buffers can be compared, discarded, or moved to a new branch", async () => {
  const user = userEvent.setup();
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  await repository.saveWorkingBuffer({
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T07:10:00.000Z",
  });
  const { workspace: recorded, commands } = recordingWorkspace(workspace);
  render(<App workspace={recorded} />);
  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  await user.click(screen.getByRole("button", { name: "Open Doppler Commerce Demo" }));
  const checkoutRow = screen.getByRole("listitem", { name: /checkout:/ });
  await user.click(within(checkoutRow).getByRole("button", { name: "Open workbench" }));
  expect(await screen.findByText("Out of date")).toBeVisible();
  expect(screen.getByRole("button", { name: "Create revision" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Compare with branch head" }));
  expect(screen.getByRole("dialog", { name: "Compare with branch head" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Close" }));
  await user.click(screen.getByRole("button", { name: "Create branch from buffer" }));
  const branchDialog = screen.getByRole("dialog", { name: "Create branch from buffer" });
  await user.type(within(branchDialog).getByLabelText("Branch name"), "from-buffer");
  await user.click(
    within(branchDialog).getByRole("button", { name: "Create branch from buffer" }),
  );
  expect(commands.filter(({ kind }) => kind === "branch-from-working-buffer")).toEqual([
    expect.objectContaining({
      kind: "branch-from-working-buffer",
      newBranchName: "from-buffer",
    }),
  ]);
});

test("discarding an out-of-date buffer reloads the branch head", async () => {
  const user = userEvent.setup();
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  await repository.saveWorkingBuffer({
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T07:11:00.000Z",
  });
  const { workspace: recorded, commands } = recordingWorkspace(workspace);
  render(<App workspace={recorded} />);
  await user.click(screen.getByRole("button", { name: "Open saved projects" }));
  await user.click(screen.getByRole("button", { name: "Open Doppler Commerce Demo" }));
  const checkoutRow = screen.getByRole("listitem", { name: /checkout:/ });
  await user.click(within(checkoutRow).getByRole("button", { name: "Open workbench" }));
  expect(await screen.findByText("Out of date")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Discard buffer" }));
  expect(commands.some(({ kind }) => kind === "discard-working-buffer")).toBe(true);
  expect(await screen.findAllByText("No working changes.")).not.toHaveLength(0);
});


test("schema.sql editor highlights PostgreSQL and exposes line numbers", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const editor = schemaEditor();
  expect(editor.closest(".cm-editor") ?? editor).toHaveClass("cm-editor");
  expect(document.querySelector(".cm-lineNumbers")).not.toBeNull();
});

test("typing CREATE TABLE offers schema, table, and type completions", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  await user.click(schemaEditor());
  await setSchemaSql("CREATE TABLE ");
  await act(async () => {
    startCompletion(schemaEditorView());
  });
  expect(
    await screen.findByRole("listbox", {}, { timeout: 4000 }),
  ).toBeVisible();
  expect(screen.getByRole("option", { name: "public" })).toBeVisible();
  expect(screen.getByRole("option", { name: "orders" })).toBeVisible();
  expect(screen.getByRole("option", { name: "uuid" })).toBeVisible();
  expect(screen.getByRole("option", { name: "text" })).toBeVisible();
});

test("diagnostics are live, listed, and associated with SQL", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  await setSchemaSql("CREATE TABLE public.broken (;");
  expect(
    await screen.findAllByText("SQL parsing failed.", {}, { timeout: 8000 }),
  ).not.toHaveLength(0);
  expect(document.querySelector("[aria-live='polite']")).not.toBeNull();
  await user.click(screen.getByRole("tab", { name: "Diagnostics" }));
  const panel = screen.getByRole("tabpanel");
  expect(within(panel).getByText("SQL parsing failed.")).toBeVisible();
  expect(within(panel).getByText(/Character/)).toBeVisible();
  expect(within(panel).getByText(/Fix the SQL syntax/)).toBeVisible();
}, 15000);

test("selecting schema objects jumps the editor to their SQL range", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const tree = screen.getByRole("tree", { name: "Schema" });
  for (const name of [
    "public",
    "orders",
    "orders.id",
    "orders_pkey",
    "orders_customer_fkey",
    "customers_name_idx",
  ]) {
    await user.click(within(tree).getByRole("treeitem", { name }));
    expect(within(tree).getByRole("treeitem", { name })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  }
  const view = schemaEditorView();
  const selected = view.state.sliceDoc(
    view.state.selection.main.from,
    view.state.selection.main.to,
  );
  expect(selected.toLowerCase()).toMatch(/index|customers_name_idx/);
});

test("change markers label added, removed, and changed lines", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const original = schemaEditorView().state.doc.toString();
  await setSchemaSql(
    `${original}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`,
  );
  expect(
    await screen.findAllByLabelText("Added lines"),
  ).not.toHaveLength(0);
  expect(screen.getAllByLabelText("Removed lines").length).toBeGreaterThan(0);
  expect(screen.getAllByLabelText("Changed lines").length).toBeGreaterThan(0);
});

test("find, escape, and undo keep the working SQL", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const original = schemaEditorView().state.doc.toString();
  await user.click(schemaEditor());
  await act(async () => {
    openSearchPanel(schemaEditorView());
  });
  expect(await screen.findByLabelText("Find")).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByLabelText("Find")).not.toBeInTheDocument();
  expect(schemaEditorView().state.doc.toString()).toBe(original);

  await setSchemaSql(`${original}\n`);
  await act(async () => {
    undo(schemaEditorView());
  });
  expect(schemaEditorView().state.doc.toString()).toBe(original);
}, 15000);

test("workbench states name blockers without leaving the editor", async () => {
  const user = userEvent.setup();
  const identityQuestion = {
    establishedObjectId: commerceIds.customers,
    establishedAddress: ["public", "customers"],
    candidateAddress: ["public", "clients"],
    objectKind: "table" as const,
    evidence: {
      eligible: true,
      codes: ["same-object-kind", "shared-name-token"] as const,
      baseObjectId: commerceIds.customers,
      candidateObjectId: objectId("table_clients"),
      baseNameTokens: ["customers"],
      candidateNameTokens: ["clients"],
      sharedNameTokens: [],
      baseStructuralSignature: "table",
      candidateStructuralSignature: "table",
    },
  };
  const states: readonly {
    readonly name: string;
    readonly view: WorkbenchView;
    readonly blocker: string;
    readonly validation: "Schema valid" | "Needs attention";
  }[] = [
    {
      name: "clean",
      view: workbenchViewClean,
      blocker: "No working changes.",
      validation: "Schema valid",
    },
    {
      name: "valid changes",
      view: workbenchViewWithValidChanges,
      blocker: "Enter a revision message.",
      validation: "Schema valid",
    },
    {
      name: "invalid SQL",
      view: workbenchView(
        invalidSqlAnalysis(),
        { validationLabel: "Needs attention" },
      ),
      blocker: "SQL parsing failed.",
      validation: "Needs attention",
    },
    {
      name: "unsupported SQL",
      view: workbenchView(
        unsupportedSqlAnalysis(),
        { validationLabel: "Needs attention" },
      ),
      blocker: "Unsupported SQL.",
      validation: "Needs attention",
    },
    {
      name: "invalid schema",
      view: workbenchView(
        invalidSchemaAnalysis(),
        { validationLabel: "Needs attention" },
      ),
      blocker: "The candidate snapshot is invalid.",
      validation: "Needs attention",
    },
    {
      name: "identity question",
      view: workbenchView(
        unresolvedIdentityAnalysis(identityQuestion),
        { validationLabel: "Needs attention" },
      ),
      blocker: "Unresolved identity question.",
      validation: "Needs attention",
    },
    {
      name: "out of date",
      view: workbenchView(
        outOfDateAnalysis(),
        { validationLabel: "Needs attention" },
      ),
      blocker: "Working buffer is out of date.",
      validation: "Needs attention",
    },
  ];

  for (const example of states) {
    const execute = vi.fn(async (): Promise<WorkspaceResult> => ({
      ok: true,
      view: example.view,
    }));
    const { unmount } = render(<App workspace={{ execute }} />);
    await user.click(screen.getByRole("button", { name: "Load demo project" }));
    const bar = screen.getByRole("contentinfo", { name: "Revision bar" });
    expect(within(bar).getByText(example.blocker), example.name).toBeVisible();
    expect(within(bar).getByText(example.validation), example.name).toBeVisible();
    expect(within(bar).getByRole("button", { name: "Create revision" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "schema.sql" })).toBeVisible();
    if (example.name === "identity question") {
      expect(screen.getByRole("button", { name: "Pair as rename" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Keep as delete and add" })).toBeVisible();
    }
    unmount();
  }
});

test("revision bar is busy while create-revision runs", async () => {
  const user = userEvent.setup();
  let finish!: (value: WorkspaceResult) => void;
  const execute = vi.fn(
    (command: WorkspaceCommand) =>
      command.kind === "create-revision"
        ? new Promise<WorkspaceResult>((resolve) => {
            finish = resolve;
          })
        : Promise.resolve({ ok: true as const, view: workbenchViewWithValidChanges }),
  );
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.type(screen.getByLabelText("Revision message"), "Index orders by id");
  await user.click(screen.getByRole("button", { name: "Create revision" }));
  expect(screen.getByLabelText("Revision bar")).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("button", { name: "Creating revision" })).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "schema.sql" })).toBeVisible();
  expect(screen.getByRole("navigation", { name: "Schema explorer" })).toBeVisible();
  expect(screen.getByRole("complementary", { name: "Inspector" })).toBeVisible();
  await act(async () => {
    finish({
      ok: true,
      view: workbenchViewClean,
    });
  });
  expect(await screen.findByRole("button", { name: "Create revision" })).toBeDisabled();
  expect(
    within(screen.getByRole("contentinfo", { name: "Revision bar" })).getByText(
      "No working changes.",
    ),
  ).toBeVisible();
});

test("header project name returns to project home from the workbench", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "open-project") return { ok: true, view: projectView };
    return { ok: true, view: workbenchViewWithValidChanges };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  expect(screen.getByRole("banner", { name: "Workbench header" })).toBeVisible();
  await user.click(
    within(screen.getByRole("banner", { name: "Product header" })).getByRole(
      "button",
      { name: "Checkout schema" },
    ),
  );
  expect(execute.mock.calls.some(([command]) => command.kind === "open-project")).toBe(true);
  expect(await screen.findByRole("heading", { name: "Checkout schema" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Continue working on reporting" })).toBeVisible();
});

test("escape closes workbench overlays without discarding SQL", async () => {
  const user = userEvent.setup();
  render(<App workspace={{ execute: async () => ({ ok: true, view: workbenchViewWithValidChanges }) }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  const original = schemaEditorView().state.doc.toString();
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  expect(screen.getByRole("dialog", { name: "Open merge request" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Open merge request" })).not.toBeInTheDocument();
  expect(schemaEditorView().state.doc.toString()).toBe(original);
});

test("workbench keyboard targets include create revision and pane separators", async () => {
  const user = userEvent.setup();
  render(<App workspace={{ execute: async () => ({ ok: true, view: workbenchViewWithValidChanges }) }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.type(screen.getByLabelText("Revision message"), "Index orders");
  const create = screen.getByRole("button", { name: "Create revision" });
  create.focus();
  expect(create).toHaveFocus();
  expect(create).toHaveClass("primary-button");
  const explorerSeparator = document.querySelector(
    '[role="separator"][aria-label="Resize explorer"]',
  );
  const inspectorSeparator = document.querySelector(
    '[role="separator"][aria-label="Resize inspector"]',
  );
  expect(explorerSeparator).toBeInstanceOf(HTMLElement);
  expect(inspectorSeparator).toBeInstanceOf(HTMLElement);
  expect(explorerSeparator).toHaveAttribute("tabindex", "0");
  expect(inspectorSeparator).toHaveAttribute("tabindex", "0");
  (explorerSeparator as HTMLElement).focus();
  fireEvent.keyDown(explorerSeparator as HTMLElement, { key: "ArrowRight" });
  expect(screen.getByRole("textbox", { name: "schema.sql" })).toBeVisible();
  expect(getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()).toBe(
    "#2563EB",
  );
});

test("status cues include text labels rather than color alone", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  expect(screen.getByText("Conflicts")).toBeVisible();
  expect(
    within(screen.getByRole("contentinfo", { name: "Merge schema" })).getByText("Merge blocked"),
  ).toBeVisible();
  expect(screen.getByText("Schema valid")).toBeVisible();
  expect(screen.getByText("Declared consumer review")).toBeVisible();
  expect(screen.getByText("Coverage is incomplete.")).toBeVisible();
  expect(screen.queryByText(/^Deploy$/)).toBeNull();
});

test("merge request states cover draft through merged without deploy language", async () => {
  const user = userEvent.setup();
  const cases: readonly {
    readonly name: string;
    readonly view: ReturnType<typeof reviewView>;
    readonly copy: string;
  }[] = [
    { name: "draft", view: { ...reviewView(false), status: "draft", ready: false }, copy: "Draft" },
    { name: "ready", view: { ...reviewView(true), status: "ready", ready: true }, copy: "Ready" },
    { name: "conflicts", view: reviewView(false), copy: "Conflicts" },
    {
      name: "invalid proposed schema",
      view: { ...reviewView(true), status: "invalid-proposed-schema", ready: false },
      copy: "The proposed schema is invalid.",
    },
    {
      name: "out of date",
      view: { ...reviewView(false), status: "out-of-date", ready: false },
      copy: "Out of date",
    },
    {
      name: "merged",
      view: {
        ...reviewView(true),
        status: "merged",
        ready: false,
        finalizedRevisionId: revisionId("revision_ui_merged"),
      },
      copy: "Merged",
    },
  ];
  for (const example of cases) {
    const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
      if (command.kind === "reset-demo") return { ok: true, view: projectView };
      return { ok: true, view: example.view };
    });
    const { unmount } = render(<App workspace={{ execute }} />);
    await user.click(screen.getByRole("button", { name: "Load demo project" }));
    await user.click(screen.getByRole("button", { name: "Open merge request" }));
    expect(screen.getByText(example.copy), example.name).toBeVisible();
    expect(screen.queryByText(/^Deploy$/), example.name).toBeNull();
    expect(screen.queryByRole("button", { name: "Create result branch" })).toBeNull();
    unmount();
  }
});

test("checking pending analysis and merging finalization keep the request usable", async () => {
  const user = userEvent.setup();
  let finishResolve!: (value: WorkspaceResult) => void;
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "open-proposal") return { ok: true, view: reviewView(false) };
    if (command.kind === "resolve-conflict") {
      return new Promise((resolve) => {
        finishResolve = resolve;
      });
    }
    return { ok: true, view: reviewView(false) };
  });
  const { unmount } = render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("button", { name: "Use reporting branch" }));
  expect(screen.getByText("Checking")).toBeVisible();
  expect(screen.getByRole("region", { name: /reporting -> checkout/i })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  expect(screen.getByRole("button", { name: "Merge schema" })).toBeDisabled();
  await act(async () => {
    finishResolve({ ok: true, view: reviewView(true) });
  });
  expect(await screen.findByText("Ready")).toBeVisible();
  unmount();

  let finishMerge!: (value: WorkspaceResult) => void;
  const merging = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "open-proposal") return { ok: true, view: reviewView(true) };
    if (command.kind === "finalize-merge") {
      return new Promise((resolve) => {
        finishMerge = resolve;
      });
    }
    return { ok: true, view: reviewView(true) };
  });
  render(<App workspace={{ execute: merging }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Open merge request" }));
  await user.click(screen.getByRole("button", { name: "Merge schema" }));
  const dialog = screen.getByRole("dialog", { name: "Merge schema" });
  await user.click(within(dialog).getByRole("button", { name: "Merge schema" }));
  expect(screen.getByText("Checking")).toBeVisible();
  expect(screen.getByRole("region", { name: /reporting -> checkout/i })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await act(async () => {
    finishMerge({
      ok: true,
      view: {
        ...reviewView(true),
        status: "merged",
        ready: false,
        finalizedRevisionId: revisionId("revision_ui_merged"),
      },
    });
  });
  expect(await screen.findByText("Merged")).toBeVisible();
});
