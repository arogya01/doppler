import type { WorkspaceProblem, WorkspaceView } from "../project-workspace/commands";

function problemMessage(problem: WorkspaceProblem): string[] {
  if (problem.kind === "sql-import-failed") {
    return problem.problems.flatMap((detail) => {
      if (detail.kind === "sql-syntax") return [`${detail.message} at character ${detail.position}.`];
      if (detail.kind === "unsupported-construct") return [`${detail.construct} is not supported. Path: ${detail.path}.`];
      return ["The imported schema did not pass semantic validation."];
    });
  }
  if (problem.kind === "persistence-problem") return [`Local storage failed during ${problem.operation}: ${problem.reason}.`];
  if (problem.kind === "stale-or-duplicate-resolution") return ["This review changed while you were working. Reload the pinned review before choosing again."];
  if (problem.kind === "project-import-failed") return ["That project backup could not be restored."];
  if (problem.kind === "object-id-factory-unavailable") return ["This workspace cannot allocate stable schema identities yet."];
  if (problem.kind === "object-id-factory-failed") return ["Stable schema identity allocation failed. No project was created."];
  if (problem.kind === "semantic-calculation-failed" || problem.kind === "invalid-merge-result") return ["The proposed schema did not pass semantic validation."];
  if (problem.kind === "schema-rendering-failed" || problem.kind === "migration-rendering-failed") return ["PostgreSQL output could not be rendered safely."];
  return [`${problem.kind.replaceAll("-", " ")}.`];
}

export function ProblemPanel({ problems, view, pending, onRetry, onReloadProposal, onExportProject, onResetDemo }: { readonly problems: readonly WorkspaceProblem[]; readonly view: WorkspaceView | null; readonly pending: boolean; readonly onRetry: (() => void) | null; readonly onReloadProposal: (() => void) | null; readonly onExportProject: (() => void) | null; readonly onResetDemo: () => void }) {
  if (problems.length === 0) return null;
  const isPersistence = problems.some(({ kind }) => kind === "persistence-problem");
  const isStale = problems.some(({ kind }) => kind === "stale-or-duplicate-resolution");
  return (
    <aside role="alert" aria-labelledby="problem-heading" className="mx-auto mb-8 w-full max-w-5xl rounded-xl border border-red-200 bg-red-50 p-5 text-red-950">
      <h2 id="problem-heading" className="text-balance text-lg font-semibold">This action needs attention</h2>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-pretty text-sm">{problems.flatMap(problemMessage).map((message) => <li key={message}>{message}</li>)}</ul>
      <div className="mt-4 flex flex-wrap gap-3">
        {isStale && onReloadProposal ? <button type="button" className="secondary-button" onClick={onReloadProposal} disabled={pending}>Reload pinned review</button> : null}
        {isPersistence && onRetry ? <button type="button" className="secondary-button" onClick={onRetry} disabled={pending}>Retry action</button> : null}
        {isPersistence && onExportProject ? <button type="button" className="secondary-button" onClick={onExportProject} disabled={pending}>Export project backup</button> : null}
        {isPersistence && !view ? <button type="button" className="secondary-button" onClick={onResetDemo} disabled={pending}>Reset to demo</button> : null}
      </div>
    </aside>
  );
}
