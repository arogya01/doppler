import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { proofScenarios, type MergeProofScenario } from "../fixtures/proof-scenarios";
import { objectKindRegistry } from "../object-kinds/registry";
import type {
  ProjectWorkspace,
  WorkspaceCommand,
  WorkspaceResult,
  WorkspaceView,
} from "../project-workspace/commands";
import {
  branchId,
  createSemanticEngine,
  projectId,
  proposalId,
  type MergeProposalContent,
} from "../semantic-engine";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorBoundary";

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

const projectView: Extract<WorkspaceView, { kind: "project" }> = {
  kind: "project",
  projectId: projectId("project_ui"),
  name: "Checkout schema",
  branches: [
    {
      id: branchId("branch_main"),
      name: "main",
      headRevisionId: conflictScenario.pins.baseRevisionId,
    },
    {
      id: conflictScenario.pins.left.branchId,
      name: "checkout",
      headRevisionId: conflictScenario.pins.left.revisionId,
    },
    {
      id: conflictScenario.pins.right.branchId,
      name: "reporting",
      headRevisionId: conflictScenario.pins.right.revisionId,
    },
  ],
  proposals: [],
};

function reviewView(resolved: boolean): Extract<WorkspaceView, { kind: "review" }> {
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
      case "resolve-conflict":
        return { ok: true, view: reviewView(true) };
      case "finalize-merge":
        return {
          ok: true,
          view: {
            kind: "export",
            projectId: projectView.projectId,
            format: "schema-sql",
            branchName: command.resultBranchName,
            revisionId: command.revisionId,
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
  await user.click(screen.getByRole("button", { name: "Review merge" }));

  expect(screen.getByText("1 decision needs you")).toBeVisible();
  expect(screen.getByRole("button", { name: "Finalize merge" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Why is this blocked?" }));
  expect(screen.getByText(/depends on/i)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Use checkout branch" }));
  expect(screen.getByRole("button", { name: "Finalize merge" })).toBeEnabled();

  expect(commands.map(({ kind }) => kind)).toEqual([
    "reset-demo",
    "analyze-merge",
    "resolve-conflict",
  ]);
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
  };
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> =>
    command.kind === "reset-demo" ? { ok: true, view: projectView } : { ok: true, view: automaticReview },
  );
  const user = userEvent.setup();
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Review merge" }));

  expect(screen.getByText("Ready to finalize")).toBeVisible();
  expect(screen.getByRole("button", { name: "Finalize merge" })).toBeEnabled();
  expect(screen.queryByText(/decision needs you/)).not.toBeInTheDocument();
});

test("recovers a stale resolution by reopening the pinned proposal", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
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
  expect(screen.getAllByRole("combobox")).toHaveLength(2);
  expect(screen.getByLabelText("Left branch")).toBeInstanceOf(HTMLSelectElement);
  expect(screen.getByLabelText("Right branch")).toBeInstanceOf(HTMLSelectElement);
});

test("previews a semantic comparison before opening a proof review", async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async (command: WorkspaceCommand): Promise<WorkspaceResult> => {
    if (command.kind === "reset-demo") return { ok: true, view: projectView };
    if (command.kind === "compare") {
      return {
        ok: true,
        view: {
          kind: "compare",
          projectId: projectView.projectId,
          baseRevisionId: command.baseRevisionId,
          targetRevisionId: command.targetRevisionId,
          diff: analyze(false).rightDiff,
        },
      };
    }
    return { ok: true, view: reviewView(false) };
  });
  render(<App workspace={{ execute }} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  await user.click(screen.getByRole("button", { name: "Compare branches" }));

  expect(screen.getByRole("heading", { name: "checkout → reporting" })).toBeVisible();
  expect(screen.getByText("Added")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Continue to merge review" }));
  expect(screen.getByRole("heading", { name: "checkout + reporting" })).toBeVisible();
});

test("creates one named result branch and shows its canonical SQL", async () => {
  const user = userEvent.setup();
  const { workspace, commands } = reviewerWorkspace();
  render(<App workspace={workspace} />);
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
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
