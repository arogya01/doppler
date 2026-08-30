import { useEffect, useRef } from "react";
import type { DatabaseObject, ObjectId, SchemaSnapshot } from "../../semantic-engine";

interface GeneratedMigrationSqlProps {
  readonly sql: string | null;
  readonly blocker: string | null;
  readonly selectedObjectId?: ObjectId | null;
  readonly snapshots?: readonly (SchemaSnapshot | null | undefined)[];
}

function quoteIdent(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function objectFor(
  snapshots: readonly (SchemaSnapshot | null | undefined)[],
  objectId: ObjectId | null | undefined,
): DatabaseObject | undefined {
  if (!objectId) return undefined;
  for (const snapshot of snapshots) {
    const object = snapshot?.objects[objectId];
    if (object) return object;
  }
  return undefined;
}

function statementMatches(statement: string, object: DatabaseObject | undefined): boolean {
  if (!object) return false;
  return statement.includes(quoteIdent(object.name));
}

export function GeneratedMigrationSql({
  sql,
  blocker,
  selectedObjectId = null,
  snapshots = [],
}: GeneratedMigrationSqlProps) {
  const selectedRef = useRef<HTMLElement | null>(null);
  const object = objectFor(snapshots, selectedObjectId);
  const statements = sql && sql.trim().length > 0 ? sql.trimEnd().split("\n\n") : [];

  useEffect(() => {
    selectedRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [selectedObjectId, sql]);

  if (blocker || !sql) {
    return <p>{blocker ?? "Generated migration SQL is unavailable."}</p>;
  }

  let assigned = false;
  return (
    <pre
      className="generated-migration"
      aria-label="Generated migration"
      aria-readonly="true"
    >
      {statements.map((statement, index) => {
        const selected = !assigned && statementMatches(statement, object);
        if (selected) assigned = true;
        return (
          <span
            key={`${index}:${statement.slice(0, 24)}`}
            ref={selected ? selectedRef : undefined}
            data-selected={selected ? "true" : undefined}
            className={selected ? "generated-migration-selected" : undefined}
          >
            {statement}
            {index < statements.length - 1 ? "\n\n" : sql.endsWith("\n") ? "\n" : ""}
          </span>
        );
      })}
    </pre>
  );
}
