import type { ReactNode } from "react";
import { AppHeader, type SaveState } from "../AppHeader";
import type { ProductSurface } from "./product-surface";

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
    <div
      className={
        surface === "workbench"
          ? "product-shell product-shell-workbench"
          : "product-shell"
      }
    >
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
            ? "app-main workbench-main"
            : surface === "landing"
              ? "app-main landing-main min-h-dvh"
              : "app-main min-h-dvh px-4 py-10 sm:px-8 sm:py-14 lg:px-12"
        }
        data-surface={surface}
      >
        {children}
        <div aria-live="polite" className="sr-only">
          {announcement}
        </div>
      </main>
    </div>
  );
}
