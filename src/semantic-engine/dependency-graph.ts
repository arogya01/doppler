import {
  handlerFor,
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import type { ObjectId } from "./ids";
import {
  objectAddress,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from "./model";
import type { SemanticResult } from "./result";
import { validateSchemaSnapshotWithRegistry } from "./validate";

export interface DependencyGraph {
  ownedClosure(ownerId: ObjectId): readonly ObjectId[];
  shortestReferencePath(
    fromId: ObjectId,
    toId: ObjectId,
  ): readonly ObjectId[] | undefined;
  shortestDependencyPath(
    fromId: ObjectId,
    toId: ObjectId,
  ): readonly ObjectId[] | undefined;
  creationOrder(): SemanticResult<readonly ObjectId[]>;
  removalOrder(): SemanticResult<readonly ObjectId[]>;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareAddresses(
  left: readonly string[],
  right: readonly string[],
): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const result = compareCodeUnits(left[index]!, right[index]!);
    if (result !== 0) return result;
  }
  return left.length - right.length;
}

function objectComparator(snapshot: ValidatedSchemaSnapshot) {
  return (left: ObjectId, right: ObjectId): number => {
    const leftAddress = objectAddress(snapshot, left);
    const rightAddress = objectAddress(snapshot, right);
    if (!leftAddress.ok || !rightAddress.ok) return compareCodeUnits(left, right);
    return (
      compareAddresses(leftAddress.value, rightAddress.value) ||
      compareCodeUnits(left, right)
    );
  };
}

function shortestPath(
  edges: ReadonlyMap<ObjectId, readonly ObjectId[]>,
  fromId: ObjectId,
  toId: ObjectId,
): readonly ObjectId[] | undefined {
  const pending: ObjectId[][] = [[fromId]];
  const visited = new Set<ObjectId>([fromId]);

  while (pending.length > 0) {
    const path = pending.shift()!;
    const currentId = path.at(-1)!;

    if (currentId === toId) return path;

    for (const nextId of edges.get(currentId) ?? []) {
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      pending.push([...path, nextId]);
    }
  }

  return undefined;
}

function dependencyCycleIds(
  edges: ReadonlyMap<ObjectId, readonly ObjectId[]>,
  objectIds: readonly ObjectId[],
  compareObjects: (left: ObjectId, right: ObjectId) => number,
): readonly ObjectId[] {
  const visited = new Set<ObjectId>();
  const finishingOrder: ObjectId[] = [];
  const reverseEdges = new Map<ObjectId, ObjectId[]>();
  const cycleIds = new Set<ObjectId>();

  for (const objectId of objectIds) reverseEdges.set(objectId, []);
  for (const [objectId, dependencies] of edges) {
    for (const dependencyId of dependencies) {
      reverseEdges.get(dependencyId)!.push(objectId);
    }
  }
  for (const dependents of reverseEdges.values()) {
    dependents.sort(compareObjects);
  }

  for (const startId of objectIds) {
    if (visited.has(startId)) continue;
    visited.add(startId);
    const stack: { objectId: ObjectId; nextIndex: number }[] = [
      { objectId: startId, nextIndex: 0 },
    ];

    while (stack.length > 0) {
      const frame = stack.at(-1)!;
      const dependencies = edges.get(frame.objectId) ?? [];
      const dependencyId = dependencies[frame.nextIndex];
      if (dependencyId !== undefined) {
        frame.nextIndex += 1;
        if (!visited.has(dependencyId)) {
          visited.add(dependencyId);
          stack.push({ objectId: dependencyId, nextIndex: 0 });
        }
      } else {
        finishingOrder.push(frame.objectId);
        stack.pop();
      }
    }
  }

  const assigned = new Set<ObjectId>();
  for (const startId of finishingOrder.reverse()) {
    if (assigned.has(startId)) continue;
    const component: ObjectId[] = [];
    const pending = [startId];
    assigned.add(startId);

    while (pending.length > 0) {
      const objectId = pending.pop()!;
      component.push(objectId);
      for (const dependentId of reverseEdges.get(objectId) ?? []) {
        if (assigned.has(dependentId)) continue;
        assigned.add(dependentId);
        pending.push(dependentId);
      }
    }

    if (
      component.length > 1 ||
      (edges.get(startId) ?? []).includes(startId)
    ) {
      for (const cycleId of component) cycleIds.add(cycleId);
    }
  }

  return [...cycleIds].sort(compareObjects);
}

export function buildDependencyGraph(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry = objectKindRegistry,
): SemanticResult<DependencyGraph> {
  const validated = validateSchemaSnapshotWithRegistry(snapshot, registry);

  if (!validated.ok) return validated;

  const referenceEdges = new Map<ObjectId, readonly ObjectId[]>();
  const ownershipEdges = new Map<ObjectId, readonly ObjectId[]>();
  const creationDependencies = new Map<ObjectId, readonly ObjectId[]>();
  const compareObjects = objectComparator(validated.value);

  for (const objectId of (Object.keys(snapshot.objects) as ObjectId[]).sort(
    compareObjects,
  )) {
    const object = snapshot.objects[objectId]!;
    const handler = handlerFor(registry, object);
    const references = [...new Set(handler.referencedIds(object))].sort(
      compareObjects,
    );
    const owned = [...new Set(handler.ownedIds(object, snapshot))].sort(
      compareObjects,
    );
    referenceEdges.set(objectId, references);
    ownershipEdges.set(objectId, owned);

    creationDependencies.set(objectId, references);
  }

  for (const [ownerId, ownedIds] of ownershipEdges) {
    for (const ownedId of ownedIds) {
      creationDependencies.set(
        ownedId,
        [
          ...new Set([
            ...(creationDependencies.get(ownedId) ?? []),
            ownerId,
          ]),
        ].sort(compareObjects),
      );
    }
  }

  const orderedIds = [...creationDependencies.keys()].sort(compareObjects);

  const creationOrder = (): SemanticResult<readonly ObjectId[]> => {
    const remainingDependencies = new Map<ObjectId, Set<ObjectId>>();
    const dependents = new Map<ObjectId, Set<ObjectId>>();

    for (const objectId of orderedIds) {
      const dependencies = new Set(creationDependencies.get(objectId) ?? []);
      remainingDependencies.set(objectId, dependencies);
      for (const dependencyId of dependencies) {
        const current = dependents.get(dependencyId) ?? new Set<ObjectId>();
        current.add(objectId);
        dependents.set(dependencyId, current);
      }
    }

    const ready = orderedIds.filter(
      (objectId) => remainingDependencies.get(objectId)!.size === 0,
    );
    const result: ObjectId[] = [];

    while (ready.length > 0) {
      ready.sort(compareObjects);
      const objectId = ready.shift()!;
      result.push(objectId);

      for (const dependentId of [...(dependents.get(objectId) ?? [])].sort(
        compareObjects,
      )) {
        const dependencies = remainingDependencies.get(dependentId)!;
        dependencies.delete(objectId);
        if (dependencies.size === 0) ready.push(dependentId);
      }
    }

    if (result.length !== orderedIds.length) {
      const cycleIds = dependencyCycleIds(
        creationDependencies,
        orderedIds,
        compareObjects,
      );
      return {
        ok: false,
        problems: [
          {
            kind: "dependency-cycle",
            objectIds: cycleIds,
          },
        ],
      };
    }

    return { ok: true, value: result };
  };

  return {
    ok: true,
    value: {
      ownedClosure: (ownerId) => {
        const result: ObjectId[] = [];
        const pending = [ownerId];
        const visited = new Set<ObjectId>();

        while (pending.length > 0) {
          const objectId = pending.shift()!;
          if (visited.has(objectId)) continue;
          visited.add(objectId);
          result.push(objectId);
          pending.push(...(ownershipEdges.get(objectId) ?? []));
        }

        return result;
      },
      shortestReferencePath: (fromId, toId) =>
        shortestPath(referenceEdges, fromId, toId),
      shortestDependencyPath: (fromId, toId) =>
        shortestPath(creationDependencies, fromId, toId),
      creationOrder,
      removalOrder: () => {
        const creation = creationOrder();
        return creation.ok
          ? { ok: true, value: [...creation.value].reverse() }
          : creation;
      },
    },
  };
}
