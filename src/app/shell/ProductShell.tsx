import type { ReactNode } from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import { AppHeader, type SaveState } from "../AppHeader";

export type ProductSurface = "home" | "workbench" | "merge-request" | "supporting";

export function surfaceForView(view: WorkspaceView | null): ProductSurface {
  if (view?.kind === "project-home") return "home";
  if (view?.kind === "workbench") return "workbench";
  if (view?.kind === "merge-request") return "merge-request";
  return "supporting";
}

interface ProductShellProps {
  readonly projectName: string | null;
  readonly defaultTargetBranchName: string | null;
  readonly saveState: SaveState;
  readonly surface: ProductSurface;
  readonly announcement: string;
  readonly onImport?: () => void;
  readonly onNewBranch?: () => void;
  readonly onOpenProject?: () => void;
  readonly children: ReactNode;
}

export function ProductShell({
  projectName,
  defaultTargetBranchName,
  saveState,
  surface,
  announcement,
  onImport,
  onNewBranch,
  onOpenProject,
  children,
}: ProductShellProps) {
  const projectOpen = projectName !== null && projectName.length > 0;
  return (
    <>
      <AppHeader
        projectName={projectName}
        defaultTargetBranchName={defaultTargetBranchName}
        saveState={saveState}
        {...(projectOpen && onImport ? { onImport } : {})}
        {...(projectOpen && onNewBranch ? { onNewBranch } : {})}
        {...(projectOpen && onOpenProject ? { onOpenProject } : {})}
      />
      <main
        className={
          surface === "workbench"
            ? "app-main workbench-main min-h-dvh"
            : "app-main min-h-dvh px-4 py-10 sm:px-8 sm:py-14 lg:px-12"
        }
        data-surface={surface}
      >
        {children}
        <div aria-live="polite" className="sr-only">
          {announcement}
        </div>
      </main>
    </>
  );
}
