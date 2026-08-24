import type { ObjectId } from "./ids";
import type { SemanticResult } from "./result";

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
  readonly columnIds: ObjectId[];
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
  readonly columnIds: ObjectId[];
}

export interface UniqueConstraintObject {
  readonly id: ObjectId;
  readonly kind: "unique-constraint";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly columnIds: ObjectId[];
}

export interface ForeignKeyObject {
  readonly id: ObjectId;
  readonly kind: "foreign-key";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly columnIds: ObjectId[];
  readonly referencedTableId: ObjectId;
  readonly referencedColumnIds: ObjectId[];
}

export interface IndexObject {
  readonly id: ObjectId;
  readonly kind: "index";
  readonly namespace: string;
  readonly name: string;
  readonly parentId: ObjectId;
  readonly columnIds: ObjectId[];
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
  readonly objects: Record<ObjectId, DatabaseObject>;
}

export function objectAddress(
  snapshot: SchemaSnapshot,
  id: ObjectId,
): SemanticResult<string[]> {
  const object = snapshot.objects[id];

  if (!object) {
    return { ok: false, problems: [{ kind: "missing-object", objectId: id }] };
  }

  if (object.kind === "table") {
    return { ok: true, value: [object.namespace, object.name] };
  }

  const directOwnerId = object.parentId;
  const visited = new Set<ObjectId>([id]);
  let current: DatabaseObject = object;

  while (current.kind !== "table") {
    const ownerId: ObjectId = current.parentId;

    if (visited.has(ownerId)) {
      return {
        ok: false,
        problems: [
          {
            kind: "invalid-address",
            objectId: id,
            reason: "Ownership cycle detected",
          },
        ],
      };
    }

    visited.add(ownerId);
    const owner: DatabaseObject | undefined = snapshot.objects[ownerId];

    if (!owner) {
      return {
        ok: false,
        problems: [{ kind: "missing-object", objectId: ownerId }],
      };
    }

    if (owner.namespace !== object.namespace) {
      return {
        ok: false,
        problems: [
          {
            kind: "invalid-address",
            objectId: id,
            reason: "Object namespace must match its owning table namespace",
          },
        ],
      };
    }

    current = owner;
  }

  const directOwner = snapshot.objects[directOwnerId]!;

  if (directOwner.kind !== "table") {
    return {
      ok: false,
      problems: [
        {
          kind: "invalid-address",
          objectId: id,
          reason: "Direct owner must be a table",
        },
      ],
    };
  }

  return { ok: true, value: [current.namespace, current.name, object.name] };
}
