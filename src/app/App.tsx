import { useState } from "react";
import type { ProjectWorkspace } from "../project-workspace/commands";
import {
  branchId,
  projectId,
  proposalId,
  revisionId,
  type BranchId,
} from "../semantic-engine/ids";
import { BranchesView } from "./branches/BranchesView";
import { CompareView } from "./compare/CompareView";
import { ExportView } from "./export/ExportView";
import { ImportView } from "./import/ImportView";
import { MergeReviewView } from "./merge-review/MergeReviewView";
import { ProblemPanel } from "./ProblemPanel";
import { useWorkspace } from "./use-workspace";

export interface WorkspaceRuntime {
  readonly now: () => string;
  readonly proposalId: () => ReturnType<typeof proposalId>;
  readonly resultBranchId: () => ReturnType<typeof branchId>;
  readonly resultRevisionId: () => ReturnType<typeof revisionId>;
  readonly importProjectId: () => ReturnType<typeof projectId>;
  readonly importRevisionId: () => ReturnType<typeof revisionId>;
  readonly importBranchId: () => ReturnType<typeof branchId>;
}

const defaultRuntime: WorkspaceRuntime = {
  now: () => new Date().toISOString(),
  proposalId: () => proposalId("proposal_ui_review"),
  resultBranchId: () => branchId("branch_ui_merge_result"),
  resultRevisionId: () => revisionId("revision_ui_merge_result"),
  importProjectId: () => projectId("project_ui_import"),
  importRevisionId: () => revisionId("revision_ui_import"),
  importBranchId: () => branchId("branch_ui_import"),
};

interface AppProps {
  readonly workspace?: ProjectWorkspace;
  readonly runtime?: WorkspaceRuntime;
}

interface ComparisonPair {
  readonly leftId: BranchId;
  readonly rightId: BranchId;
  readonly leftName: string;
  readonly rightName: string;
}

export function App({ workspace, runtime = defaultRuntime }: AppProps) {
  const state = useWorkspace(workspace);
  const view = state.view;
  const [comparisonPair, setComparisonPair] =
    useState<ComparisonPair | null>(null);
  const projectIdForRecovery =
    view && "projectId" in view ? view.projectId : null;
  const reviewForRecovery = view?.kind === "review" ? view : null;

  return (
    <main className="min-h-dvh bg-stone-50 px-4 py-10 text-slate-950 sm:px-8 sm:py-14 lg:px-12">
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

      {view?.kind === "project" ? (
        <BranchesView
          view={view}
          pending={state.pending}
          onReview={(leftBranchId, rightBranchId) =>
            void state.run({
              kind: "analyze-merge",
              projectId: view.projectId,
              proposalId: runtime.proposalId(),
              leftBranchId,
              rightBranchId,
              updatedAt: runtime.now(),
            })
          }
          onCompare={(leftId, rightId, leftName, rightName) => {
            setComparisonPair({ leftId, rightId, leftName, rightName });
            const left = view.branches.find(({ id }) => id === leftId)!;
            const right = view.branches.find(({ id }) => id === rightId)!;
            void state.run({
              kind: "compare",
              projectId: view.projectId,
              baseRevisionId: left.headRevisionId,
              targetRevisionId: right.headRevisionId,
            });
          }}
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
        />
      ) : null}

      {view?.kind === "compare" && comparisonPair ? (
        <CompareView
          view={view}
          leftName={comparisonPair.leftName}
          rightName={comparisonPair.rightName}
          onReview={() =>
            void state.run({
              kind: "analyze-merge",
              projectId: view.projectId,
              proposalId: runtime.proposalId(),
              leftBranchId: comparisonPair.leftId,
              rightBranchId: comparisonPair.rightId,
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

      {view?.kind === "export" ? <ExportView view={view} /> : null}
      <div aria-live="polite" className="sr-only">
        {state.announcement}
      </div>
    </main>
  );
}
