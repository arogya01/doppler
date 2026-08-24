import type { ObjectId } from "./ids";
import type {
  InvalidAddressReason,
  SemanticProblem,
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

declare const validatedSchemaSnapshotBrand: unique symbol;

export type ValidatedSchemaSnapshot = SchemaSnapshot & {
  readonly [validatedSchemaSnapshotBrand]: true;
};

function ownObject(
  snapshot: SchemaSnapshot,
  id: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, id)
    ? snapshot.objects[id]
    : undefined;
}

function missingObjectProblem(objectId: ObjectId): SemanticProblem {
  return { kind: "missing-object", objectId };
}

function invalidAddressProblem(
  objectId: ObjectId,
  reason: InvalidAddressReason,
): SemanticProblem {
  return { kind: "invalid-address", objectId, reason };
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

function ownershipHasCycle(
  snapshot: SchemaSnapshot,
  object: Exclude<DatabaseObject, TableObject>,
): boolean {
  const visited = new Set<ObjectId>([object.id]);
  let current: DatabaseObject = object;

  while (current.kind !== "table") {
    const ownerId: ObjectId = current.parentId;

    if (visited.has(ownerId)) {
      return true;
    }

    visited.add(ownerId);
    const owner = ownObject(snapshot, ownerId);

    if (!owner) {
      return false;
    }

    current = owner;
  }

  return false;
}

export function validateSchemaSnapshot(
  snapshot: SchemaSnapshot,
): SemanticResult<ValidatedSchemaSnapshot> {
  const entries = sortedOwnEntries(snapshot);
  const problems: SemanticProblem[] = [];

  for (const [registryId, object] of entries) {
    if (object.id !== registryId) {
      problems.push(invalidAddressProblem(registryId, "registry-key-mismatch"));
    }
  }

  for (const [, object] of entries) {
    if (object.kind === "table") {
      continue;
    }

    const owner = ownObject(snapshot, object.parentId);

    if (!owner) {
      problems.push(missingObjectProblem(object.parentId));
    } else {
      if (owner.kind !== "table") {
        problems.push(
          invalidAddressProblem(object.id, "direct-owner-not-table"),
        );
      }

      if (owner.namespace !== object.namespace) {
        problems.push(invalidAddressProblem(object.id, "namespace-mismatch"));
      }
    }

    if (ownershipHasCycle(snapshot, object)) {
      problems.push(invalidAddressProblem(object.id, "ownership-cycle"));
    }
  }

  for (const [, object] of entries) {
    if (object.kind !== "table") {
      continue;
    }

    const seen = new Set<ObjectId>();
    let duplicateReported = false;

    for (const [position, columnId] of object.columnIds.entries()) {
      if (seen.has(columnId) && !duplicateReported) {
        problems.push(
          invalidAddressProblem(object.id, "duplicate-table-column"),
        );
        duplicateReported = true;
      }

      seen.add(columnId);
      const listedObject = ownObject(snapshot, columnId);

      if (!listedObject) {
        problems.push(invalidAddressProblem(columnId, "listed-column-missing"));
        continue;
      }

      if (listedObject.kind !== "column") {
        problems.push(
          invalidAddressProblem(columnId, "listed-child-not-column"),
        );
        continue;
      }

      if (listedObject.parentId !== object.id) {
        problems.push(
          invalidAddressProblem(columnId, "listed-column-parent-mismatch"),
        );
      }

      if (listedObject.position !== position) {
        problems.push(
          invalidAddressProblem(columnId, "column-position-mismatch"),
        );
      }
    }
  }

  for (const [, object] of entries) {
    if (object.kind !== "column") {
      continue;
    }

    const owner = ownObject(snapshot, object.parentId);

    if (!owner || owner.kind !== "table") {
      continue;
    }

    if (!owner.columnIds.includes(object.id)) {
      problems.push(invalidAddressProblem(object.id, "column-not-listed"));
    }
  }

  if (problems.length > 0) {
    return { ok: false, problems };
  }

  return { ok: true, value: snapshot as ValidatedSchemaSnapshot };
}

export function objectAddress(
  snapshot: ValidatedSchemaSnapshot,
  id: ObjectId,
): SemanticResult<readonly string[]> {
  const object = ownObject(snapshot, id);

  if (!object) {
    return { ok: false, problems: [missingObjectProblem(id)] };
  }

  if (object.id !== id) {
    return {
      ok: false,
      problems: [invalidAddressProblem(id, "registry-key-mismatch")],
    };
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
        problems: [invalidAddressProblem(id, "ownership-cycle")],
      };
    }

    visited.add(ownerId);
    const owner = ownObject(snapshot, ownerId);

    if (!owner) {
      return { ok: false, problems: [missingObjectProblem(ownerId)] };
    }

    if (owner.id !== ownerId) {
      return {
        ok: false,
        problems: [invalidAddressProblem(ownerId, "registry-key-mismatch")],
      };
    }

    if (owner.namespace !== object.namespace) {
      return {
        ok: false,
        problems: [invalidAddressProblem(id, "namespace-mismatch")],
      };
    }

    current = owner;
  }

  const directOwner = ownObject(snapshot, directOwnerId)!;

  if (directOwner.kind !== "table") {
    return {
      ok: false,
      problems: [invalidAddressProblem(id, "direct-owner-not-table")],
    };
  }

  return {
    ok: true,
    value: [current.namespace, current.name, object.name],
  };
}
