interface AppHeaderProps {
  readonly projectLabel: string | null;
}

export function AppHeader({ projectLabel }: AppHeaderProps) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="app-wordmark">
          <span className="app-mark" aria-hidden="true">D</span>
          <span>Doppler</span>
        </div>
        <nav className="app-context" aria-label="Workspace context">
          {projectLabel ? (
            <>
              <span aria-hidden="true">/</span>
              <span className="app-project">{projectLabel}</span>
            </>
          ) : null}
          <span className="local-status">
            <span className="local-status-dot" aria-hidden="true" />
            Local workspace
          </span>
        </nav>
      </div>
    </header>
  );
}
