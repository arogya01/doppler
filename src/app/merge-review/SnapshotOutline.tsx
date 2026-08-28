import type {
  DatabaseObject,
  ObjectId,
  SchemaSnapshot,
} from "../../semantic-engine";

function compareObjects(left: DatabaseObject, right: DatabaseObject): number {
  const leftKey = `${left.namespace}\u0000${left.name}\u0000${left.id}`;
  const rightKey = `${right.namespace}\u0000${right.name}\u0000${right.id}`;
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}

function parentId(object: DatabaseObject): ObjectId | undefined {
  return "parentId" in object ? object.parentId : undefined;
}

export function SnapshotOutline({ snapshot }: { readonly snapshot: SchemaSnapshot }) {
  const objects = Object.values(snapshot.objects);
  const tables = objects
    .filter((object): object is Extract<DatabaseObject, { kind: "table" }> =>
      object.kind === "table",
    )
    .sort(compareObjects);

  return (
    <section aria-labelledby="snapshot-heading" className="snapshot-outline">
      <details open>
        <summary>
          <span>
            <span className="section-label">Secondary evidence</span>
            <h2 id="snapshot-heading">Proposed snapshot</h2>
          </span>
          <span className="snapshot-count tabular-nums">
            {objects.length} semantic objects
          </span>
        </summary>
        <div className="snapshot-grid">
          {tables.map((table) => {
            const children = objects
              .filter((object) => parentId(object) === table.id)
              .sort(compareObjects);
            return (
              <section key={table.id} aria-labelledby={`table-${table.id}`}>
                <h3 id={`table-${table.id}`} className="font-mono">
                  {table.namespace}.{table.name}
                </h3>
                <ul>
                  {children.map((object) => (
                    <li key={object.id}>{object.kind} · {object.name}</li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </details>
    </section>
  );
}
