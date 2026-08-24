import { handlerFor, type ObjectKindRegistry } from "../object-kinds/registry";
import type { ObjectId } from "./ids";
import type { SchemaSnapshot } from "./model";
import type { InvalidSchemaInvariantProblem } from "./result";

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

export interface SemanticInvariantProof {
  readonly problems: readonly InvalidSchemaInvariantProblem[];
  providerIds(objectId: ObjectId): readonly ObjectId[];
  endpointColumnIds(objectId: ObjectId): readonly ObjectId[];
  isDependency(objectId: ObjectId): boolean;
}

export function buildSemanticInvariantProof(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): SemanticInvariantProof {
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
  const problems: InvalidSchemaInvariantProblem[] = [];

  for (const object of Object.values(snapshot.objects).sort((left, right) =>
    compareText(left.id, right.id),
  )) {
    for (const claim of handlerFor(registry, object).semanticInvariantClaims(
      object,
      snapshot,
    )) {
      switch (claim.kind) {
        case "primary-key-owner":
          addToGroup(primaryKeys, claim.ownerId, object.id);
          break;
        case "unique-column-tuple":
          addToGroup(
            uniqueProviders,
            tupleKey(claim.tableId, claim.columnIds),
            object.id,
          );
          break;
        case "foreign-key-target":
          foreignKeyTargets.push({
            objectId: object.id,
            tableId: claim.tableId,
            columnIds: [...claim.columnIds],
          });
          break;
        case "foreign-key-endpoints":
          foreignKeyEndpoints.set(object.id, {
            localColumnIds: [...claim.localColumnIds],
            referencedColumnIds: [...claim.referencedColumnIds],
          });
          break;
        case "violation":
          problems.push({
            ...claim.problem,
            objectIds: [...claim.problem.objectIds],
          });
          break;
      }
    }
  }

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
    const targetTable = snapshot.objects[target.tableId];
    const targetColumnsExist = target.columnIds.every((columnId) => {
      const column = snapshot.objects[columnId];
      return column?.kind === "column" && column.parentId === target.tableId;
    });
    // Shape/reference validation owns missing endpoints. Skipping this derived
    // rule keeps the more precise invalid-reference evidence at that boundary.
    if (targetTable?.kind !== "table" || !targetColumnsExist) continue;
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
    providerIds: (objectId) => [
      ...(providersByForeignKey.get(objectId) ?? []),
    ],
    endpointColumnIds: (objectId) => {
      const endpoints = foreignKeyEndpoints.get(objectId);
      return endpoints === undefined
        ? []
        : [...endpoints.localColumnIds, ...endpoints.referencedColumnIds];
    },
    isDependency: (objectId) => dependencyObjectIds.has(objectId),
  };
}

export function validateSemanticInvariants(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): readonly InvalidSchemaInvariantProblem[] {
  return buildSemanticInvariantProof(snapshot, registry).problems;
}
