import type { WorkspaceView } from "../../project-workspace/commands";
import type { IdentityQuestion } from "../../project-workspace/identity-reconciliation";
import {
  blockerSentence,
  type WorkingDiagnostic,
} from "../../project-workspace/working-buffer";
import type {
  DatabaseObject,
  IdentityDecision,
  ObjectId,
  SchemaOperation,
  SemanticChange,
  TableObject,
} from "../../semantic-engine";
import { GeneratedMigrationSql } from "../schema-studio/GeneratedMigration";
import { SchemaStudio } from "../schema-studio/SchemaStudio";
import { SchemaActions } from "./SchemaActions";
import {
  changeObjectLabel,
  changeTypeLabel,
  objectDisplayLabel,
} from "./schema-tree";

type Workbench = Extract<WorkspaceView, { kind: "workbench" }>;
export const inspectorTabs = [
  "Changes",
  "Schema Studio",
  "Diagnostics",
  "Generated migration",
] as const;
export type InspectorTab = (typeof inspectorTabs)[number];

interface InspectorProps {
  readonly view: Workbench;
  readonly tab: InspectorTab;
  readonly onTabChange: (tab: InspectorTab) => void;
  readonly selectedObject: DatabaseObject | null;
  readonly onSelectObject: (objectId: ObjectId) => void;
  readonly pending: boolean;
  readonly nextObjectId: () => ObjectId;
  readonly onApplySchemaAction: (operation: SchemaOperation) => void;
  readonly selectedRevision: Workbench["recentRevisions"][number] | null;
  readonly onExportSchema: (revisionId: Workbench["recentRevisions"][number]["id"]) => void;
  readonly onExportMigration: (
    fromRevisionId: Workbench["recentRevisions"][number]["id"],
    toRevisionId: Workbench["recentRevisions"][number]["id"],
  ) => void;
  readonly onResolveIdentityQuestion: (decision: IdentityDecision) => void;
}

function diagnosticCopy(diagnostic: WorkingDiagnostic): {
  readonly what: string;
  readonly where: string;
  readonly next: string;
} {
  switch (diagnostic.kind) {
    case "sql-syntax":
      return {
        what: "SQL parsing failed.",
        where: `Character ${diagnostic.position}`,
        next: "Fix the SQL syntax in schema.sql.",
      };
    case "unsupported-sql":
      return {
        what: "Unsupported SQL.",
        where: diagnostic.message,
        next: "Replace the unsupported construct with supported PostgreSQL.",
      };
    case "invalid-schema":
      return {
        what: "The candidate snapshot is invalid.",
        where: diagnostic.problems.map((problem) => problem.kind).join(", "),
        next: "Fix schema validation problems before creating a revision.",
      };
    case "identity-question":
      return {
        what: "Unresolved identity question.",
        where: `${diagnostic.question.establishedAddress.join(".")} → ${diagnostic.question.candidateAddress.join(".")}`,
        next: "Pair as rename or keep as delete and add.",
      };
    case "out-of-date":
      return {
        what: "Working buffer is out of date.",
        where: "The branch head moved after this buffer was created.",
        next: "Compare with the branch head, discard the buffer, or create a branch from it.",
      };
  }
}

function groupedChanges(changes: readonly SemanticChange[]) {
  const groups = new Map<string, SemanticChange[]>();
  for (const change of changes) {
    const key = change.objectId;
    const list = groups.get(key) ?? [];
    list.push(change);
    groups.set(key, list);
  }
  return [...groups.entries()];
}

export function Inspector({
  view,
  tab,
  onTabChange,
  selectedObject,
  onSelectObject,
  pending,
  nextObjectId,
  onApplySchemaAction,
  selectedRevision,
  onExportSchema,
  onExportMigration,
  onResolveIdentityQuestion,
}: InspectorProps) {
  const snapshot = view.analysis.candidateSnapshot;
  const table = selectedObject?.kind === "table" ? selectedObject : null;
  const sqlBlocked = view.analysis.revisionBlockers.some(
    (blocker) =>
      blocker.kind === "sql-parse-failed" ||
      blocker.kind === "unsupported-sql" ||
      blocker.kind === "invalid-candidate-snapshot",
  );
  const blocker = view.analysis.revisionBlockers[0];
  const blockerText = blocker ? blockerSentence(blocker) : null;
  const changes = view.analysis.workingChanges?.changes ?? [];
  const selectedChanges = selectedObject
    ? changes.filter((change) => change.objectId === selectedObject.id)
    : [];

  return (
    <>
      {view.analysis.identityQuestions.length > 0 ? (
        <div className="workbench-inspector-body border-b border-neutral-200">
          {view.analysis.identityQuestions.map((question) => (
            <div key={`${question.establishedObjectId}:${question.candidateAddress.join(".")}`}>
              <p>
                <strong>Unresolved identity question</strong>
              </p>
              <p className="muted-copy mt-1">
                {question.establishedAddress.join(".")} → {question.candidateAddress.join(".")}
              </p>
              <IdentityActions
                question={question}
                pending={pending}
                onResolve={onResolveIdentityQuestion}
              />
            </div>
          ))}
        </div>
      ) : null}

      <div className="workbench-tablist" role="tablist" aria-label="Inspector views">
        {inspectorTabs.map((item) => (
          <button
            key={item}
            type="button"
            className="workbench-tab"
            role="tab"
            aria-selected={tab === item}
            onClick={() => onTabChange(item)}
          >
            {item}
          </button>
        ))}
      </div>

      {tab === "Changes" ? (
        <div className="workbench-inspector-body" role="tabpanel">
          {selectedRevision ? (
            <div className="workbench-revision-detail">
              <p className="muted-copy font-mono text-xs">
                {selectedRevision.evidenceKind}
              </p>
              {selectedRevision.parentDiff ? (
                <section className="mt-4" aria-label="Parent diff">
                  <h3 className="workbench-section-label">Parent diff</h3>
                  <ul className="workbench-change-list">
                    {selectedRevision.parentDiff.changes.map((change, index) => (
                      <li key={`${change.kind}:${change.objectId}:${index}`}>
                        {changeObjectLabel(change, selectedRevision.snapshot)} ·{" "}
                        {changeTypeLabel(change.kind)}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : (
                <section className="mt-4" aria-label="Parent diff">
                  <p className="workbench-empty">This revision has no parent diff.</p>
                </section>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={pending}
                  onClick={() => onExportSchema(selectedRevision.id)}
                >
                  Export schema
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={pending || selectedRevision.parentRevisionId === null}
                  onClick={() => {
                    if (!selectedRevision.parentRevisionId) return;
                    onExportMigration(
                      selectedRevision.parentRevisionId,
                      selectedRevision.id,
                    );
                  }}
                >
                  Export migration
                </button>
              </div>
            </div>
          ) : (
            <>
              {selectedObject && snapshot ? (
                <div className="mb-4">
                  <h3 className="text-sm font-medium">
                    {objectDisplayLabel(snapshot, selectedObject)}
                  </h3>
                  <p className="muted-copy mt-1 text-xs">{selectedObject.kind}</p>
                  {selectedChanges.length === 0 ? (
                    <p className="workbench-empty mt-2">No working changes for this object.</p>
                  ) : (
                    <ul className="workbench-change-list mt-2">
                      {selectedChanges.map((change, index) => (
                        <li key={`${change.kind}:${change.objectId}:${index}`}>
                          {changeTypeLabel(change.kind)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <ul className="workbench-change-list mb-4">
                  {groupedChanges(changes).map(([objectId, objectChanges]) => (
                    <li key={objectId}>
                      <button
                        type="button"
                        className="workbench-list-button"
                        aria-pressed={selectedObject?.id === objectId}
                        onClick={() => onSelectObject(objectId as ObjectId)}
                      >
                        <span>
                          {changeObjectLabel(objectChanges[0]!, snapshot)} ·{" "}
                          {objectChanges.map((change) => changeTypeLabel(change.kind)).join(", ")}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <SchemaActions
                table={(table as TableObject | null) ?? null}
                blocked={sqlBlocked}
                blockerText={blockerText}
                pending={pending}
                nextObjectId={nextObjectId}
                onApply={onApplySchemaAction}
              />
            </>
          )}
        </div>
      ) : null}

      {tab === "Schema Studio" ? (
        <div className="workbench-inspector-body schema-studio-panel" role="tabpanel">
          <SchemaStudio
            mode="workbench"
            head={view.headSnapshot}
            candidate={view.analysis.candidateSnapshot}
            changes={changes}
            selectedObjectId={selectedObject?.id ?? null}
            onSelectObject={onSelectObject}
          />
        </div>
      ) : null}

      {tab === "Diagnostics" ? (
        <div className="workbench-inspector-body" role="tabpanel">
          {view.analysis.diagnostics.length === 0 ? (
            <p className="workbench-empty">No diagnostics.</p>
          ) : (
            <ul className="workbench-diagnostic-list">
              {view.analysis.diagnostics.map((diagnostic, index) => {
                const copy = diagnosticCopy(diagnostic);
                return (
                  <li key={`${diagnostic.kind}:${index}`} className="workbench-diagnostic">
                    <p>
                      <strong>{copy.what}</strong>
                    </p>
                    <p className="muted-copy mt-1">{copy.where}</p>
                    <p className="mt-1">{copy.next}</p>

                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}

      {tab === "Generated migration" ? (
        <div className="workbench-inspector-body" role="tabpanel">
          <GeneratedMigrationSql
            sql={view.analysis.migrationSql}
            blocker={view.analysis.migrationBlocker}
            selectedObjectId={selectedObject?.id ?? null}
            snapshots={[view.analysis.candidateSnapshot, view.headSnapshot]}
          />
        </div>
      ) : null}
    </>
  );
}

function IdentityActions({
  question,
  pending,
  onResolve,
}: {
  readonly question: IdentityQuestion;
  readonly pending: boolean;
  readonly onResolve: (decision: IdentityDecision) => void;
}) {
  const pair = {
    establishedObjectId: question.establishedObjectId,
    establishedAddress: question.establishedAddress,
    candidateAddress: question.candidateAddress,
    objectKind: question.objectKind,
  };
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button
        type="button"
        className="secondary-button"
        disabled={pending}
        onClick={() => onResolve({ kind: "keep-delete-and-add", ...pair })}
      >
        Keep as delete and add
      </button>
      <button
        type="button"
        className="secondary-button"
        disabled={pending}
        onClick={() => onResolve({ kind: "pair-as-rename", ...pair })}
      >
        Pair as rename
      </button>
    </div>
  );
}
