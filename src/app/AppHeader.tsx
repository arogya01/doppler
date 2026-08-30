export type SaveState = "saved" | "saving" | "offline";

const saveLabels: Record<SaveState, string> = {
  saved: "Saved locally",
  saving: "Saving",
  offline: "Offline",
};

interface AppHeaderProps {
  readonly projectName: string | null;
  readonly defaultTargetBranchName: string | null;
  readonly saveState: SaveState;
  readonly onImport?: () => void;
  readonly onNewBranch?: () => void;
  readonly onOpenProject?: () => void;
}

export function AppHeader({
  projectName,
  defaultTargetBranchName,
  saveState,
  onImport,
  onNewBranch,
  onOpenProject,
}: AppHeaderProps) {
  const projectOpen = projectName !== null && projectName.length > 0;
  return (
    <header className="app-header" aria-label="Product header">
      <div className="app-header-inner">
        <div className="app-wordmark">
          <span className="app-mark" aria-hidden="true">
            D
          </span>
          <span>Doppler</span>
        </div>
        <nav className="app-context" aria-label="Workspace context">
          {projectOpen ? (
            <>
              <span aria-hidden="true">/</span>
              {onOpenProject ? (
                <button type="button" className="app-project" onClick={onOpenProject}>
                  {projectName}
                </button>
              ) : (
                <span className="app-project">{projectName}</span>
              )}
              {defaultTargetBranchName ? (
                <span className="app-target">
                  Default target{" "}
                  <span className="font-mono">{defaultTargetBranchName}</span>
                </span>
              ) : null}
            </>
          ) : null}
          <span className="status-pill dense-row local-status">
            <span className="local-status-dot" aria-hidden="true" />
            {saveLabels[saveState]}
          </span>
        </nav>
        {projectOpen ? (
          <div className="app-header-actions">
            <button type="button" className="secondary-button" onClick={onImport}>
              Import
            </button>
            <button type="button" className="primary-button" onClick={onNewBranch}>
              New branch
            </button>
          </div>
        ) : null}
      </div>
    </header>
  );
}
