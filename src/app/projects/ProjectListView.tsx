import type { WorkspaceView } from "../../project-workspace/commands";

type ProjectList = Extract<WorkspaceView, { kind: "project-list" }>;

export function ProjectListView({
  view,
  pending,
  onOpen,
  onImport,
}: {
  readonly view: ProjectList;
  readonly pending: boolean;
  readonly onOpen: (projectId: ProjectList["projects"][number]["id"]) => void;
  readonly onImport: () => void;
}) {
  return (
    <section
      aria-labelledby="projects-heading"
      className="page-view page-view-narrow"
    >
      <div className="page-band">
        <p className="page-eyebrow">Local workspace</p>
        <h1 id="projects-heading" className="page-title">
          Saved projects
        </h1>
        <p className="page-subtitle">
          Everything here lives in this browser profile. Nothing was uploaded to
          open it, and nothing is uploaded to keep it.
        </p>
      </div>
      {view.projects.length === 0 ? (
        <div className="surface-card surface-card-pad">
          <p className="card-label">Nothing saved yet</p>
          <p className="muted-copy mt-3 text-pretty text-sm">
            No projects are saved in this browser yet.
          </p>
          <button type="button" className="primary-button mt-5" onClick={onImport} disabled={pending}>
            Import your first schema
          </button>
        </div>
      ) : (
        <>
          <ul className="data-list">
            {view.projects.map((project) => (
              <li
                key={project.id}
                className="data-row flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <h2 className="section-title">
                    {project.name}
                  </h2>
                  <p className="muted-copy mt-1 text-pretty text-xs">
                    Updated {project.updatedAt}
                  </p>
                </div>
                <button
                  type="button"
                  className="secondary-button shrink-0"
                  disabled={pending}
                  onClick={() => onOpen(project.id)}
                >
                  Open {project.name}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="secondary-button mt-6" onClick={onImport} disabled={pending}>
            Import another schema
          </button>
        </>
      )}
    </section>
  );
}
