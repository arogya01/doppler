import type { ObjectId } from "./ids";
import type {
  InvalidAddressReason,
  SemanticResult,
} from "./result";

export type SupportedDataType =
  | "integer"
  | "bigint"
  | "text"
  | "boolean"
  | "uuid"
  | "date"
  | "timestamp"
  | "timestamptz";

export interface TableObject {
  readonly id: ObjectId;
  readonly kind: "table";
  readonly namespace: string;
  readonly name: string;
  readonly columnIds: readonly ObjectId[];
}

export interface ColumnObject {
  readonly id: ObjectId;
  readonly kind: "column";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly dataType: SupportedDataType;
  readonly nullable: boolean;
  readonly position: number;
}

export interface PrimaryKeyObject {
  readonly id: ObjectId;
  readonly kind: "primary-key";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly columnIds: readonly ObjectId[];
}

export interface UniqueConstraintObject {
  readonly id: ObjectId;
  readonly kind: "unique-constraint";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly columnIds: readonly ObjectId[];
}

export interface ForeignKeyObject {
  readonly id: ObjectId;
  readonly kind: "foreign-key";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly columnIds: readonly ObjectId[];
  readonly referencedTableId: ObjectId;
  readonly referencedColumnIds: readonly ObjectId[];
}

export interface IndexObject {
  readonly id: ObjectId;
  readonly kind: "index";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly columnIds: readonly ObjectId[];
  readonly unique: boolean;
}

export type DatabaseObject =
  | TableObject
  | ColumnObject
  | PrimaryKeyObject
  | UniqueConstraintObject
  | ForeignKeyObject
  | IndexObject;

export interface SchemaSnapshot {
  readonly formatVersion: 1;
  readonly objects: Readonly<Record<ObjectId, DatabaseObject>>;
}

function ownObject(
  snapshot: SchemaSnapshot,
  id: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, id)
    ? snapshot.objects[id]
    : undefined;
}

type SemanticFailure = Extract<SemanticResult<never>, { readonly ok: false }>;

function missingObject(objectId: ObjectId): SemanticFailure {
  return { ok: false, problems: [{ kind: "missing-object", objectId }] };
}

function invalidAddress(
  objectId: ObjectId,
  reason: InvalidAddressReason,
): SemanticFailure {
  return {
    ok: false,
    problems: [{ kind: "invalid-address", objectId, reason }],
  };
}

function sortedOwnEntries(
  snapshot: SchemaSnapshot,
): readonly (readonly [ObjectId, DatabaseObject])[] {
  return Object.keys(snapshot.objects)
    .sort()
    .map((key) => {
      const id = key as ObjectId;
      return [id, ownObject(snapshot, id)!] as const;
    });
}

function validateColumnConsistency(
  snapshot: SchemaSnapshot,
): SemanticFailure | undefined {
  const entries = sortedOwnEntries(snapshot);

  for (const [registryId, object] of entries) {
    if (object.id !== registryId) {
      return invalidAddress(registryId, "registry-key-mismatch");
    }
  }

  for (const [, object] of entries) {
    if (object.kind !== "table") {
      continue;
    }

    const seen = new Set<ObjectId>();

    for (const [position, columnId] of object.columnIds.entries()) {
      if (seen.has(columnId)) {
        return invalidAddress(object.id, "duplicate-table-column");
      }

      seen.add(columnId);
      const listedObject = ownObject(snapshot, columnId);

      if (!listedObject) {
        return invalidAddress(columnId, "listed-column-missing");
      }

      if (listedObject.kind !== "column") {
        return invalidAddress(columnId, "listed-child-not-column");
      }

      if (listedObject.parentId !== object.id) {
        return invalidAddress(columnId, "listed-column-parent-mismatch");
      }

      if (listedObject.position !== position) {
        return invalidAddress(columnId, "column-position-mismatch");
      }
    }
  }

  for (const [, object] of entries) {
    if (object.kind !== "column") {
      continue;
    }

    const owner = ownObject(snapshot, object.parentId);

    if (!owner) {
      return missingObject(object.parentId);
    }

    if (owner.kind !== "table") {
      return invalidAddress(object.id, "direct-owner-not-table");
    }

    if (!owner.columnIds.includes(object.id)) {
      return invalidAddress(object.id, "column-not-listed");
    }
  }
}

export function objectAddress(
  snapshot: SchemaSnapshot,
  id: ObjectId,
): SemanticResult<readonly string[]> {
  const object = ownObject(snapshot, id);

  if (!object) {
    return missingObject(id);
  }

  if (object.id !== id) {
    return invalidAddress(id, "registry-key-mismatch");
  }

  let address: readonly string[];

  if (object.kind === "table") {
    address = [object.namespace, object.name];
  } else {
    const directOwnerId = object.parentId;
    const visited = new Set<ObjectId>([id]);
    let current: DatabaseObject = object;

    while (current.kind !== "table") {
      const ownerId: ObjectId = current.parentId;

      if (visited.has(ownerId)) {
        return invalidAddress(id, "ownership-cycle");
      }

      visited.add(ownerId);
      const owner = ownObject(snapshot, ownerId);

      if (!owner) {
        return missingObject(ownerId);
      }

      if (owner.id !== ownerId) {
        return invalidAddress(ownerId, "registry-key-mismatch");
      }

      if (owner.namespace !== object.namespace) {
        return invalidAddress(id, "namespace-mismatch");
      }

      current = owner;
    }

    const directOwner = ownObject(snapshot, directOwnerId)!;

    if (directOwner.kind !== "table") {
      return invalidAddress(id, "direct-owner-not-table");
    }

    address = [current.namespace, current.name, object.name];
  }

  const consistencyFailure = validateColumnConsistency(snapshot);

  if (consistencyFailure) {
    return consistencyFailure;
  }

  return { ok: true, value: address };
}
