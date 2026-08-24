import { handlerFor, type ObjectKindRegistry } from "../object-kinds/registry";
import type {
  InvalidSchemaInvariantProblem,
  ObjectId,
  SchemaSnapshot,
} from "../semantic-engine";

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function tupleKey(tableId: ObjectId, columnIds: readonly ObjectId[]): string {
  return JSON.stringify([tableId, [...columnIds].sort(compareText)]);
}

function addToGroup(
  groups: Map<string, ObjectId[]>,
  key: string,
  objectId: ObjectId,
): void {
  const group = groups.get(key) ?? [];
  group.push(objectId);
  groups.set(key, group);
}

function collisionProblems(
  rule: "relation-name-collision" | "constraint-name-collision",
  groups: ReadonlyMap<string, readonly ObjectId[]>,
): readonly InvalidSchemaInvariantProblem[] {
  const problems: InvalidSchemaInvariantProblem[] = [];
  for (const key of [...groups.keys()].sort(compareText)) {
    const objectIds = [...groups.get(key)!].sort(compareText);
    for (const objectId of objectIds.slice(1)) {
      problems.push({
        kind: "invalid-schema-invariant",
        rule,
        objectIds: [objectIds[0]!, objectId],
      });
    }
  }
  return problems;
}

function invariantProblemsForSnapshot(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): readonly InvalidSchemaInvariantProblem[] {
  const relations = new Map<string, ObjectId[]>();
  const constraints = new Map<string, ObjectId[]>();
  const primaryKeys = new Map<ObjectId, ObjectId[]>();
  const uniqueTuples = new Set<string>();
  const foreignKeyTargets: {
    readonly objectId: ObjectId;
    readonly tableId: ObjectId;
    readonly columnIds: readonly ObjectId[];
  }[] = [];

  for (const object of Object.values(snapshot.objects).sort((left, right) =>
    compareText(left.id, right.id),
  )) {
    const claims = handlerFor(registry, object).postgres.invariantClaims(
      object,
      snapshot,
    );
    if (claims.relationName !== undefined) {
      addToGroup(
        relations,
        JSON.stringify([object.namespace, claims.relationName]),
        object.id,
      );
    }
    if (claims.constraint !== undefined) {
      addToGroup(
        constraints,
        JSON.stringify([claims.constraint.ownerId, claims.constraint.name]),
        object.id,
      );
    }
    if (claims.primaryKeyOwnerId !== undefined) {
      addToGroup(primaryKeys, claims.primaryKeyOwnerId, object.id);
    }
    if (claims.uniqueColumnTuple !== undefined) {
      uniqueTuples.add(
        tupleKey(
          claims.uniqueColumnTuple.tableId,
          claims.uniqueColumnTuple.columnIds,
        ),
      );
    }
    if (claims.foreignKeyTarget !== undefined) {
      foreignKeyTargets.push({
        objectId: object.id,
        ...claims.foreignKeyTarget,
      });
    }
  }

  const problems: InvalidSchemaInvariantProblem[] = [
    ...collisionProblems("relation-name-collision", relations),
    ...collisionProblems("constraint-name-collision", constraints),
  ];
  for (const tableId of [...primaryKeys.keys()].sort(compareText)) {
    const keys = [...primaryKeys.get(tableId)!].sort(compareText);
    if (keys.length > 1) {
      problems.push({
        kind: "invalid-schema-invariant",
        rule: "multiple-primary-keys",
        objectIds: [tableId, ...keys],
      });
    }
  }
  for (const target of foreignKeyTargets.sort((left, right) =>
    compareText(left.objectId, right.objectId),
  )) {
    if (!uniqueTuples.has(tupleKey(target.tableId, target.columnIds))) {
      problems.push({
        kind: "invalid-schema-invariant",
        rule: "foreign-key-target-not-unique",
        objectIds: [target.objectId, target.tableId],
      });
    }
  }
  return problems;
}

export function validatePostgresInvariants(
  snapshots: readonly SchemaSnapshot[],
  registry: ObjectKindRegistry,
): readonly InvalidSchemaInvariantProblem[] {
  const unique = new Map<string, InvalidSchemaInvariantProblem>();
  for (const snapshot of snapshots) {
    for (const problem of invariantProblemsForSnapshot(snapshot, registry)) {
      unique.set(JSON.stringify(problem), problem);
    }
  }
  return [...unique.values()];
}
