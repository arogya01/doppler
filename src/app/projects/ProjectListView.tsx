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
      <p className="page-eyebrow">
        Local workspace
      </p>
      <h1
        id="projects-heading"
        className="page-title"
      >
        Saved projects
      </h1>
      {view.projects.length === 0 ? (
        <div className="mt-8 border-y border-neutral-200 py-8">
          <p className="muted-copy text-pretty text-sm">
            No projects are saved in this browser yet.
          </p>
          <button type="button" className="primary-button mt-5" onClick={onImport} disabled={pending}>
            Import your first schema
          </button>
        </div>
      ) : (
        <>
          <ul className="geist-panel mt-8 divide-y divide-neutral-200 px-5">
            {view.projects.map((project) => (
              <li
                key={project.id}
                className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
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
