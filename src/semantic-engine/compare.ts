import type { ObjectKindHandler } from "../object-kinds/handlers";
import type { ObjectKindRegistry } from "../object-kinds/registry";
import type { ObjectId } from "./ids";
import {
  objectAddress,
  validateSchemaSnapshot,
  type DatabaseObject,
  type SchemaSnapshot,
  type SupportedDataType,
  type ValidatedSchemaSnapshot,
} from "./model";
import type { SemanticResult } from "./result";

export interface SemanticPropertyValues {
  readonly namespace: string;
  readonly parentId: ObjectId;
  readonly columnIds: readonly ObjectId[];
  readonly dataType: SupportedDataType;
  readonly nullable: boolean;
  readonly position: number;
  readonly referencedTableId: ObjectId;
  readonly referencedColumnIds: readonly ObjectId[];
  readonly unique: boolean;
}

export type SemanticPropertyName = keyof SemanticPropertyValues;

export type SemanticPropertyValue =
  SemanticPropertyValues[SemanticPropertyName];

export type SemanticPropertyDelta<
  Property extends SemanticPropertyName = SemanticPropertyName,
> = {
  readonly [CurrentProperty in Property]: {
    readonly property: CurrentProperty;
    readonly before: SemanticPropertyValues[CurrentProperty];
    readonly after: SemanticPropertyValues[CurrentProperty];
  };
}[Property];

type SemanticPropertyChange = {
  readonly [Property in SemanticPropertyName]: {
    readonly kind: "property-changed";
    readonly objectId: ObjectId;
    readonly objectKind: DatabaseObject["kind"];
  } & SemanticPropertyDelta<Property>;
}[SemanticPropertyName];

export type SemanticChange =
  | {
      readonly kind: "added";
      readonly objectId: ObjectId;
      readonly objectKind: DatabaseObject["kind"];
      readonly address: readonly string[];
      readonly target: DatabaseObject;
    }
  | {
      readonly kind: "removed";
      readonly objectId: ObjectId;
      readonly objectKind: DatabaseObject["kind"];
      readonly address: readonly string[];
      readonly base: DatabaseObject;
    }
  | {
      readonly kind: "renamed";
      readonly objectId: ObjectId;
      readonly objectKind: DatabaseObject["kind"];
      readonly from: readonly string[];
      readonly to: readonly string[];
    }
  | SemanticPropertyChange;

export interface CompareSnapshotsInput {
  readonly base: SchemaSnapshot;
  readonly target: SchemaSnapshot;
}

export interface SemanticDiff {
  readonly base: ValidatedSchemaSnapshot;
  readonly target: ValidatedSchemaSnapshot;
  readonly changes: readonly SemanticChange[];
}

interface LocatedChange {
  readonly address: readonly string[];
  readonly change: SemanticChange;
}

// This is the final tie-breaker after address and ObjectId. Renames precede
// property changes for one shared identity; added/removed identities cannot
// tie on ObjectId.
const changeRank: Readonly<Record<SemanticChange["kind"], number>> = {
  added: 0,
  removed: 1,
  renamed: 2,
  "property-changed": 3,
};

function ownObject(
  snapshot: SchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, objectId)
    ? snapshot.objects[objectId]
    : undefined;
}

function detachedObject<ObjectType extends DatabaseObject>(
  object: ObjectType,
): ObjectType {
  return {
    ...object,
    ...(Object.prototype.hasOwnProperty.call(object, "columnIds")
      ? { columnIds: [...(object as TableObjectWithColumns).columnIds] }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(object, "referencedColumnIds")
      ? {
          referencedColumnIds: [
            ...(object as ForeignKeyObjectWithReferencedColumns)
              .referencedColumnIds,
          ],
        }
      : {}),
  } as ObjectType;
}

type TableObjectWithColumns = DatabaseObject & {
  readonly columnIds: readonly ObjectId[];
};

type ForeignKeyObjectWithReferencedColumns = DatabaseObject & {
  readonly referencedColumnIds: readonly ObjectId[];
};

function handlerFor<ObjectType extends DatabaseObject>(
  registry: ObjectKindRegistry,
  object: ObjectType,
): ObjectKindHandler<ObjectType> {
  return registry[object.kind] as ObjectKindHandler<ObjectType>;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function detachedSnapshot(
  snapshot: ValidatedSchemaSnapshot,
): SemanticResult<ValidatedSchemaSnapshot> {
  const objects = Object.create(null) as Record<ObjectId, DatabaseObject>;

  for (const objectId of (Object.keys(snapshot.objects) as ObjectId[]).sort(
    compareCodeUnits,
  )) {
    objects[objectId] = detachedObject(ownObject(snapshot, objectId)!);
  }

  return validateSchemaSnapshot({ formatVersion: 1, objects });
}

function compareAddresses(
  left: readonly string[],
  right: readonly string[],
): number {
  const sharedLength = Math.min(left.length, right.length);

  for (let index = 0; index < sharedLength; index += 1) {
    const result = compareCodeUnits(left[index]!, right[index]!);
    if (result !== 0) return result;
  }

  return left.length - right.length;
}

function addressOf(
  snapshot: ValidatedSchemaSnapshot,
  objectId: ObjectId,
): readonly string[] {
  const result = objectAddress(snapshot, objectId);

  if (!result.ok) {
    throw new Error("Validated snapshots must have resolvable object addresses");
  }

  return result.value;
}

function propertyName(change: SemanticChange): string {
  return change.kind === "property-changed" ? change.property : "";
}

function sortChanges(changes: readonly LocatedChange[]): SemanticChange[] {
  return [...changes]
    .sort((left, right) => {
      const addressOrder = compareAddresses(left.address, right.address);
      if (addressOrder !== 0) return addressOrder;

      const idOrder = compareCodeUnits(
        left.change.objectId,
        right.change.objectId,
      );
      if (idOrder !== 0) return idOrder;

      const rankOrder =
        changeRank[left.change.kind] - changeRank[right.change.kind];
      if (rankOrder !== 0) return rankOrder;

      return compareCodeUnits(
        propertyName(left.change),
        propertyName(right.change),
      );
    })
    .map(({ change }) => change);
}

export function compareSchemaSnapshots(
  registry: ObjectKindRegistry,
  input: CompareSnapshotsInput,
): SemanticResult<SemanticDiff> {
  const baseResult = validateSchemaSnapshot(input.base);
  const targetResult = validateSchemaSnapshot(input.target);

  if (!baseResult.ok || !targetResult.ok) {
    return {
      ok: false,
      problems: [
        ...(baseResult.ok ? [] : baseResult.problems),
        ...(targetResult.ok ? [] : targetResult.problems),
      ],
    };
  }

  const detachedBaseResult = detachedSnapshot(baseResult.value);
  const detachedTargetResult = detachedSnapshot(targetResult.value);

  if (!detachedBaseResult.ok || !detachedTargetResult.ok) {
    return {
      ok: false,
      problems: [
        ...(detachedBaseResult.ok ? [] : detachedBaseResult.problems),
        ...(detachedTargetResult.ok ? [] : detachedTargetResult.problems),
      ],
    };
  }

  const base = detachedBaseResult.value;
  const target = detachedTargetResult.value;
  const objectIds = [...new Set<ObjectId>([
    ...(Object.keys(base.objects) as ObjectId[]),
    ...(Object.keys(target.objects) as ObjectId[]),
  ])].sort(compareCodeUnits);
  const kindProblems = objectIds.flatMap((objectId) => {
    const baseObject = ownObject(base, objectId);
    const targetObject = ownObject(target, objectId);

    return baseObject && targetObject && baseObject.kind !== targetObject.kind
      ? [
          {
            kind: "object-identity-kind-mismatch" as const,
            objectId,
            baseKind: baseObject.kind,
            targetKind: targetObject.kind,
          },
        ]
      : [];
  });

  if (kindProblems.length > 0) {
    return { ok: false, problems: kindProblems };
  }

  const locatedChanges: LocatedChange[] = [];

  for (const objectId of objectIds) {
    const baseObject = ownObject(base, objectId);
    const targetObject = ownObject(target, objectId);

    if (!baseObject && targetObject) {
      const address = addressOf(target, objectId);
      locatedChanges.push({
        address,
        change: {
          kind: "added",
          objectId,
          objectKind: targetObject.kind,
          address,
          target: detachedObject(targetObject),
        },
      });
      continue;
    }

    if (baseObject && !targetObject) {
      const address = addressOf(base, objectId);
      locatedChanges.push({
        address,
        change: {
          kind: "removed",
          objectId,
          objectKind: baseObject.kind,
          address,
          base: detachedObject(baseObject),
        },
      });
      continue;
    }

    if (baseObject && targetObject && baseObject.name !== targetObject.name) {
      const from = addressOf(base, objectId);
      const to = addressOf(target, objectId);
      locatedChanges.push({
        address: to,
        change: {
          kind: "renamed",
          objectId,
          objectKind: targetObject.kind,
          from,
          to,
        },
      });
    }

    if (baseObject && targetObject && baseObject.kind === targetObject.kind) {
      const address = addressOf(target, objectId);
      const deltas = handlerFor(registry, baseObject).compareProperties(
        baseObject,
        targetObject as typeof baseObject,
      );

      for (const delta of deltas) {
        locatedChanges.push({
          address,
          change: {
            kind: "property-changed",
            objectId,
            objectKind: targetObject.kind,
            ...delta,
          },
        });
      }
    }
  }

  return {
    ok: true,
    value: {
      base,
      target,
      changes: sortChanges(locatedChanges),
    },
  };
}
