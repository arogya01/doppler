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
    <section aria-labelledby="snapshot-heading" className="mt-8 border-y border-slate-200 py-7">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
        <h2 id="snapshot-heading" className="text-balance text-xl font-semibold">
          Proposed snapshot
        </h2>
        <p className="text-pretty text-sm text-slate-500">
          {objects.length} semantic objects
        </p>
      </div>
      <div className="mt-5 grid gap-x-8 gap-y-6 md:grid-cols-2">
        {tables.map((table) => {
          const children = objects
            .filter((object) => parentId(object) === table.id)
            .sort(compareObjects);
          return (
            <section key={table.id} aria-labelledby={`table-${table.id}`}>
              <h3 id={`table-${table.id}`} className="break-words font-semibold">
                {table.namespace}.{table.name}
              </h3>
              <ul className="mt-2 space-y-1 text-pretty text-sm text-slate-600">
                {children.map((object) => (
                  <li key={object.id} className="break-words">
                    {object.kind} · {object.name}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </section>
  );
}
