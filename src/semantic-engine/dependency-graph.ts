import {
  handlerFor,
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import { buildPostgresInvariantProof } from "../object-kinds/postgres-invariants";
import type { ObjectId } from "./ids";
import {
  buildDirectOwnershipIndex,
  objectAddress,
  type SchemaSnapshot,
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

function objectComparator(
  addressKeys: ReadonlyMap<ObjectId, readonly string[]>,
) {
  return (left: ObjectId, right: ObjectId): number => {
    const leftAddress = addressKeys.get(left);
    const rightAddress = addressKeys.get(right);
    if (!leftAddress || !rightAddress) return compareCodeUnits(left, right);
    return (
      compareAddresses(leftAddress, rightAddress) ||
      compareCodeUnits(left, right)
    );
  };
}

function shortestPath(
  edges: ReadonlyMap<ObjectId, readonly ObjectId[]>,
  fromId: ObjectId,
  toId: ObjectId,
): readonly ObjectId[] | undefined {
  if (!edges.has(fromId) || !edges.has(toId)) return undefined;
  if (fromId === toId) return [fromId];

  const pending: ObjectId[] = [fromId];
  const predecessor = new Map<ObjectId, ObjectId | undefined>([
    [fromId, undefined],
  ]);

  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    const currentId = pending[cursor]!;

    for (const nextId of edges.get(currentId) ?? []) {
      if (predecessor.has(nextId)) continue;
      predecessor.set(nextId, currentId);

      if (nextId === toId) {
        const reversedPath: ObjectId[] = [toId];
        let predecessorId: ObjectId | undefined = currentId;
        while (predecessorId !== undefined) {
          reversedPath.push(predecessorId);
          predecessorId = predecessor.get(predecessorId);
        }
        return reversedPath.reverse();
      }

      pending.push(nextId);
    }
  }

  return undefined;
}

class ObjectIdMinHeap {
  readonly #values: ObjectId[] = [];

  constructor(
    private readonly compare: (left: ObjectId, right: ObjectId) => number,
  ) {}

  get size(): number {
    return this.#values.length;
  }

  push(value: ObjectId): void {
    let index = this.#values.push(value) - 1;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      if (this.compare(this.#values[parentIndex]!, value) <= 0) break;
      this.#values[index] = this.#values[parentIndex]!;
      index = parentIndex;
    }
    this.#values[index] = value;
  }

  pop(): ObjectId | undefined {
    const first = this.#values[0];
    const last = this.#values.pop();
    if (first === undefined || last === undefined || this.#values.length === 0) {
      return first;
    }

    let index = 0;
    while (true) {
      const leftIndex = index * 2 + 1;
      if (leftIndex >= this.#values.length) break;
      const rightIndex = leftIndex + 1;
      const smallerChildIndex =
        rightIndex < this.#values.length &&
        this.compare(
          this.#values[rightIndex]!,
          this.#values[leftIndex]!,
        ) < 0
          ? rightIndex
          : leftIndex;
      if (this.compare(last, this.#values[smallerChildIndex]!) <= 0) break;
      this.#values[index] = this.#values[smallerChildIndex]!;
      index = smallerChildIndex;
    }
    this.#values[index] = last;
    return first;
  }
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
  const safeSnapshot = validated.value;
  const postgresProof = buildPostgresInvariantProof(safeSnapshot, registry);

  const referenceEdges = new Map<ObjectId, readonly ObjectId[]>();
  const ownershipEdges = new Map<ObjectId, readonly ObjectId[]>();
  const creationDependencies = new Map<ObjectId, readonly ObjectId[]>();
  const addressKeys = new Map<ObjectId, readonly string[]>();

  for (const objectId of Object.keys(safeSnapshot.objects) as ObjectId[]) {
    const address = objectAddress(safeSnapshot, objectId);
    if (!address.ok) return address;
    addressKeys.set(objectId, Object.freeze([...address.value]));
  }

  const compareObjects = objectComparator(addressKeys);
  const ownershipIndex = buildDirectOwnershipIndex(safeSnapshot);

  for (const objectId of (
    Object.keys(safeSnapshot.objects) as ObjectId[]
  ).sort(compareObjects)) {
    const object = safeSnapshot.objects[objectId]!;
    const handler = handlerFor(registry, object);
    const references = [
      ...new Set([
        ...handler.referencedIds(object),
        ...postgresProof.dependencyIds(object.id),
      ]),
    ].sort(compareObjects);
    const owned = [
      ...new Set(handler.ownedIds(object, safeSnapshot, ownershipIndex)),
    ].sort(compareObjects);
    referenceEdges.set(objectId, Object.freeze([...references]));
    ownershipEdges.set(objectId, Object.freeze([...owned]));

    creationDependencies.set(objectId, Object.freeze([...references]));
  }

  for (const [ownerId, ownedIds] of ownershipEdges) {
    for (const ownedId of ownedIds) {
      creationDependencies.set(
        ownedId,
        Object.freeze([
          ...new Set([
            ...(creationDependencies.get(ownedId) ?? []),
            ownerId,
          ]),
        ].sort(compareObjects)),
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

    const ready = new ObjectIdMinHeap(compareObjects);
    for (const objectId of orderedIds) {
      if (remainingDependencies.get(objectId)!.size === 0) {
        ready.push(objectId);
      }
    }
    const result: ObjectId[] = [];

    while (ready.size > 0) {
      const objectId = ready.pop()!;
      result.push(objectId);

      for (const dependentId of dependents.get(objectId) ?? []) {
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
        if (!ownershipEdges.has(ownerId)) return [];

        const result: ObjectId[] = [];
        const pending = [ownerId];
        const visited = new Set<ObjectId>();

        for (let cursor = 0; cursor < pending.length; cursor += 1) {
          const objectId = pending[cursor]!;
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
