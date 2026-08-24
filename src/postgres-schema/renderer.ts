import {
  handlerFor,
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import type { PostgresRenderingContext } from "../object-kinds/postgres-rendering";
import {
  buildPostgresInvariantProof,
  validatePostgresInvariants,
} from "../object-kinds/postgres-invariants";
import {
  buildDependencyGraph,
  objectAddress,
  validateSchemaSnapshotWithRegistry,
  type ColumnObject,
  type DatabaseObject,
  type ObjectId,
  type SchemaSnapshot,
  type SemanticProblem,
  type TableObject,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";

export interface UnsupportedRenderingProblem {
  readonly kind: "unsupported-rendering";
  readonly reason: string;
  readonly objectIds: readonly ObjectId[];
}

export type RenderSnapshotProblem = SemanticProblem | UnsupportedRenderingProblem;

export type RenderSnapshotResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly problems: readonly RenderSnapshotProblem[] };

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareAddresses(
  left: readonly string[],
  right: readonly string[],
): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const compared = compareText(left[index]!, right[index]!);
    if (compared !== 0) return compared;
  }
  return left.length - right.length;
}

export function postgresObjectComparator(
  snapshot: ValidatedSchemaSnapshot,
  registry: ObjectKindRegistry,
) {
  return (left: DatabaseObject, right: DatabaseObject): number => {
    const namespaceOrder = compareText(left.namespace, right.namespace);
    if (namespaceOrder !== 0) return namespaceOrder;
    const rankOrder =
      handlerFor(registry, left).postgres.sortRank -
      handlerFor(registry, right).postgres.sortRank;
    if (rankOrder !== 0) return rankOrder;
    const leftAddress = objectAddress(snapshot, left.id);
    const rightAddress = objectAddress(snapshot, right.id);
    if (!leftAddress.ok || !rightAddress.ok) return compareText(left.id, right.id);
    return (
      compareAddresses(leftAddress.value, rightAddress.value) ||
      compareText(left.id, right.id)
    );
  };
}

function ownObject(
  snapshot: ValidatedSchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, objectId)
    ? snapshot.objects[objectId]
    : undefined;
}

const postgresIdentifierEncoder = new TextEncoder();
const maxPostgresIdentifierBytes = 63;

function isRenderablePostgresIdentifier(identifier: string): boolean {
  return (
    identifier.length > 0 &&
    !identifier.includes("\0") &&
    isWellFormedUtf16(identifier) &&
    postgresIdentifierEncoder.encode(identifier).length <=
      maxPostgresIdentifierBytes
  );
}

function isWellFormedUtf16(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export function invalidPostgresIdentifierObjectIds(
  ...snapshots: readonly ValidatedSchemaSnapshot[]
): readonly ObjectId[] {
  const invalidIds = new Set<ObjectId>();
  for (const snapshot of snapshots) {
    for (const object of Object.values(snapshot.objects)) {
      if (
        !isRenderablePostgresIdentifier(object.namespace) ||
        !isRenderablePostgresIdentifier(object.name)
      ) {
        invalidIds.add(object.id);
      }
    }
  }
  return [...invalidIds].sort(compareText);
}

export function createPostgresRenderingContext(input: {
  readonly base?: ValidatedSchemaSnapshot;
  readonly target: ValidatedSchemaSnapshot;
  readonly registry: ObjectKindRegistry;
  readonly addedIds?: ReadonlySet<ObjectId>;
  readonly removedIds?: ReadonlySet<ObjectId>;
  readonly recreateFromBaseIds?: ReadonlySet<ObjectId>;
}): PostgresRenderingContext {
  const addedIds = input.addedIds ?? new Set<ObjectId>();
  const removedIds = input.removedIds ?? new Set<ObjectId>();
  const recreateFromBaseIds =
    input.recreateFromBaseIds ?? new Set<ObjectId>();
  const object = (snapshot: ValidatedSchemaSnapshot, objectId: ObjectId) => {
    const value = ownObject(snapshot, objectId);
    if (!value) throw new Error("Validated rendering input must contain its object");
    return value;
  };
  const owner = (
    snapshot: ValidatedSchemaSnapshot,
    value: Exclude<DatabaseObject, TableObject>,
  ): TableObject => {
    const parent = object(snapshot, value.parentId);
    if (parent.kind !== "table") {
      throw new Error("Validated owned objects must belong to tables");
    }
    return parent;
  };
  const childrenByOwner = new Map<ObjectId, Exclude<DatabaseObject, TableObject>[]>();
  for (const candidate of Object.values(input.target.objects)) {
    if (!("parentId" in candidate)) continue;
    const children = childrenByOwner.get(candidate.parentId) ?? [];
    children.push(candidate);
    childrenByOwner.set(candidate.parentId, children);
  }
  const invariantProof = buildPostgresInvariantProof(
    input.target,
    input.registry,
  );

  let context: PostgresRenderingContext;
  context = {
    ...(input.base === undefined ? {} : { base: input.base }),
    target: input.target,
    addedIds,
    removedIds,
    recreateFromBaseIds,
    object,
    owner,
    currentOwner: (value) => {
      const current = ownObject(input.target, value.parentId);
      if (current?.kind === "table") return current;
      if (!input.base) {
        throw new Error("Removed objects require a base rendering snapshot");
      }
      return owner(input.base, value);
    },
    inlineDefinitions: (tableId) => {
      const table = object(input.target, tableId);
      if (table.kind !== "table") return [];
      return (childrenByOwner.get(tableId) ?? [])
        .filter((candidate) =>
          Boolean(handlerFor(input.registry, candidate).postgres.inlineDefinition),
        )
        .sort((left, right) => {
          const leftPolicy = handlerFor(input.registry, left).postgres;
          const rightPolicy = handlerFor(input.registry, right).postgres;
          return (
            leftPolicy.sortRank - rightPolicy.sortRank ||
            (leftPolicy.inlineOrder?.(left) ?? 0) -
              (rightPolicy.inlineOrder?.(right) ?? 0) ||
            postgresObjectComparator(input.target, input.registry)(left, right)
          );
        })
        .map((candidate) =>
          handlerFor(input.registry, candidate).postgres.inlineDefinition!(
            candidate,
            context,
          ),
        );
    },
    preservesSharedColumnOrder: (column: ColumnObject) => {
      if (!input.base) return false;
      const baseColumn = ownObject(input.base, column.id);
      if (baseColumn?.kind !== "column") return false;
      const baseOwner = ownObject(input.base, baseColumn.parentId);
      const targetOwner = ownObject(input.target, column.parentId);
      if (baseOwner?.kind !== "table" || targetOwner?.kind !== "table") return false;
      const shared = new Set(
        baseOwner.columnIds.filter((columnId) =>
          targetOwner.columnIds.includes(columnId),
        ),
      );
      const before = baseOwner.columnIds.filter((columnId) => shared.has(columnId));
      const after = targetOwner.columnIds.filter((columnId) => shared.has(columnId));
      return before.every((columnId, index) => columnId === after[index]);
    },
    isInvariantDependency: (objectId) =>
      invariantProof.isDependency(objectId),
  };
  return context;
}

export function renderSnapshot(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry = objectKindRegistry,
): RenderSnapshotResult {
  const validated = validateSchemaSnapshotWithRegistry(snapshot, registry);
  if (!validated.ok) return validated;
  const invariantProblems = validatePostgresInvariants([validated.value], registry);
  if (invariantProblems.length > 0) {
    return { ok: false, problems: invariantProblems };
  }
  const invalidIdentifierIds = invalidPostgresIdentifierObjectIds(
    validated.value,
  );
  if (invalidIdentifierIds.length > 0) {
    return {
      ok: false,
      problems: [
        {
          kind: "unsupported-rendering",
          reason: "invalid-postgres-identifier",
          objectIds: invalidIdentifierIds,
        },
      ],
    };
  }
  const graph = buildDependencyGraph(validated.value, registry);
  if (!graph.ok) return graph;
  const creationOrder = graph.value.creationOrder();
  if (!creationOrder.ok) return creationOrder;

  const context = createPostgresRenderingContext({
    target: validated.value,
    registry,
  });
  const compareObjects = postgresObjectComparator(validated.value, registry);
  const fragments = Object.values(validated.value.objects)
    .map((object) => ({
      object,
      fragment: handlerFor(registry, object).postgres.fullSchema(object, context),
    }))
    .filter(
      (entry): entry is typeof entry & {
        readonly fragment: { readonly phase: number; readonly sql: string };
      } => entry.fragment !== undefined,
    )
    .sort(
      (left, right) =>
        left.fragment.phase - right.fragment.phase ||
        compareObjects(left.object, right.object),
    );
  return {
    ok: true,
    value:
      fragments.length === 0
        ? ""
        : `${fragments.map(({ fragment }) => fragment.sql).join("\n\n")}\n`,
  };
}
