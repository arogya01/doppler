import type {
  DatabaseObject,
  ObjectId,
  SchemaSnapshot,
  SemanticChange,
  TableObject,
} from "../../semantic-engine";
import { objectOwnerId } from "../../semantic-engine/model";

export interface SchemaTreeNode {
  readonly id: string;
  readonly objectId: ObjectId | null;
  readonly label: string;
  readonly level: 1 | 2 | 3;
  readonly children: readonly SchemaTreeNode[];
}

const ownedKindOrder: Readonly<Record<DatabaseObject["kind"], number>> = {
  table: -1,
  column: 0,
  "primary-key": 1,
  "unique-constraint": 2,
  "foreign-key": 3,
  index: 4,
};

export function ownedObjectLabel(
  object: DatabaseObject,
  tableName: string,
): string {
  return object.kind === "column" ? `${tableName}.${object.name}` : object.name;
}

export function objectDisplayLabel(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): string {
  const ownerId = objectOwnerId(object);
  const owner = ownerId ? snapshot.objects[ownerId] : undefined;
  if (owner?.kind === "table") return ownedObjectLabel(object, owner.name);
  return object.name;
}

export function buildSchemaTree(
  snapshot: SchemaSnapshot,
): readonly SchemaTreeNode[] {
  const objects = Object.values(snapshot.objects);
  const namespaces = [
    ...new Set(objects.map((object) => object.namespace)),
  ].sort();
  return namespaces.map((namespace) => {
    const tables = objects
      .filter(
        (object): object is TableObject =>
          object.kind === "table" && object.namespace === namespace,
      )
      .sort(
        (left, right) =>
          left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
      );
    return {
      id: `namespace:${namespace}`,
      objectId: null,
      label: namespace,
      level: 1,
      children: tables.map((table) => ({
        id: table.id,
        objectId: table.id,
        label: table.name,
        level: 2,
        children: ownedChildren(snapshot, table),
      })),
    };
  });
}

function ownedChildren(
  snapshot: SchemaSnapshot,
  table: TableObject,
): readonly SchemaTreeNode[] {
  const owned = Object.values(snapshot.objects).filter(
    (object) => objectOwnerId(object) === table.id,
  );
  const columns = owned
    .filter((object) => object.kind === "column")
    .sort((left, right) => {
      if (left.kind !== "column" || right.kind !== "column") return 0;
      return (
        left.position - right.position || left.name.localeCompare(right.name)
      );
    });
  const others = owned
    .filter((object) => object.kind !== "column")
    .sort((left, right) => {
      const kindOrder =
        (ownedKindOrder[left.kind] ?? 9) - (ownedKindOrder[right.kind] ?? 9);
      return kindOrder || left.name.localeCompare(right.name);
    });
  return [...columns, ...others].map((object) => ({
    id: object.id,
    objectId: object.id,
    label: ownedObjectLabel(object, table.name),
    level: 3 as const,
    children: [],
  }));
}

export function changeTypeLabel(
  kind: SemanticChange["kind"],
): "Added" | "Changed" | "Renamed" | "Removed" {
  if (kind === "added") return "Added";
  if (kind === "removed") return "Removed";
  if (kind === "renamed") return "Renamed";
  return "Changed";
}

export function changeObjectLabel(
  change: SemanticChange,
  snapshot: SchemaSnapshot | null,
): string {
  if (change.kind === "renamed") {
    return change.to.length > 1
      ? change.to.slice(1).join(".")
      : change.to.join(".");
  }
  if (change.kind === "added" || change.kind === "removed") {
    const address = change.address;
    return address.length > 1 ? address.slice(1).join(".") : address.join(".");
  }
  const object = snapshot?.objects[change.objectId];
  return object && snapshot
    ? objectDisplayLabel(snapshot, object)
    : change.objectId;
}
