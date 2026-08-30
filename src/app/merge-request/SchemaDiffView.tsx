import { useMemo, useRef, useState } from "react";
import { postgresSchema } from "../../postgres-schema";
import type {
  DatabaseObject,
  ObjectId,
  SchemaSnapshot,
  SemanticChange,
  SemanticDiff,
  ValidatedSchemaSnapshot,
} from "../../semantic-engine";
import { objectAddress } from "../../semantic-engine";
import { changeTypeLabel } from "../workbench/schema-tree";

interface SchemaDiffViewProps {
  readonly targetName: string;
  readonly targetSnapshot: ValidatedSchemaSnapshot;
  readonly proposedSnapshot: SchemaSnapshot;
  readonly diff: SemanticDiff | null;
  readonly selectedObjectId?: ObjectId | null;
  readonly onSelectObject?: (objectId: ObjectId) => void;
}

function quoteIdent(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function sqlForSnapshot(snapshot: SchemaSnapshot): string {
  const rendered = postgresSchema.renderSnapshot(snapshot);
  return rendered.ok ? rendered.value : "";
}

function rangeForNeedle(sql: string, needle: string): { from: number; to: number } | null {
  const from = sql.indexOf(needle);
  if (from < 0) return null;
  const semicolon = sql.indexOf(";", from);
  return { from, to: semicolon < 0 ? from + needle.length : semicolon + 1 };
}

function rangeForObject(
  sql: string,
  object: DatabaseObject | undefined,
): { from: number; to: number } | null {
  if (!object || sql.length === 0) return null;
  if (object.kind === "table") {
    return rangeForNeedle(
      sql,
      `CREATE TABLE ${quoteIdent(object.namespace)}.${quoteIdent(object.name)}`,
    );
  }
  if (object.kind === "index") {
    return (
      rangeForNeedle(sql, `CREATE INDEX ${quoteIdent(object.name)}`) ??
      rangeForNeedle(sql, `CREATE UNIQUE INDEX ${quoteIdent(object.name)}`)
    );
  }
  const quoted = quoteIdent(object.name);
  const from = sql.indexOf(quoted);
  if (from < 0) return null;
  return { from, to: from + quoted.length };
}

function changeAddress(
  change: SemanticChange,
  snapshot: ValidatedSchemaSnapshot,
): string {
  if (change.kind === "added" || change.kind === "removed") {
    return change.address.join(".");
  }
  if (change.kind === "renamed") {
    return change.to.join(".");
  }
  const addressed = objectAddress(snapshot, change.objectId);
  return addressed.ok ? addressed.value.join(".") : change.objectId;
}

function changeArticleName(
  change: SemanticChange,
  snapshot: ValidatedSchemaSnapshot,
): string {
  return `${changeTypeLabel(change.kind)} ${changeAddress(change, snapshot)}`;
}

export function SchemaDiffView({
  targetName,
  targetSnapshot,
  proposedSnapshot,
  diff,
  selectedObjectId: selectedObjectIdProp = null,
  onSelectObject,
}: SchemaDiffViewProps) {
  const changes = diff?.changes ?? [];
  const afterSnapshot = (diff?.target ?? proposedSnapshot) as ValidatedSchemaSnapshot;
  const beforeSql = useMemo(() => sqlForSnapshot(targetSnapshot), [targetSnapshot]);
  const afterSql = useMemo(() => sqlForSnapshot(proposedSnapshot), [proposedSnapshot]);
  const [selectedId, setSelectedId] = useState<ObjectId | null>(
    selectedObjectIdProp ?? changes[0]?.objectId ?? null,
  );
  const beforeRef = useRef<HTMLTextAreaElement>(null);
  const afterRef = useRef<HTMLTextAreaElement>(null);
  const selectedObjectId = selectedObjectIdProp ?? selectedId;
  const afterRange = rangeForObject(
    afterSql,
    selectedObjectId
      ? proposedSnapshot.objects[selectedObjectId] ??
        afterSnapshot.objects[selectedObjectId]
      : undefined,
  );

  function selectChange(change: SemanticChange) {
    setSelectedId(change.objectId);
    onSelectObject?.(change.objectId);
    requestAnimationFrame(() => {
      const after = afterRef.current;
      const before = beforeRef.current;
      const nextAfter = rangeForObject(
        afterSql,
        proposedSnapshot.objects[change.objectId],
      );
      const nextBefore = rangeForObject(
        beforeSql,
        targetSnapshot.objects[change.objectId],
      );
      if (after && nextAfter) {
        after.focus();
        after.setSelectionRange(nextAfter.from, nextAfter.to);
        const line = afterSql.slice(0, nextAfter.from).split("\n").length;
        after.scrollTop = Math.max(0, (line - 3) * 20);
      }
      if (before && nextBefore) {
        before.setSelectionRange(nextBefore.from, nextBefore.to);
        const line = beforeSql.slice(0, nextBefore.from).split("\n").length;
        before.scrollTop = Math.max(0, (line - 3) * 20);
      }
    });
  }

  return (
    <section aria-label="Schema diff" className="schema-diff">
      <div className="schema-diff-cards">
        {changes.length === 0 ? (
          <p className="muted-copy">No semantic changes from the target to the proposed result.</p>
        ) : (
          changes.map((change) => {
            const name = changeArticleName(change, afterSnapshot);
            return (
              <button
                key={`${change.kind}:${change.objectId}:${"property" in change ? change.property : ""}`}
                type="button"
                className="schema-diff-card"
                aria-label={name}
                data-selected={change.objectId === selectedObjectId}
                onClick={() => selectChange(change)}
              >
                <strong>{name}</strong>
                <span className="muted-copy font-mono">{change.objectKind}</span>
              </button>
            );
          })
        )}
      </div>
      <div className="schema-diff-panes">
        <label className="schema-diff-pane">
          <span>Before · {targetName}</span>
          <textarea
            ref={beforeRef}
            aria-label="Target SQL"
            aria-readonly="true"
            readOnly
            value={beforeSql}
            data-selected-object={selectedObjectId ?? undefined}
            className="schema-diff-sql"
          />
        </label>
        <label className="schema-diff-pane">
          <span>After · proposed result</span>
          <textarea
            ref={afterRef}
            aria-label="Proposed result SQL"
            aria-readonly="true"
            readOnly
            value={afterSql}
            data-selected-object={selectedObjectId ?? undefined}
            data-synced-range={
              afterRange ? `${afterRange.from}:${afterRange.to}` : undefined
            }
            className="schema-diff-sql"
          />
        </label>
      </div>
    </section>
  );
}
