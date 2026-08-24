import type { ObjectId } from "../semantic-engine/ids";
import type { SchemaSnapshot } from "../semantic-engine/model";
import type { InvalidSchemaInvariantProblem } from "../semantic-engine/result";
import { handlerFor, type ObjectKindRegistry } from "./registry";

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

export interface PostgresInvariantProof {
  readonly problems: readonly InvalidSchemaInvariantProblem[];
  providerIds(objectId: ObjectId): readonly ObjectId[];
  endpointColumnIds(objectId: ObjectId): readonly ObjectId[];
  isDependency(objectId: ObjectId): boolean;
}

export function buildPostgresInvariantProof(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): PostgresInvariantProof {
  const relations = new Map<string, ObjectId[]>();
  const constraints = new Map<string, ObjectId[]>();
  const primaryKeys = new Map<ObjectId, ObjectId[]>();
  const uniqueProviders = new Map<string, ObjectId[]>();
  const foreignKeyTargets: {
    readonly objectId: ObjectId;
    readonly tableId: ObjectId;
    readonly columnIds: readonly ObjectId[];
  }[] = [];
  const foreignKeyEndpoints = new Map<
    ObjectId,
    {
      readonly localColumnIds: readonly ObjectId[];
      readonly referencedColumnIds: readonly ObjectId[];
    }
  >();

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
      addToGroup(
        uniqueProviders,
        tupleKey(
          claims.uniqueColumnTuple.tableId,
          claims.uniqueColumnTuple.columnIds,
        ),
        object.id,
      );
    }
    if (claims.foreignKeyTarget !== undefined) {
      foreignKeyTargets.push({
        objectId: object.id,
        ...claims.foreignKeyTarget,
      });
    }
    if (claims.foreignKeyEndpoints !== undefined) {
      foreignKeyEndpoints.set(object.id, claims.foreignKeyEndpoints);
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

  const providersByForeignKey = new Map<ObjectId, readonly ObjectId[]>();
  for (const target of foreignKeyTargets.sort((left, right) =>
    compareText(left.objectId, right.objectId),
  )) {
    const providers = [...(uniqueProviders.get(
      tupleKey(target.tableId, target.columnIds),
    ) ?? [])].sort(compareText);
    if (providers.length === 0) {
      problems.push({
        kind: "invalid-schema-invariant",
        rule: "foreign-key-target-not-unique",
        objectIds: [target.objectId, target.tableId],
      });
    } else {
      providersByForeignKey.set(target.objectId, providers);
    }
  }

  for (const [foreignKeyId, endpoints] of [...foreignKeyEndpoints].sort(
    ([left], [right]) => compareText(left, right),
  )) {
    const mismatchedIds: ObjectId[] = [];
    for (let index = 0; index < endpoints.localColumnIds.length; index += 1) {
      const localColumnId = endpoints.localColumnIds[index]!;
      const referencedColumnId = endpoints.referencedColumnIds[index]!;
      const localColumn = snapshot.objects[localColumnId];
      const referencedColumn = snapshot.objects[referencedColumnId];
      if (
        localColumn?.kind === "column" &&
        referencedColumn?.kind === "column" &&
        localColumn.dataType !== referencedColumn.dataType
      ) {
        mismatchedIds.push(localColumnId, referencedColumnId);
      }
    }
    if (mismatchedIds.length > 0) {
      problems.push({
        kind: "invalid-schema-invariant",
        rule: "foreign-key-type-mismatch",
        objectIds: [foreignKeyId, ...mismatchedIds],
      });
    }
  }

  const dependencyObjectIds = new Set(
    [...providersByForeignKey.values()].flat(),
  );
  return {
    problems,
    providerIds: (objectId) => providersByForeignKey.get(objectId) ?? [],
    endpointColumnIds: (objectId) => {
      const endpoints = foreignKeyEndpoints.get(objectId);
      return endpoints === undefined
        ? []
        : [...endpoints.localColumnIds, ...endpoints.referencedColumnIds];
    },
    isDependency: (objectId) => dependencyObjectIds.has(objectId),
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
