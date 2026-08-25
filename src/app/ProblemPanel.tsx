import type { WorkspaceProblem, WorkspaceView } from "../project-workspace/commands";

interface StructuredDetail {
  readonly code: string;
  readonly facts: readonly string[];
}

interface KeyedStructuredDetail extends StructuredDetail {
  readonly key: string;
}

function ownValue(record: Readonly<Record<string, unknown>>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

function structuredDetail(value: unknown): StructuredDetail | null {
  if (value === null || typeof value !== "object") return null;
  const record = value as Readonly<Record<string, unknown>>;
  const kind = ownValue(record, "kind");
  if (typeof kind !== "string") return null;
  const facts: string[] = [];
  for (const field of ["reason", "rule", "objectId", "dependencyId", "referencedId", "conflictId", "proposalId", "revisionId", "branchId"] as const) {
    const fieldValue = ownValue(record, field);
    if (typeof fieldValue === "string") facts.push(`${field}: ${fieldValue}`);
  }
  for (const field of ["objectIds", "conflictIds", "path"] as const) {
    const fieldValue = ownValue(record, field);
    if (Array.isArray(fieldValue)) {
      facts.push(`${field}: ${fieldValue.map(String).join(" → ")}`);
    }
  }
  return { code: kind, facts };
}

function structuredDetails(problem: WorkspaceProblem): readonly StructuredDetail[] {
  const top = structuredDetail(problem);
  const record = problem as unknown as Readonly<Record<string, unknown>>;
  const nested = ownValue(record, "problems");
  return [
    ...(top ? [top] : []),
    ...(Array.isArray(nested)
      ? nested.flatMap((entry) => {
          const detail = structuredDetail(entry);
          return detail ? [detail] : [];
        })
      : []),
  ];
}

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
  const messages: string[] = [];
  const details: KeyedStructuredDetail[] = [];
  const detailOccurrences = new Map<string, number>();
  for (const problem of problems) {
    messages.push(...problemMessage(problem));
    for (const detail of structuredDetails(problem)) {
      const contentKey = `${problem.kind}:${detail.code}:${detail.facts.join("|")}`;
      const occurrence = detailOccurrences.get(contentKey) ?? 0;
      detailOccurrences.set(contentKey, occurrence + 1);
      details.push({ ...detail, key: `${contentKey}:${occurrence}` });
    }
  }
  return (
    <aside role="alert" aria-labelledby="problem-heading" className="mx-auto mb-8 w-full max-w-5xl rounded-xl border border-red-200 bg-red-50 p-5 text-red-950">
      <h2 id="problem-heading" className="text-balance text-lg font-semibold">This action needs attention</h2>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-pretty text-sm">{messages.map((message) => <li key={message}>{message}</li>)}</ul>
      <ul className="mt-4 space-y-3 border-t border-red-200 pt-4 text-sm">
        {details.map((detail) => (
          <li key={detail.key}>
            <code className="font-semibold">{detail.code}</code>
            {detail.facts.length > 0 ? (
              <ul className="mt-1 space-y-1 text-pretty text-red-900">
                {detail.facts.map((fact) => <li key={fact}>{fact}</li>)}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-3">
        {isStale && onReloadProposal ? <button type="button" className="secondary-button" onClick={onReloadProposal} disabled={pending}>Reload pinned review</button> : null}
        {isPersistence && onRetry ? <button type="button" className="secondary-button" onClick={onRetry} disabled={pending}>Retry action</button> : null}
        {isPersistence && onExportProject ? <button type="button" className="secondary-button" onClick={onExportProject} disabled={pending}>Export project backup</button> : null}
        {isPersistence && !view ? <button type="button" className="secondary-button" onClick={onResetDemo} disabled={pending}>Reset to demo</button> : null}
      </div>
    </aside>
  );
}
