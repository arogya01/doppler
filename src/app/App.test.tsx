import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { proofScenarios, type MergeProofScenario } from "../fixtures/proof-scenarios";
import {
  commerceIds,
  commerceProjectDocument,
  commerceProjectIds,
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

const projectView: Extract<WorkspaceView, { kind: "project" }> = {
  kind: "project",
  projectId: projectId("project_ui"),
  name: "Checkout schema",
  branches: [
    {
      id: branchId("branch_main"),
      name: "main",
      headRevisionId: conflictScenario.pins.baseRevisionId,
      headSnapshot: unresolvedConflictProposal.base,
    },
    {
      id: conflictScenario.pins.left.branchId,
      name: "checkout",
      headRevisionId: conflictScenario.pins.left.revisionId,
      headSnapshot: unresolvedConflictProposal.left,
    },
    {
      id: conflictScenario.pins.right.branchId,
      name: "reporting",
      headRevisionId: conflictScenario.pins.right.revisionId,
      headSnapshot: unresolvedConflictProposal.right,
    },
  ],
  proposals: [],
};

function reviewView(
  resolved: boolean,
  consumerEvidence: ConsumerEvidence = { kind: "unavailable" },
): Extract<WorkspaceView, { kind: "review" }> {
  const proposal = analyze(resolved);
  return {
    kind: "review",
    projectId: projectView.projectId,
    proposalId: proposalId("proposal_ui_review"),
    baseRevisionId: conflictScenario.pins.baseRevisionId,
    leftRevisionId: conflictScenario.pins.left.revisionId,
    rightRevisionId: conflictScenario.pins.right.revisionId,
    leftBranchId: conflictScenario.pins.left.branchId,
    leftBranchName: "checkout",
    rightBranchId: conflictScenario.pins.right.branchId,
    rightBranchName: "reporting",
    proposal,
    conflicts: proposal.conflicts,
    ready: proposal.conflicts.length === 0 && proposal.validation.every(({ ok }) => ok),
    consumerEvidence,
  };
}

function branchComparisonView(
  leftBranchName = "checkout",
  rightBranchName = "reporting",
): Extract<WorkspaceView, { kind: "branch-comparison" }> {
  const proposal = analyze(false);
  return {
    kind: "branch-comparison",
    projectId: projectView.projectId,
    baseRevisionId: conflictScenario.pins.baseRevisionId,
    leftBranchId: conflictScenario.pins.left.branchId,
    leftBranchName,
    leftRevisionId: conflictScenario.pins.left.revisionId,
    rightBranchId: conflictScenario.pins.right.branchId,
    rightBranchName,
    rightRevisionId: conflictScenario.pins.right.revisionId,
    baseToLeftDiff: proposal.leftDiff,
    baseToRightDiff: proposal.rightDiff,
  };
}

function reviewerWorkspace() {
  const commands: WorkspaceCommand[] = [];
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    commands.push(command);
    switch (command.kind) {
      case "reset-demo":
        return { ok: true, view: projectView };
      case "analyze-merge":
        return { ok: true, view: reviewView(false) };
      case "compare-branches":
        return { ok: true, view: branchComparisonView() };
      case "resolve-conflict":
        return { ok: true, view: reviewView(true) };
      case "finalize-merge":
        return {
          ok: true,
          view: {
            kind: "export",
            projectId: projectView.projectId,
            format: "schema-sql",
            revisionId: command.revisionId,
            resultBranchId: command.resultBranchId,
            resultBranchName: command.resultBranchName,
            value: 'CREATE TABLE "public"."orders" ();\n',
          },
        };
      default:
        return { ok: true, view: projectView };
    }
  });
  return { workspace: { execute } satisfies ProjectWorkspace, commands };
}

test("reveals proof evidence and enables finalization only after resolution", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = reviewerWorkspace();
  render(<App workspace={workspace} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));

  expect(screen.getByText("1 decision needs you")).toBeVisible();
  expect(screen.getByRole("button", { name: "Finalize merge" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Why is this blocked?" }));
  expect(screen.getByText(/depends on/i)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));
  expect(screen.getByRole("button", { name: "Finalize merge" })).toBeEnabled();

  expect(commands.map(({ kind }) => kind)).toEqual([
    "reset-demo",
    "compare-branches",
    "analyze-merge",
    "resolve-conflict",
  ]);
});

test("keeps the fixed finalization gate blocked while a decision is unresolved", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));

  const gate = screen.getByRole("contentinfo", { name: "Finalize merge" });
  expect(within(gate).getByText("Finalization blocked")).toBeVisible();
  expect(within(gate).getByRole("button", { name: "Finalize merge" })).toBeDisabled();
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
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));

  const region = screen.getByRole("complementary", { name: "Application evidence" });
  expect(within(region).getByText("Application evidence, not Merge Proof")).toBeVisible();
  expect(within(region).getByText(/Coverage is incomplete/)).toBeVisible();
  expect(within(region).getByText("Matching application")).toBeVisible();
  expect(within(region).queryByText("Unrelated application")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Finalize merge" })).toBeDisabled();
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

test("opens finalization in a native dialog", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  const { container } = render(<App workspace={workspace} />);

  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));
  await user.click(screen.getByRole("button", { name: "Finalize merge" }));

  const dialog = container.querySelector("dialog");
  expect(dialog).toBeInstanceOf(HTMLDialogElement);
  expect(dialog).toHaveAttribute("open");
  expect(screen.getByRole("dialog", { name: "Create result branch" })).toBeVisible();
  expect(screen.getByLabelText("Result branch name")).toBeVisible();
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
  await user.click(screen.getByRole("button", { name: "Import schema" }));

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
  const automaticReview: Extract<WorkspaceView, { kind: "review" }> = {
    kind: "review",
    projectId: projectView.projectId,
    proposalId: proposalId("proposal_automatic"),
    baseRevisionId: automaticScenario.pins.baseRevisionId,
    leftRevisionId: automaticScenario.pins.left.revisionId,
    rightRevisionId: automaticScenario.pins.right.revisionId,
    leftBranchId: automaticScenario.pins.left.branchId,
    leftBranchName: automaticScenario.pins.left.branchName,
    rightBranchId: automaticScenario.pins.right.branchId,
    rightBranchName: automaticScenario.pins.right.branchName,
    proposal: analyzed.value,
    conflicts: [],
    ready: true,
    consumerEvidence: { kind: "unavailable" },
  };
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare-branches") return { ok: true, view: branchComparisonView(automaticReview.leftBranchName, automaticReview.rightBranchName) };
    return { ok: true, view: automaticReview };
  });
  const user = userEvent.setup();
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));

  expect(screen.getByText("Ready to finalize")).toBeVisible();
  expect(screen.getByRole("button", { name: "Finalize merge" })).toBeEnabled();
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
    leftBranchId: commerceProjectIds.leftBranch,
    rightBranchId: commerceProjectIds.rightBranch,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "branch-comparison",
      leftBranchName: "checkout",
      rightBranchName: "reporting",
    },
  });
  const reviewed = await workspace.execute({
    kind: "analyze-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_builtin_demo"),
    leftBranchId: commerceProjectIds.leftBranch,
    rightBranchId: commerceProjectIds.rightBranch,
    updatedAt: "2026-08-28T00:00:00.000Z",
  });

  expect(reviewed).toMatchObject({
    ok: true,
    view: {
      kind: "review",
      leftBranchName: "checkout",
      rightBranchName: "reporting",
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
      kind: "review",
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
    resultBranchId: branchId("branch_builtin_demo_result"),
    resultBranchName: "builtin-demo-result",
    revisionId: revisionId("revision_builtin_demo_result"),
    createdAt: "2026-08-28T00:02:00.000Z",
    updatedAt: "2026-08-28T00:02:00.000Z",
  })).toMatchObject({
    ok: true,
    view: {
      kind: "export",
      format: "schema-sql",
      value: expect.stringContaining('CREATE INDEX "orders_status_idx"'),
    },
  });
});

test("recovers a stale resolution by reopening the pinned proposal", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare-branches") return { ok: true, view: branchComparisonView() };
    if (command.kind === "analyze-merge" || command.kind === "open-proposal") return { ok: true, view: reviewView(false) };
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
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));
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
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));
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
  expect(screen.getByLabelText("Left branch")).toBeInstanceOf(HTMLSelectElement);
  expect(screen.getByLabelText("Right branch")).toBeInstanceOf(HTMLSelectElement);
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

  expect(screen.getByRole("heading", { name: "Base → checkout" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Base → reporting" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Review merge" }));
  expect(screen.getByRole("heading", { name: "checkout + reporting" })).toBeVisible();
});

test("rejects a second review command while the first is still active", async () => {
  const user = userEvent.setup();
  let resolveReview!: (result: WorkspaceResult) => void;
  const delayedReview = new Promise<WorkspaceResult>((resolve) => {
    resolveReview = resolve;
  });
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare-branches") {
      return { ok: true, view: branchComparisonView() };
    }
    if (command.kind === "analyze-merge") return delayedReview;
    return { ok: true, view: projectView };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));

  const reviewButton = screen.getByRole("button", { name: "Review merge" });
  act(() => {
    reviewButton.click();
    reviewButton.click();
  });

  expect(
    execute.mock.calls.filter(([command]) => command.kind === "analyze-merge"),
  ).toHaveLength(1);
  expect(reviewButton).toBeDisabled();
  await act(async () => {
    resolveReview({ ok: true, view: reviewView(false) });
    await delayedReview;
  });
  expect(screen.getByRole("heading", { name: "checkout + reporting" })).toBeVisible();
});

test("creates one named result branch and shows its canonical SQL", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));
  await user.click(screen.getByRole("button", { name: "Finalize merge" }));
  await user.clear(screen.getByLabelText("Result branch name"));
  await user.type(screen.getByLabelText("Result branch name"), "checkout-merged");
  await user.click(screen.getByRole("button", { name: "Create result branch" }));

  expect(screen.getByRole("heading", { name: "Export checkout-merged" })).toBeVisible();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Canonical schema SQL" }).value).toContain("CREATE TABLE");
  expect(commands.at(-1)).toMatchObject({ kind: "finalize-merge", resultBranchName: "checkout-merged" });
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
  await user.click(screen.getByRole("button", { name: "Import schema" }));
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
  await user.click(screen.getByRole("button", { name: "Import schema" }));

  expect(screen.getByRole("heading", { name: "Checkout schema" })).toBeVisible();
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0]?.[0]).toMatchObject({ kind: "import-sql" });
  expect(execute.mock.calls[0]?.[0]).not.toHaveProperty("objectIds");
});

test("creates a branch from the selected branch's latest head", async () => {
  const user = userEvent.setup();
  const advancedHead = revisionId("revision_checkout_advanced");
  let currentProject = projectView;
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: currentProject };
    if (command.kind === "apply-operation") {
      currentProject = {
        ...currentProject,
        branches: currentProject.branches.map((branch) =>
          branch.id === conflictScenario.pins.left.branchId
            ? { ...branch, headRevisionId: advancedHead }
            : branch,
        ),
      };
    }
    return { ok: true, view: currentProject };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.selectOptions(screen.getByLabelText("Starting branch"), "checkout");
  await user.selectOptions(screen.getByLabelText("Change branch"), "checkout");
  await user.clear(screen.getByLabelText("New object name"));
  await user.type(screen.getByLabelText("New object name"), "renamed_object");
  await user.click(screen.getByRole("button", { name: "Apply change" }));
  await user.type(screen.getByLabelText("New branch name"), "after-change");
  await user.click(screen.getByRole("button", { name: "Create branch" }));

  expect(
    execute.mock.calls.find(([command]) => command.kind === "create-branch")?.[0],
  ).toMatchObject({
    kind: "create-branch",
    fromRevisionId: advancedHead,
  });
});

test("changing column nullability preserves its current data type", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => ({
    ok: true,
    view: command.kind === "reset-demo" ? projectView : projectView,
  }));
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.selectOptions(screen.getByLabelText("Change branch"), "checkout");
  await user.selectOptions(screen.getByLabelText("Change type"), "change-column");
  await user.selectOptions(
    screen.getByLabelText("Object to change"),
    "column_order_customer_id",
  );

  expect(screen.getByLabelText("Data type")).toHaveValue("uuid");
  await user.click(screen.getByLabelText("Nullable"));
  await user.click(screen.getByRole("button", { name: "Apply change" }));
  expect(
    execute.mock.calls.find(([command]) => command.kind === "apply-operation")?.[0],
  ).toMatchObject({
    kind: "apply-operation",
    operation: {
      kind: "change-column",
      objectId: objectId("column_order_customer_id"),
      nullable: true,
    },
  });
  expect(
    execute.mock.calls.find(([command]) => command.kind === "apply-operation")?.[0],
  ).not.toHaveProperty("operation.dataType");
});

test("uses canonical addresses to distinguish duplicate object names", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (_command: WorkspaceCommand): Promise<WorkspaceResult> => ({
    ok: true,
    view: projectView,
  }));
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.selectOptions(screen.getByLabelText("Change branch"), "checkout");

  const objectSelect = screen.getByLabelText("Object to change");
  const labels = within(objectSelect)
    .getAllByRole("option")
    .map((option) => option.textContent);
  expect(labels).toContain("public.customers.id · column");
  expect(labels).toContain("public.orders.id · column");
  expect(labels).not.toContain("public.id · column");

  await user.selectOptions(objectSelect, "column_order_id");
  await user.type(screen.getByLabelText("New object name"), "order_key");
  await user.click(screen.getByRole("button", { name: "Apply change" }));
  expect(
    execute.mock.calls.find(([command]) => command.kind === "apply-operation")?.[0],
  ).toMatchObject({
    kind: "apply-operation",
    operation: {
      kind: "rename-object",
      objectId: objectId("column_order_id"),
      name: "order_key",
    },
  });
});

test("creates collision-free identities for repeated browser actions", () => {
  let sequence = 0;
  const runtime = createBrowserRuntime(() => `uuid-${sequence++}`);
  const ids = [
    runtime.proposalId(),
    runtime.proposalId(),
    runtime.resultBranchId(),
    runtime.resultBranchId(),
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

test("imports SQL, creates two branches, applies guided changes, and compares both intentions from base", async () => {
  const user = userEvent.setup();
  const base = unresolvedConflictProposal.base;
  let branches: Extract<WorkspaceView, { kind: "project" }>["branches"] = [
    {
      id: branchId("branch_import_main"),
      name: "main",
      headRevisionId: conflictScenario.pins.baseRevisionId,
      headSnapshot: base,
    },
  ];
  const project = (): Extract<WorkspaceView, { kind: "project" }> => ({
    kind: "project",
    projectId: projectId("project_import_journey"),
    name: "Imported checkout",
    branches,
    proposals: [],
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
          headSnapshot: base,
        },
      ];
      return { ok: true, view: project() };
    }
    if (command.kind === "apply-operation") return { ok: true, view: project() };
    if (command.kind === "compare-branches") {
      const left = branches.find(({ id }) => id === command.leftBranchId)!;
      const right = branches.find(({ id }) => id === command.rightBranchId)!;
      return {
        ok: true,
        view: {
          ...branchComparisonView(left.name, right.name),
          projectId: project().projectId,
          leftBranchId: left.id,
          leftRevisionId: left.headRevisionId,
          rightBranchId: right.id,
          rightRevisionId: right.headRevisionId,
        },
      };
    }
    if (command.kind === "analyze-merge") return { ok: true, view: reviewView(false) };
    return { ok: true, view: project() };
  });
  render(<App workspace={{ execute }} />);

  await user.type(
    screen.getByLabelText("PostgreSQL schema SQL"),
    "CREATE TABLE public.items (id uuid PRIMARY KEY);",
  );
  await user.click(screen.getByRole("button", { name: "Import schema" }));
  expect(screen.getByText("Create your first branch")).toBeVisible();

  await user.clear(screen.getByLabelText("New branch name"));
  await user.type(screen.getByLabelText("New branch name"), "checkout");
  await user.click(screen.getByRole("button", { name: "Create branch" }));
  await user.clear(screen.getByLabelText("New branch name"));
  await user.type(screen.getByLabelText("New branch name"), "reporting");
  await user.click(screen.getByRole("button", { name: "Create branch" }));

  await user.selectOptions(screen.getByLabelText("Change branch"), "checkout");
  await user.selectOptions(screen.getByLabelText("Object to change"), "column_order_status");
  await user.clear(screen.getByLabelText("New object name"));
  await user.type(screen.getByLabelText("New object name"), "checkout_status");
  await user.click(screen.getByRole("button", { name: "Apply change" }));
  await user.selectOptions(screen.getByLabelText("Change branch"), "reporting");
  await user.clear(screen.getByLabelText("New object name"));
  await user.type(screen.getByLabelText("New object name"), "reporting_status");
  await user.click(screen.getByRole("button", { name: "Apply change" }));

  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  expect(screen.getByRole("heading", { name: "Base → checkout" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Base → reporting" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Review merge" }));
  expect(screen.getByRole("heading", { name: /checkout \+ reporting/i })).toBeVisible();
  expect(execute.mock.calls.filter(([command]) => command.kind === "create-branch")).toHaveLength(2);
  expect(execute.mock.calls.filter(([command]) => command.kind === "apply-operation")).toHaveLength(2);
  expect(execute.mock.calls.at(-2)?.[0]).toMatchObject({ kind: "compare-branches" });
});

test("renders the proposed snapshot from the merge result", async () => {
  const user = userEvent.setup();
  const { workspace } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));

  expect(screen.getByRole("heading", { name: "Proposed snapshot" })).toBeVisible();
  expect(screen.getByText("public.customers")).toBeVisible();
  expect(screen.getByText(/column · email/)).toBeVisible();
});

test("exports a finalized schema and a migration from the selected pinned parent", async () => {
  const user = userEvent.setup();
  const finalizedRevisionId = conflictScenario.pins.baseRevisionId;
  const finalizedProject: Extract<WorkspaceView, { kind: "project" }> = {
    ...projectView,
    proposals: [
      {
        id: proposalId("proposal_finalized_ui"),
        status: "finalized",
        unresolvedConflictCount: 0,
        ready: true,
        leftBranchId: conflictScenario.pins.left.branchId,
        leftBranchName: "checkout",
        rightBranchId: conflictScenario.pins.right.branchId,
        rightBranchName: "reporting",
        leftRevisionId: conflictScenario.pins.left.revisionId,
        rightRevisionId: conflictScenario.pins.right.revisionId,
        finalizedRevisionId,
        resultBranchId: branchId("branch_result_ui"),
        resultBranchName: "checkout-merged",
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
          resultBranchId: branchId("branch_result_ui"),
          resultBranchName: "checkout-merged",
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
          targetBranchId: branchId("branch_result_ui"),
          targetBranchName: "checkout-merged",
        },
      };
    }
    return { ok: true, view: finalizedProject };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(
    screen.getByRole("button", { name: "Export checkout-merged schema" }),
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
      name: "Migration from reporting to checkout-merged",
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
