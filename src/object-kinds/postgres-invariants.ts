import type { ObjectId } from "../semantic-engine/ids";
import {
  buildSemanticInvariantProof,
  type SemanticInvariantProof,
} from "../semantic-engine/invariants";
import type { SchemaSnapshot } from "../semantic-engine/model";
import type { InvalidSchemaInvariantProblem } from "../semantic-engine/result";
import { handlerFor, type ObjectKindRegistry } from "./registry";

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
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

export interface PostgresInvariantProof extends SemanticInvariantProof {}

export function buildPostgresInvariantProof(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): PostgresInvariantProof {
  const semantic = buildSemanticInvariantProof(snapshot, registry);
  const relations = new Map<string, ObjectId[]>();
  const constraints = new Map<string, ObjectId[]>();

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
  }

  return {
    problems: [
      ...collisionProblems("relation-name-collision", relations),
      ...collisionProblems("constraint-name-collision", constraints),
      ...semantic.problems,
    ],
    providerIds: semantic.providerIds,
    endpointColumnIds: semantic.endpointColumnIds,
    isDependency: semantic.isDependency,
  };
}

export function validatePostgresInvariants(
  snapshots: readonly SchemaSnapshot[],
  registry: ObjectKindRegistry,
): readonly InvalidSchemaInvariantProblem[] {
  const unique = new Map<string, InvalidSchemaInvariantProblem>();
  for (const snapshot of snapshots) {
    for (const problem of buildPostgresInvariantProof(snapshot, registry)
      .problems) {
      unique.set(JSON.stringify(problem), problem);
    }
  }
  return [...unique.values()];
}
