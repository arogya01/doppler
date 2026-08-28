import type { ProjectWorkspace } from "../project-workspace/commands";
import { AppHeader } from "./AppHeader";
import { BranchesView } from "./branches/BranchesView";
import { CompareView } from "./compare/CompareView";
import { ExportView } from "./export/ExportView";
import { ImportView } from "./import/ImportView";
import { MergeReviewView } from "./merge-review/MergeReviewView";
import { ProblemPanel } from "./ProblemPanel";
import { FatalRecovery } from "./ErrorBoundary";
import { ProjectListView } from "./projects/ProjectListView";
import { createBrowserRuntime, type WorkspaceRuntime } from "./runtime";
import { useWorkspace } from "./use-workspace";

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
  const projectLabel = view?.kind === "project"
    ? view.name
    : view && "projectId" in view
      ? view.projectId
      : null;

  if (state.fatal) {
    return (
      <>
        <AppHeader projectLabel={projectLabel} />
        <main className="app-main min-h-dvh px-4 py-16 sm:px-8">
          <FatalRecovery diagnostic={state.fatal} />
        </main>
      </>
    );
  }

  return (
    <>
      <AppHeader projectLabel={projectLabel} />
      <main className="app-main min-h-dvh px-4 py-10 sm:px-8 sm:py-14 lg:px-12">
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
            const timestamp = runtime.now();
            void state.run({
              kind: "apply-operation",
              projectId: view.projectId,
              branchId,
              operation,
              revisionId: runtime.revisionId(),
              createdAt: timestamp,
              updatedAt: timestamp,
            });
          }}
          onCompare={(leftBranchId, rightBranchId) =>
            void state.run({
              kind: "compare-branches",
              projectId: view.projectId,
              leftBranchId,
              rightBranchId,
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
          onReview={() =>
            void state.run({
              kind: "analyze-merge",
              projectId: view.projectId,
              proposalId: runtime.proposalId(),
              leftBranchId: view.leftBranchId,
              rightBranchId: view.rightBranchId,
              updatedAt: runtime.now(),
            })
          }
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
          onFinalize={(resultBranchName) => {
            const timestamp = runtime.now();
            void state.run({
              kind: "finalize-merge",
              projectId: view.projectId,
              proposalId: view.proposalId,
              resultBranchId: runtime.resultBranchId(),
              resultBranchName,
              revisionId: runtime.resultRevisionId(),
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
      <div aria-live="polite" className="sr-only">
        {state.announcement}
      </div>
      </main>
    </>
  );
}
