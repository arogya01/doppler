import { useEffect, useState } from "react";
import type { ProjectWorkspace, WorkspaceView } from "../project-workspace/commands";
import type { BranchId, RevisionId } from "../semantic-engine";
import { CompareView } from "./compare/CompareView";
import { ExportView } from "./export/ExportView";
import { ImportView } from "./import/ImportView";
import { MergeRequestView } from "./merge-request/MergeRequestView";
import { ProblemPanel } from "./ProblemPanel";
import { FatalRecovery } from "./ErrorBoundary";
import { ProjectListView } from "./projects/ProjectListView";
import { ProjectHomeView } from "./project-home/ProjectHomeView";
import type { SaveState } from "./AppHeader";
import { createBrowserRuntime, type WorkspaceRuntime } from "./runtime";
import { ProductShell } from "./shell/ProductShell";
import { surfaceForView } from "./shell/product-surface";
import { useWorkspace } from "./use-workspace";
import { WorkbenchView } from "./workbench/WorkbenchView";
import "./styles.css";

type ProjectHome = Extract<WorkspaceView, { kind: "project-home" }>;

function projectNameFor(
  view: WorkspaceView | null,
  remembered: ProjectHome | null,
): string | null {
  if (view?.kind === "project-home") return view.name;
  if (view?.kind === "workbench") return view.projectName;
  return remembered?.name ?? null;
}

function defaultTargetBranchNameFor(
  view: WorkspaceView | null,
  remembered: ProjectHome | null,
): string | null {
  if (view?.kind === "workbench") return view.defaultTargetBranchName;
  if (view?.kind === "project-home") return view.defaultTargetBranchName;
  return remembered?.defaultTargetBranchName ?? null;
}

function defaultCompareEndpoints(
  view: ProjectHome,
): readonly [BranchId, BranchId] | null {
  const others = view.branches.filter(
    (branch) => branch.id !== view.defaultTargetBranchId,
  );
  const pool = others.length >= 2 ? others : view.branches;
  const first = pool[0];
  const second = pool[1];
  if (!first || !second) return null;
  return [first.id, second.id];
}

function NewBranchDialog({
  open,
  pending,
  branches,
  defaultBranchId,
  onClose,
  onCreate,
}: {
  readonly open: boolean;
  readonly pending: boolean;
  readonly branches: ProjectHome["branches"];
  readonly defaultBranchId: BranchId | null;
  readonly onClose: () => void;
  readonly onCreate: (name: string, fromRevisionId: RevisionId) => void;
}) {
  const [name, setName] = useState("");
  const fallbackId = branches[0]?.id ?? "";
  const [fromBranchId, setFromBranchId] = useState<BranchId | "">(
    defaultBranchId ?? fallbackId,
  );
  const source =
    branches.find((branch) => branch.id === fromBranchId) ??
    branches.find((branch) => branch.id === defaultBranchId) ??
    branches[0];
  if (!open) return null;
  return (
    <dialog
      className="new-branch-dialog"
      open
      aria-labelledby="new-branch-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && source) {
            onCreate(name.trim(), source.headRevisionId);
            setName("");
            onClose();
          }
        }}
      >
        <h2 id="new-branch-title" className="section-title">
          New branch
        </h2>
        <label className="field-label mt-4 grid gap-2">
          Branch name
          <input
            className="field"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field-label mt-4 grid gap-2">
          Starting branch
          <select
            className="field"
            value={source?.id ?? ""}
            onChange={(event) => setFromBranchId(event.target.value as BranchId)}
          >
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-5 flex gap-3">
          <button
            type="submit"
            className="primary-button"
            disabled={pending || !name.trim() || !source}
          >
            Create branch
          </button>
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

const defaultRuntime = createBrowserRuntime();

interface AppProps {
  readonly workspace?: ProjectWorkspace;
  readonly runtime?: WorkspaceRuntime;
}

export function App({ workspace, runtime = defaultRuntime }: AppProps) {
  const state = useWorkspace(workspace);
  const view = state.view;
  const [rememberedHome, setRememberedHome] = useState<ProjectHome | null>(null);
  useEffect(() => {
    if (view?.kind === "project-home") setRememberedHome(view);
  }, [view]);
  const home = view?.kind === "project-home" ? view : rememberedHome;
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const projectIdForRecovery =
    (view && "projectId" in view ? view.projectId : null) ??
    rememberedHome?.projectId ??
    null;
  const reviewForRecovery = view?.kind === "merge-request" ? view : null;
  const saveState: SaveState = state.pending
    ? "saving"
    : state.problems.some((problem) => problem.kind === "persistence-problem")
      ? "offline"
      : "saved";
  const shell = {
    projectName: projectNameFor(view, rememberedHome),
    defaultTargetBranchName: defaultTargetBranchNameFor(
      view,
      rememberedHome,
    ),
    saveState,
    surface: surfaceForView(view),
    announcement: state.announcement,
    onImport: state.resetView,
    ...(home ? { onNewBranch: () => setNewBranchOpen(true) } : {}),
    ...(projectIdForRecovery
      ? {
          onOpenProject: () =>
            void state.run({
              kind: "open-project",
              projectId: projectIdForRecovery,
            }),
        }
      : {}),
  };

  function createBranch(name: string, fromRevisionId: RevisionId) {
    if (!home) return;
    void state.run({
      kind: "create-branch",
      projectId: home.projectId,
      branchId: runtime.branchId(),
      branchName: name,
      fromRevisionId,
      updatedAt: runtime.now(),
    });
  }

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

      {view?.kind === "workbench" ? (
        <WorkbenchView
          view={view}
          pending={state.pending}
          creatingRevision={
            state.pending && state.lastCommand?.kind === "create-revision"
          }
          onSaveWorkingBuffer={async (input) => {
            const result = await state.run({
              kind: "save-working-buffer",
              projectId: view.projectId,
              branchId: view.branchId,
              sql: input.sql,
              identityDecisions: input.identityDecisions,
              editorSelection: input.editorSelection,
              paneLayout: input.paneLayout,
              updatedAt: runtime.now(),
            });
            return result?.ok === true;
          }}
          onCreateRevision={(message) => {
            const timestamp = runtime.now();
            void state.run({
              kind: "create-revision",
              projectId: view.projectId,
              branchId: view.branchId,
              revisionId: runtime.revisionId(),
              message,
              createdAt: timestamp,
              updatedAt: timestamp,
            });
          }}
          onOpenWorkbench={(branchId) =>
            void state.run({
              kind: "open-workbench",
              projectId: view.projectId,
              branchId,
            })
          }
          onApplySchemaAction={(operation) =>
            void state.run({
              kind: "apply-schema-action",
              projectId: view.projectId,
              branchId: view.branchId,
              operation,
              updatedAt: runtime.now(),
            })
          }
          onOpenMergeRequest={(targetBranchId) => {
            const target = view.branches.find((branch) => branch.id === targetBranchId);
            void state.run({
              kind: "open-merge-request",
              projectId: view.projectId,
              proposalId: runtime.proposalId(),
              sourceBranchId: view.branchId,
              targetBranchId,
              title: `${view.branchName} -> ${target?.name ?? "target"}`,
              updatedAt: runtime.now(),
            });
          }}
          onExportSchema={(revisionId) =>
            void state.run({
              kind: "prepare-schema-export",
              projectId: view.projectId,
              revisionId,
            })
          }
          onExportMigration={(fromRevisionId, toRevisionId) =>
            void state.run({
              kind: "prepare-migration-export",
              projectId: view.projectId,
              fromRevisionId,
              toRevisionId,
            })
          }
          onResolveIdentityQuestion={(decision) =>
            void state.run({
              kind: "resolve-identity-question",
              projectId: view.projectId,
              branchId: view.branchId,
              decision,
              updatedAt: runtime.now(),
            })
          }
          onDiscardWorkingBuffer={() =>
            void state.run({
              kind: "discard-working-buffer",
              projectId: view.projectId,
              branchId: view.branchId,
            })
          }
          onBranchFromWorkingBuffer={(name) =>
            void state.run({
              kind: "branch-from-working-buffer",
              projectId: view.projectId,
              branchId: view.branchId,
              newBranchId: runtime.branchId(),
              newBranchName: name,
              updatedAt: runtime.now(),
            })
          }
          nextObjectId={() => runtime.objectId()}
        />
      ) : null}

      {view?.kind === "project-home" ? (
        <ProjectHomeView
          view={view}
          pending={state.pending}
          onOpenWorkbench={(branchId) =>
            void state.run({
              kind: "open-workbench",
              projectId: view.projectId,
              branchId,
            })
          }
          onCreateBranch={() => setNewBranchOpen(true)}
          onCompareBranches={() => {
            const endpoints = defaultCompareEndpoints(view);
            if (!endpoints) return;
            void state.run({
              kind: "compare-branches",
              projectId: view.projectId,
              firstBranchId: endpoints[0],
              secondBranchId: endpoints[1],
            });
          }}
          onOpenMergeRequest={(proposalId) =>
            void state.run({
              kind: "open-proposal",
              projectId: view.projectId,
              proposalId,
            })
          }
          onExportProject={() =>
            void state.run({
              kind: "export-project-json",
              projectId: view.projectId,
            })
          }
          onExportSchema={(revisionId) =>
            void state.run({
              kind: "prepare-schema-export",
              projectId: view.projectId,
              revisionId,
            })
          }
          onExportMigration={(fromRevisionId, toRevisionId) =>
            void state.run({
              kind: "prepare-migration-export",
              projectId: view.projectId,
              fromRevisionId,
              toRevisionId,
            })
          }
        />
      ) : null}

      {view?.kind === "branch-comparison" ? (
        <CompareView
          view={view}
          pending={state.pending}
          onChangeEndpoints={(firstBranchId, secondBranchId) =>
            void state.run({
              kind: "compare-branches",
              projectId: view.projectId,
              firstBranchId,
              secondBranchId,
            })
          }
          onOpenMergeRequest={(sourceBranchId, targetBranchId) => {
            const source = view.branches.find((branch) => branch.id === sourceBranchId);
            const target = view.branches.find((branch) => branch.id === targetBranchId);
            void state.run({
              kind: "open-merge-request",
              projectId: view.projectId,
              proposalId: runtime.proposalId(),
              sourceBranchId,
              targetBranchId,
              title: `${source?.name ?? "source"} -> ${target?.name ?? "target"}`,
              updatedAt: runtime.now(),
            });
          }}
        />
      ) : null}

      {view?.kind === "merge-request" ? (
        <MergeRequestView
          view={view}
          pending={state.pending}
          pendingKind={state.pending ? state.lastCommand?.kind ?? null : null}
          onResolve={(resolution) =>
            void state.run({
              kind: "resolve-conflict",
              projectId: view.projectId,
              proposalId: view.proposalId,
              resolution,
              updatedAt: runtime.now(),
            })
          }
          onRefresh={() =>
            void state.run({
              kind: "refresh-proposal",
              projectId: view.projectId,
              proposalId: view.proposalId,
              updatedAt: runtime.now(),
            })
          }
          onFinalize={(message) => {
            const timestamp = runtime.now();
            void state.run({
              kind: "finalize-merge",
              projectId: view.projectId,
              proposalId: view.proposalId,
              revisionId: runtime.resultRevisionId(),
              message,
              createdAt: timestamp,
              updatedAt: timestamp,
            });
          }}
          onExportSchema={(revisionId) =>
            void state.run({
              kind: "prepare-schema-export",
              projectId: view.projectId,
              revisionId,
            })
          }
          onExportMigration={(fromRevisionId, toRevisionId) =>
            void state.run({
              kind: "prepare-migration-export",
              projectId: view.projectId,
              fromRevisionId,
              toRevisionId,
            })
          }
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

      <NewBranchDialog
        open={newBranchOpen}
        pending={state.pending}
        branches={home?.branches ?? []}
        defaultBranchId={home?.defaultTargetBranchId ?? null}
        onClose={() => setNewBranchOpen(false)}
        onCreate={createBranch}
      />
    </ProductShell>
  );
}
