import type { ObjectId } from "./ids";
import type {
  InvalidAddressReason,
  SemanticProblem,
  SemanticResult,
} from "./result";

export const supportedDataTypes = [
  "integer",
  "bigint",
  "text",
  "boolean",
  "uuid",
  "date",
  "timestamp",
  "timestamptz",
] as const;

export type SupportedDataType = (typeof supportedDataTypes)[number];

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

export const supportedObjectKinds = {
  table: true,
  column: true,
  "primary-key": true,
  "unique-constraint": true,
  "foreign-key": true,
  index: true,
} as const satisfies Record<DatabaseObject["kind"], true>;

export function isSupportedObjectKind(
  kind: unknown,
): kind is DatabaseObject["kind"] {
  return (
    typeof kind === "string" &&
    Object.prototype.hasOwnProperty.call(supportedObjectKinds, kind)
  );
}

function isRecordLike(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isSupportedObjectRecord(
  value: unknown,
): value is DatabaseObject {
  return isRecordLike(value) && isSupportedObjectKind(value.kind);
}

export interface SchemaSnapshot {
  readonly formatVersion: 1;
  readonly objects: Readonly<Record<ObjectId, DatabaseObject>>;
}

declare const validatedSchemaSnapshotBrand: unique symbol;

export type ValidatedSchemaSnapshot = SchemaSnapshot & {
  readonly [validatedSchemaSnapshotBrand]: true;
};

export function objectOwnerId(object: DatabaseObject): ObjectId | undefined {
  return Object.prototype.hasOwnProperty.call(object, "parentId")
    ? (object as Exclude<DatabaseObject, TableObject>).parentId
    : undefined;
}

export type DirectOwnershipIndex = ReadonlyMap<
  ObjectId,
  readonly ObjectId[]
>;

export function buildDirectOwnershipIndex(
  snapshot: SchemaSnapshot,
): DirectOwnershipIndex {
  const childrenByOwner = new Map<ObjectId, ObjectId[]>();

  for (const objectId of Object.keys(snapshot.objects).sort() as ObjectId[]) {
    const object = ownObject(snapshot, objectId);
    if (!isSupportedObjectRecord(object)) continue;
    const ownerId = objectOwnerId(object);
    if (ownerId === undefined) continue;

    const children = childrenByOwner.get(ownerId) ?? [];
    children.push(object.id);
    childrenByOwner.set(ownerId, children);
  }

  return new Map(
    [...childrenByOwner].map(([ownerId, children]) => [
      ownerId,
      Object.freeze(children),
    ]),
  );
}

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

function ownershipHasCycle(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): boolean {
  const visited = new Set<ObjectId>([object.id]);
  let current: DatabaseObject = object;

  while (objectOwnerId(current) !== undefined) {
    const ownerId = objectOwnerId(current)!;

    if (visited.has(ownerId)) {
      return true;
    }

    visited.add(ownerId);
    const owner = ownObject(snapshot, ownerId);

    if (!isSupportedObjectRecord(owner)) {
      return false;
    }

    current = owner;
  }

  return false;
}

export function objectAddressParts(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): readonly string[] | undefined {
  const ownerId = objectOwnerId(object);
  if (ownerId === undefined) {
    return [object.namespace, object.name];
  }

  const owner = ownObject(snapshot, ownerId);

  return isSupportedObjectRecord(owner) && objectOwnerId(owner) === undefined
    ? [owner.namespace, owner.name, object.name]
    : undefined;
}

function objectAddressKey(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): string | undefined {
  const parts = objectAddressParts(snapshot, object);
  return parts ? JSON.stringify(parts) : undefined;
}

function uniqueObjectAddressProblems(
  snapshot: SchemaSnapshot,
  entries: readonly (readonly [ObjectId, DatabaseObject])[],
): readonly SemanticProblem[] {
  const problems: SemanticProblem[] = [];
  const addresses = new Set<string>();

  for (const [registryId, object] of entries) {
    const addressKey = objectAddressKey(snapshot, object);

    if (!addressKey) {
      continue;
    }

    if (addresses.has(addressKey)) {
      problems.push(
        invalidAddressProblem(registryId, "duplicate-object-address"),
      );
    } else {
      addresses.add(addressKey);
    }
  }

  return problems;
}

export interface StructuralValidation {
  readonly entries: readonly (readonly [ObjectId, DatabaseObject])[];
  readonly problems: readonly SemanticProblem[];
  readonly addressProblems: readonly SemanticProblem[];
}

export function inspectSchemaSnapshotStructure(
  snapshot: SchemaSnapshot,
  rejectedOwnerIds: ReadonlySet<ObjectId> = new Set(),
): StructuralValidation {
  const rawEntries = Object.keys(snapshot.objects)
    .sort()
    .map(
      (key) =>
        [key as ObjectId, ownObject(snapshot, key as ObjectId)] as const,
    );
  const problems: SemanticProblem[] = [];
  const supportedEntries: (readonly [ObjectId, DatabaseObject])[] = [];

  for (const [registryId, value] of rawEntries) {
    if (!isRecordLike(value)) {
      problems.push({ kind: "unsupported-object-kind", objectId: registryId });
      continue;
    }

    if (value.id !== registryId) {
      problems.push(invalidAddressProblem(registryId, "registry-key-mismatch"));
    }

    if (!isSupportedObjectKind(value.kind)) {
      problems.push({ kind: "unsupported-object-kind", objectId: registryId });
    } else {
      supportedEntries.push([registryId, value as unknown as DatabaseObject]);
    }
  }

  for (const [, object] of supportedEntries) {
    const ownerId = objectOwnerId(object);
    if (ownerId === undefined) continue;

    const owner = ownObject(snapshot, ownerId);

    if (!owner && rejectedOwnerIds.has(ownerId)) {
      problems.push(
        invalidAddressProblem(object.id, "direct-owner-not-table"),
      );
    } else if (!owner) {
      problems.push(missingObjectProblem(ownerId));
    } else if (!isSupportedObjectRecord(owner)) {
      problems.push(
        invalidAddressProblem(object.id, "direct-owner-not-table"),
      );
    } else {
      if (objectOwnerId(owner) !== undefined) {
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

  return {
    entries: supportedEntries,
    problems,
    addressProblems: uniqueObjectAddressProblems(snapshot, supportedEntries),
  };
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

  const directOwnerId = objectOwnerId(object);
  if (directOwnerId === undefined) {
    return { ok: true, value: objectAddressParts(snapshot, object)! };
  }

  const visited = new Set<ObjectId>([id]);
  let current: DatabaseObject = object;

  while (objectOwnerId(current) !== undefined) {
    const ownerId = objectOwnerId(current)!;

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

  if (objectOwnerId(directOwner) !== undefined) {
    return {
      ok: false,
      problems: [invalidAddressProblem(id, "direct-owner-not-table")],
    };
  }

  return {
    ok: true,
    value: objectAddressParts(snapshot, object)!,
  };
}
