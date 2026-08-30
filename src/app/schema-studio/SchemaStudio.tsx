import type {
  DatabaseObject,
  ObjectId,
  SchemaSnapshot,
  SemanticChange,
} from "../../semantic-engine";
import { objectOwnerId } from "../../semantic-engine/model";

export type SchemaStudioMode = "proposed-vs-target" | "workbench";

interface SchemaStudioProps {
  readonly proposed: SchemaSnapshot;
  readonly target: SchemaSnapshot | null;
  readonly changes: readonly SemanticChange[];
  readonly mode?: SchemaStudioMode;
}

function changeMarker(
  kind: SemanticChange["kind"],
): "added" | "changed" | "removed" {
  if (kind === "added") return "added";
  if (kind === "removed") return "removed";
  return "changed";
}

function objectLabel(snapshot: SchemaSnapshot, object: DatabaseObject): string {
  const ownerId = objectOwnerId(object);
  const owner = ownerId ? snapshot.objects[ownerId] : undefined;
  return owner
    ? `${object.namespace}.${owner.name}.${object.name}`
    : `${object.namespace}.${object.name}`;
}

function compareListed(
  left: { object: DatabaseObject; snapshot: SchemaSnapshot },
  right: { object: DatabaseObject; snapshot: SchemaSnapshot },
): number {
  const leftKey = objectLabel(left.snapshot, left.object);
  const rightKey = objectLabel(right.snapshot, right.object);
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}

export function SchemaStudio({
  proposed,
  target,
  changes,
  mode = "proposed-vs-target",
}: SchemaStudioProps) {
  const changeById = new Map<ObjectId, "added" | "changed" | "removed">();
  for (const change of changes) {
    changeById.set(change.objectId, changeMarker(change.kind));
  }
  const objectsById = new Map<ObjectId, { object: DatabaseObject; snapshot: SchemaSnapshot }>();
  for (const object of Object.values(proposed.objects)) {
    objectsById.set(object.id, { object, snapshot: proposed });
  }
  if (target) {
    for (const object of Object.values(target.objects)) {
      if (!objectsById.has(object.id)) {
        objectsById.set(object.id, { object, snapshot: target });
      }
    }
  }
  const objects = [...objectsById.values()].sort(compareListed);

  return (
    <ul aria-label="Schema Studio" data-mode={mode} className="schema-studio-list">
      {objects.map(({ object, snapshot }) => {
        const change = changeById.get(object.id);
        return (
          <li
            key={object.id}
            data-change={change}
            data-object-id={object.id}
          >
            <span className="font-mono">{objectLabel(snapshot, object)}</span>
            {change ? <span className="schema-studio-change">{change}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
