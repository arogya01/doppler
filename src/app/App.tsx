import type { ProjectWorkspace, WorkspaceView } from "../project-workspace/commands";
import { BranchesView } from "./branches/BranchesView";
import { CompareView } from "./compare/CompareView";
import { ExportView } from "./export/ExportView";
import { ImportView } from "./import/ImportView";
import { MergeReviewView } from "./merge-review/MergeReviewView";
import { ProblemPanel } from "./ProblemPanel";
import { FatalRecovery } from "./ErrorBoundary";
import { ProjectListView } from "./projects/ProjectListView";
import type { SaveState } from "./AppHeader";
import { createBrowserRuntime, type WorkspaceRuntime } from "./runtime";
import {
  ProductShell,
  surfaceForView,
  WorkbenchFrame,
} from "./shell/ProductShell";
import { useWorkspace } from "./use-workspace";
import "./styles.css";

function projectNameFor(view: WorkspaceView | null): string | null {
  if (view?.kind === "project") return view.name;
  if (view?.kind === "workbench") return view.projectName;
  return null;
}

function defaultTargetBranchNameFor(view: WorkspaceView | null): string | null {
  if (view?.kind === "workbench") return view.defaultTargetBranchName;
  if (view?.kind === "project") {
    return (
      view.branches.find((branch) => branch.name === "main")?.name ??
      view.branches[0]?.name ??
      null
    );
  }
  return null;
}

const defaultRuntime = createBrowserRuntime();

interface AppProps {
  readonly workspace?: ProjectWorkspace;
  readonly runtime?: WorkspaceRuntime;
}

export function App({ workspace, runtime = defaultRuntime }: AppProps) {
  const state = useWorkspace(workspace);
  const view = state.view;
  const projectIdForRecovery =
    view && "projectId" in view ? view.projectId : null;
  const reviewForRecovery = view?.kind === "review" ? view : null;
  const saveState: SaveState = state.pending
    ? "saving"
    : state.problems.some((problem) => problem.kind === "persistence-problem")
      ? "offline"
      : "saved";
  const shell = {
    projectName: projectNameFor(view),
    defaultTargetBranchName: defaultTargetBranchNameFor(view),
    saveState,
    surface: surfaceForView(view),
    announcement: state.announcement,
    onImport: state.resetView,
  };

  if (state.fatal) {
    return (
      <ProductShell {...shell} surface="supporting">
        <FatalRecovery diagnostic={state.fatal} />
      </ProductShell>
    );
  }

  return (
    <ProductShell {...shell}>
      <ProblemPanel
        problems={state.problems}
        view={view}
        pending={state.pending}
        onRetry={state.retry}
        onReloadProposal={
          reviewForRecovery
            ? () =>
                void state.run({
                  kind: "open-proposal",
                  projectId: reviewForRecovery.projectId,
                  proposalId: reviewForRecovery.proposalId,
                })
            : null
        }
        onExportProject={
          projectIdForRecovery
            ? () =>
                void state.run({
                  kind: "export-project-json",
                  projectId: projectIdForRecovery,
                })
            : null
        }
        onResetDemo={() => void state.run({ kind: "reset-demo" })}
      />

      {!view ? (
        <ImportView
          pending={state.pending}
          onLoadDemo={() => void state.run({ kind: "reset-demo" })}
          onListProjects={() => void state.run({ kind: "list-projects" })}
          onImportProject={(json) =>
            void state.run({ kind: "import-project-json", json })
          }
          onImportSql={({ projectName, branchName, sql }) => {
            const timestamp = runtime.now();
            void state.run({
              kind: "import-sql",
              projectId: runtime.importProjectId(),
              projectName,
              sql,
              revisionId: runtime.importRevisionId(),
              branchId: runtime.importBranchId(),
              branchName,
              createdAt: timestamp,
              updatedAt: timestamp,
            });
          }}
        />
      ) : null}

      {view?.kind === "project-list" ? (
        <ProjectListView
          view={view}
          pending={state.pending}
          onOpen={(selectedProjectId) =>
            void state.run({
              kind: "open-project",
              projectId: selectedProjectId,
            })
          }
          onImport={state.resetView}
        />
      ) : null}

      {view?.kind === "workbench" ? <WorkbenchFrame view={view} /> : null}

      {view?.kind === "project" ? (
        <BranchesView
          view={view}
          pending={state.pending}
          onCreateBranch={(branchName, fromRevisionId) =>
            void state.run({
              kind: "create-branch",
              projectId: view.projectId,
              branchId: runtime.branchId(),
              branchName,
              fromRevisionId,
              updatedAt: runtime.now(),
            })
          }
          onApplyOperation={(branchId, operation) => {
            void state.run({
              kind: "apply-schema-action",
              projectId: view.projectId,
              branchId,
              operation,
              updatedAt: runtime.now(),
            });
          }}
          onCompare={(firstBranchId, secondBranchId) =>
            void state.run({
              kind: "compare-branches",
              projectId: view.projectId,
              firstBranchId,
              secondBranchId,
            })
          }
          onOpenProposal={(proposal) =>
            void state.run({
              kind: "open-proposal",
              projectId: view.projectId,
              proposalId: proposal.id,
            })
          }
          onExportProject={() =>
            void state.run({
              kind: "export-project-json",
              projectId: view.projectId,
            })
          }
          onExportSchema={(proposal) =>
            void state.run({
              kind: "prepare-schema-export",
              projectId: view.projectId,
              revisionId: proposal.finalizedRevisionId,
            })
          }
          onExportMigration={(proposal, fromRevisionId) =>
            void state.run({
              kind: "prepare-migration-export",
              projectId: view.projectId,
              fromRevisionId,
              toRevisionId: proposal.finalizedRevisionId,
            })
          }
        />
      ) : null}

      {view?.kind === "branch-comparison" ? (
        <CompareView
          view={view}
          pending={state.pending}
        />
      ) : null}

      {view?.kind === "review" ? (
        <MergeReviewView
          view={view}
          pending={state.pending}
          onResolve={(resolution) =>
            void state.run({
              kind: "resolve-conflict",
              projectId: view.projectId,
              proposalId: view.proposalId,
              resolution,
              updatedAt: runtime.now(),
            })
          }
          onFinalize={() => {
            const timestamp = runtime.now();
            void state.run({
              kind: "finalize-merge",
              projectId: view.projectId,
              proposalId: view.proposalId,
              revisionId: runtime.resultRevisionId(),
              message: `Merge ${view.sourceBranchName} into ${view.targetBranchName}`,
              createdAt: timestamp,
              updatedAt: timestamp,
            });
          }}
        />
      ) : null}

      {view?.kind === "export" ? (
        <ExportView
          view={view}
          pending={state.pending}
          onBack={() =>
            void state.run({ kind: "open-project", projectId: view.projectId })
          }
        />
      ) : null}
    </ProductShell>
  );
}
