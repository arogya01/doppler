import {
  handlerFor,
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import type { ObjectId } from "./ids";
import {
  buildDirectOwnershipIndex,
  inspectSchemaSnapshotStructure,
  isSupportedObjectKind,
  objectOwnerId,
  type DatabaseObject,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from "./model";
import type { SemanticProblem, SemanticResult } from "./result";

type RawRecord = Readonly<Record<string, unknown>>;

function isRecordLike(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is RawRecord {
  if (!isRecordLike(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ownDataValue(record: RawRecord, field: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, field);
  return descriptor && "value" in descriptor ? descriptor.value : undefined;
}

function validateSnapshotEnvelope(
  value: unknown,
): SemanticResult<{ readonly objects: RawRecord }> {
  if (!isRecordLike(value)) {
    return {
      ok: false,
      problems: [
        { kind: "invalid-schema-shape", path: [], reason: "wrong-type" },
      ],
    };
  }

  const problems: SemanticProblem[] = [];
  for (const field of ["formatVersion", "objects"] as const) {
    if (!Object.prototype.hasOwnProperty.call(value, field)) {
      problems.push({
        kind: "invalid-schema-shape",
        path: [field],
        reason: field in value ? "inherited-field" : "missing-field",
      });
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(value, "formatVersion") &&
    ownDataValue(value, "formatVersion") !== 1
  ) {
    problems.push({
      kind: "invalid-schema-shape",
      path: ["formatVersion"],
      reason: "unsupported-version",
    });
  }

  const objects = ownDataValue(value, "objects");
  if (
    Object.prototype.hasOwnProperty.call(value, "objects") &&
    !isPlainRecord(objects)
  ) {
    problems.push({
      kind: "invalid-schema-shape",
      path: ["objects"],
      reason: "wrong-type",
    });
  }

  if (isPlainRecord(objects)) {
    const registryProblems = Reflect.ownKeys(objects)
      .map((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(objects, key)!;
        const validEntry =
          typeof key === "string" &&
          descriptor.enumerable &&
          "value" in descriptor;
        return validEntry
          ? undefined
          : ({
              kind: "invalid-schema-shape" as const,
              path: ["objects", String(key)],
              reason: "wrong-type" as const,
            } satisfies SemanticProblem);
      })
      .filter((problem) => problem !== undefined)
      .sort((left, right) => {
        const leftKey = String(left.path[1]);
        const rightKey = String(right.path[1]);
        return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
      });
    problems.push(...registryProblems);
  }

  const envelopeFields = [
    ...Object.getOwnPropertyNames(value),
    ...Object.getOwnPropertySymbols(value).map(String),
  ].sort();
  for (const field of envelopeFields) {
    if (field === "formatVersion" || field === "objects") continue;
    problems.push({
      kind: "invalid-schema-shape",
      path: [field],
      reason: "unknown-field",
    });
  }

  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, value: { objects: objects as RawRecord } };
}

function shapeValidatedSnapshot(
  snapshot: unknown,
  registry: ObjectKindRegistry,
): SemanticResult<{
  readonly snapshot: SchemaSnapshot;
  readonly problems: readonly SemanticProblem[];
  readonly rejectedObjectIds: ReadonlySet<ObjectId>;
}> {
  const envelope = validateSnapshotEnvelope(snapshot);
  if (!envelope.ok) return envelope;

  const problems: SemanticProblem[] = [];
  const objects: Record<ObjectId, DatabaseObject> = Object.create(null);
  const rejectedObjectIds = new Set<ObjectId>();

  for (const registryId of Object.keys(envelope.value.objects).sort()) {
    const objectId = registryId as ObjectId;
    const value = ownDataValue(envelope.value.objects, registryId);

    // Keep rejected identities so supported children can still diagnose an
    // invalid declared owner without exposing the rejected value downstream.
    if (!isRecordLike(value)) {
      problems.push({ kind: "unsupported-object-kind", objectId });
      rejectedObjectIds.add(objectId);
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(value, "kind")) {
      problems.push({
        kind: "invalid-object-shape",
        objectId,
        path: ["kind"],
        reason: "kind" in value ? "inherited-field" : "missing-field",
      });
      rejectedObjectIds.add(objectId);
      continue;
    }

    const kind = ownDataValue(value, "kind");
    if (typeof kind !== "string") {
      problems.push({
        kind: "invalid-object-shape",
        objectId,
        path: ["kind"],
        reason: "wrong-type",
      });
      rejectedObjectIds.add(objectId);
      continue;
    }
    if (!isSupportedObjectKind(kind)) {
      problems.push({ kind: "unsupported-object-kind", objectId });
      rejectedObjectIds.add(objectId);
      continue;
    }

    const shaped = registry[kind].validateShape(objectId, value);
    if (!shaped.ok) {
      problems.push(...shaped.problems);
      rejectedObjectIds.add(objectId);
      continue;
    }
    objects[objectId] = shaped.value;
  }

  const orderedObjects: Record<ObjectId, DatabaseObject> = Object.create(null);
  for (const registryId of Object.keys(envelope.value.objects)) {
    const objectId = registryId as ObjectId;
    if (Object.prototype.hasOwnProperty.call(objects, objectId)) {
      orderedObjects[objectId] = objects[objectId]!;
    }
  }

  return {
    ok: true,
    value: {
      snapshot: { formatVersion: 1, objects: orderedObjects },
      problems,
      rejectedObjectIds,
    },
  };
}

function ownObject(
  snapshot: SchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, objectId)
    ? snapshot.objects[objectId]
    : undefined;
}

function dependencyValidationRank(object: DatabaseObject): number {
  return objectOwnerId(object) === undefined ? 0 : 1;
}

function deduplicateProblems(
  problems: readonly SemanticProblem[],
): readonly SemanticProblem[] {
  const seen = new Set<string>();
  return problems.filter((problem) => {
    const key = JSON.stringify(problem, Object.keys(problem).sort());
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function validateSchemaSnapshotWithRegistryUnsafe(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): SemanticResult<ValidatedSchemaSnapshot> {
  const shaped = shapeValidatedSnapshot(snapshot, registry);
  if (!shaped.ok) return shaped;

  const safeSnapshot = shaped.value.snapshot;
  const structural = inspectSchemaSnapshotStructure(
    safeSnapshot,
    shaped.value.rejectedObjectIds,
  );
  const problems: SemanticProblem[] = [
    ...shaped.value.problems,
    ...structural.problems,
  ];
  const declaredOwnership = new Map<ObjectId, ReadonlySet<ObjectId>>();
  const ownershipIndex = buildDirectOwnershipIndex(safeSnapshot);

  for (const [, object] of structural.entries) {
    problems.push(...handlerFor(registry, object).validateProperties(object));
  }

  const dependencyEntries = [...structural.entries].sort(
    (left, right) =>
      dependencyValidationRank(left[1]) - dependencyValidationRank(right[1]) ||
      (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0),
  );

  for (const [, object] of dependencyEntries) {
    const handler = handlerFor(registry, object);
    const dependencyProblems = handler.validateDependencies(
      object,
      safeSnapshot,
    );
    problems.push(...dependencyProblems);

    const declaredReferences = new Set(handler.referencedIds(object));
    for (const problem of dependencyProblems) {
      if (
        problem.kind === "invalid-reference" &&
        !declaredReferences.has(problem.referencedId)
      ) {
        problems.push({
          kind: "invalid-dependency-declaration",
          objectId: object.id,
          dependencyId: problem.referencedId,
          dependencyKind: "reference",
          reason: "missing-declaration",
        });
      }
    }

    for (const referencedId of declaredReferences) {
      const alreadyReported = dependencyProblems.some(
        (problem) =>
          problem.kind === "invalid-reference" &&
          problem.objectId === object.id &&
          problem.referencedId === referencedId,
      );
      if (!ownObject(safeSnapshot, referencedId) && !alreadyReported) {
        problems.push({
          kind: "invalid-reference",
          objectId: object.id,
          referencedId,
        });
      }
    }

    const ownedIds = handler.ownedIds(
      object,
      safeSnapshot,
      ownershipIndex,
    );
    const declaredOwnedIds = new Set(ownedIds);
    declaredOwnership.set(object.id, declaredOwnedIds);
    if (declaredOwnedIds.size !== ownedIds.length) {
      const duplicateId = ownedIds.find(
        (ownedId, index) => ownedIds.indexOf(ownedId) !== index,
      )!;
      problems.push({
        kind: "invalid-dependency-declaration",
        objectId: object.id,
        dependencyId: duplicateId,
        dependencyKind: "ownership",
        reason: "duplicate-declaration",
      });
    }

    for (const ownedId of declaredOwnedIds) {
      const ownedObject = ownObject(safeSnapshot, ownedId);
      problems.push(
        ...(!ownedObject
          ? [
              {
                kind: "invalid-dependency-declaration" as const,
                objectId: object.id,
                dependencyId: ownedId,
                dependencyKind: "ownership" as const,
                reason: "missing-object" as const,
              },
            ]
          : objectOwnerId(ownedObject) !== object.id
            ? [
                {
                  kind: "invalid-dependency-declaration" as const,
                  objectId: object.id,
                  dependencyId: ownedId,
                  dependencyKind: "ownership" as const,
                  reason: "not-direct-child" as const,
                },
              ]
            : []),
      );
    }
  }

  for (const [, object] of structural.entries) {
    const ownerId = objectOwnerId(object);
    if (ownerId === undefined) continue;
    const owner = ownObject(safeSnapshot, ownerId);
    if (!owner || objectOwnerId(owner) !== undefined) continue;

    const declaredOwnedIds = declaredOwnership.get(owner.id);
    if (declaredOwnedIds && !declaredOwnedIds.has(object.id)) {
      problems.push({
        kind: "invalid-dependency-declaration",
        objectId: owner.id,
        dependencyId: object.id,
        dependencyKind: "ownership",
        reason: "missing-declaration",
      });
    }
  }

  problems.push(...structural.addressProblems);

  const uniqueProblems = deduplicateProblems(problems);
  return uniqueProblems.length > 0
    ? { ok: false, problems: uniqueProblems }
    : { ok: true, value: safeSnapshot as ValidatedSchemaSnapshot };
}

export function validateSchemaSnapshotWithRegistry(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): SemanticResult<ValidatedSchemaSnapshot> {
  try {
    return validateSchemaSnapshotWithRegistryUnsafe(snapshot, registry);
  } catch {
    return {
      ok: false,
      problems: [
        {
          kind: "invalid-schema-shape",
          path: [],
          reason: "uninspectable-value",
        },
      ],
    };
  }
}

export function validateSchemaSnapshot(
  snapshot: SchemaSnapshot,
): SemanticResult<ValidatedSchemaSnapshot> {
  return validateSchemaSnapshotWithRegistry(snapshot, objectKindRegistry);
}
