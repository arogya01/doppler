import {
  handlerFor,
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import type { ObjectId } from "./ids";
import {
  inspectSchemaSnapshotStructure,
  objectOwnerId,
  type DatabaseObject,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from "./model";
import type { SemanticProblem, SemanticResult } from "./result";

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

export function validateSchemaSnapshotWithRegistry(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): SemanticResult<ValidatedSchemaSnapshot> {
  const structural = inspectSchemaSnapshotStructure(snapshot);
  const problems: SemanticProblem[] = [...structural.problems];
  const declaredOwnership = new Map<ObjectId, ReadonlySet<ObjectId>>();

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
    const dependencyProblems = handler.validateDependencies(object, snapshot);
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
      if (!ownObject(snapshot, referencedId) && !alreadyReported) {
        problems.push({
          kind: "invalid-reference",
          objectId: object.id,
          referencedId,
        });
      }
    }

    const ownedIds = handler.ownedIds(object, snapshot);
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
      const ownedObject = ownObject(snapshot, ownedId);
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
    const owner = ownObject(snapshot, ownerId);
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
    : { ok: true, value: snapshot as ValidatedSchemaSnapshot };
}

export function validateSchemaSnapshot(
  snapshot: SchemaSnapshot,
): SemanticResult<ValidatedSchemaSnapshot> {
  return validateSchemaSnapshotWithRegistry(snapshot, objectKindRegistry);
}
