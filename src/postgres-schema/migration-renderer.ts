import {
  handlerFor,
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  buildDependencyGraph,
  type ObjectId,
  type SemanticChange,
  type SemanticDiff,
  type SemanticProblem,
} from "../semantic-engine";
import {
  createPostgresRenderingContext,
  invalidPostgresIdentifierObjectIds,
  postgresObjectComparator,
  type UnsupportedRenderingProblem,
} from "./renderer";
import type { DatabaseObject } from "../semantic-engine/model";
import { validatePostgresInvariants } from "../object-kinds/postgres-invariants";

export type MigrationRenderingProblem = SemanticProblem | UnsupportedRenderingProblem;

export type RenderMigrationResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly problems: readonly MigrationRenderingProblem[] };

type AddedChange = Extract<SemanticChange, { readonly kind: "added" }>;
type RemovedChange = Extract<SemanticChange, { readonly kind: "removed" }>;
type RenamedChange = Extract<SemanticChange, { readonly kind: "renamed" }>;
type PropertyChange = Extract<SemanticChange, { readonly kind: "property-changed" }>;

function rankByOrder(order: readonly ObjectId[]): ReadonlyMap<ObjectId, number> {
  return new Map(order.map((objectId, index) => [objectId, index]));
}

function compareIds(left: ObjectId, right: ObjectId): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareByRank(ranks: ReadonlyMap<ObjectId, number>) {
  return (left: { readonly objectId: ObjectId }, right: { readonly objectId: ObjectId }) =>
    (ranks.get(left.objectId) ?? Number.MAX_SAFE_INTEGER) -
      (ranks.get(right.objectId) ?? Number.MAX_SAFE_INTEGER) ||
    compareIds(left.objectId, right.objectId);
}

function unsupported(
  reason: string,
  objectIds: readonly ObjectId[],
): UnsupportedRenderingProblem {
  return { kind: "unsupported-rendering", reason, objectIds };
}

function planRenames(
  changes: readonly RenamedChange[],
  diff: SemanticDiff,
  registry: ObjectKindRegistry,
  context: ReturnType<typeof createPostgresRenderingContext>,
):
  | { readonly ok: true; readonly statements: readonly string[] }
  | { readonly ok: false; readonly problem: UnsupportedRenderingProblem } {
  const plans = changes.map((change) => {
    const base = diff.base.objects[change.objectId]!;
    const target = diff.target.objects[change.objectId]!;
    const policy = handlerFor(registry, target).postgres;
    return {
      objectId: change.objectId,
      ...policy.renamed(
        base as typeof target,
        target,
        context,
      ),
    };
  });
  const occupied = new Map<string, ObjectId>();
  for (const object of Object.values(diff.base.objects)) {
    const identity = handlerFor(registry, object).postgres.renameIdentity(
      object,
      context,
    );
    occupied.set(JSON.stringify([identity.scope, identity.name]), object.id);
  }

  const pending = new Map(plans.map((plan) => [plan.objectId, plan]));
  const compareObjects = postgresObjectComparator(diff.target, registry);
  const statements: string[] = [];
  while (pending.size > 0) {
    const ready = [...pending.values()]
      .filter((plan) => {
        const occupant = occupied.get(JSON.stringify([plan.scope, plan.to]));
        if (occupant !== undefined && occupant !== plan.objectId) return false;
        const target = diff.target.objects[plan.objectId]!;
        return !("parentId" in target && pending.has(target.parentId));
      })
      .sort((left, right) =>
        compareObjects(
          diff.target.objects[left.objectId]!,
          diff.target.objects[right.objectId]!,
        ),
      );
    if (ready.length === 0) {
      return {
        ok: false,
        problem: unsupported(
          "transient-rename-collision",
          [...pending.keys()].sort(compareIds),
        ),
      };
    }
    for (const plan of ready) {
      statements.push(plan.sql);
      occupied.delete(JSON.stringify([plan.scope, plan.from]));
      occupied.set(JSON.stringify([plan.scope, plan.to]), plan.objectId);
      pending.delete(plan.objectId);
    }
  }
  return { ok: true, statements };
}

interface RelationState {
  readonly objectId: ObjectId;
  readonly namespace: string;
  readonly name: string;
}

interface NamespaceRelocationPlan {
  readonly objectId: ObjectId;
  readonly fromNamespace: string;
  readonly toNamespace: string;
  readonly relationIds: ReadonlySet<ObjectId>;
  readonly sql: string;
}

function relationNameAfterRenames(
  base: DatabaseObject,
  diff: SemanticDiff,
  registry: ObjectKindRegistry,
  recreateFromBaseIds: ReadonlySet<ObjectId>,
): string | undefined {
  const baseName = handlerFor(registry, base).postgres.invariantClaims(
    base,
    diff.base,
  ).relationName;
  if (baseName === undefined || recreateFromBaseIds.has(base.id)) return baseName;
  const target = diff.target.objects[base.id];
  return target === undefined
    ? baseName
    : handlerFor(registry, target).postgres.invariantClaims(target, diff.target)
        .relationName ?? baseName;
}

function relationKey(namespace: string, name: string): string {
  return JSON.stringify([namespace, name]);
}

function planNamespaceRelocations(
  properties: readonly PropertyChange[],
  diff: SemanticDiff,
  registry: ObjectKindRegistry,
  context: ReturnType<typeof createPostgresRenderingContext>,
  recreateFromBaseIds: ReadonlySet<ObjectId>,
):
  | { readonly ok: true; readonly statements: readonly string[] }
  | { readonly ok: false; readonly problem: UnsupportedRenderingProblem } {
  const relationStates = new Map<ObjectId, RelationState>();
  const occupied = new Map<string, Set<ObjectId>>();
  for (const object of Object.values(diff.base.objects)) {
    const name = relationNameAfterRenames(
      object,
      diff,
      registry,
      recreateFromBaseIds,
    );
    if (name === undefined) continue;
    const state = { objectId: object.id, namespace: object.namespace, name };
    relationStates.set(object.id, state);
    const key = relationKey(state.namespace, state.name);
    const occupants = occupied.get(key) ?? new Set<ObjectId>();
    occupants.add(object.id);
    occupied.set(key, occupants);
  }

  const plans: NamespaceRelocationPlan[] = [];
  for (const change of properties) {
    if (change.property !== "namespace") continue;
    const base = diff.base.objects[change.objectId]!;
    const target = diff.target.objects[change.objectId]!;
    const relocation = handlerFor(
      registry,
      target,
    ).postgres.namespaceRelocation?.(base as typeof target, target, context);
    if (relocation === undefined) continue;

    const relationIds = new Set<ObjectId>([change.objectId]);
    if (relocation.includeOwnedRelations) {
      for (const object of Object.values(diff.base.objects)) {
        if (
          "parentId" in object &&
          object.parentId === change.objectId &&
          relationStates.has(object.id)
        ) {
          relationIds.add(object.id);
        }
      }
    }
    plans.push({ objectId: change.objectId, ...relocation, relationIds });
  }

  const pending = new Map(plans.map((plan) => [plan.objectId, plan]));
  const statements: string[] = [];
  while (pending.size > 0) {
    const ready = [...pending.values()]
      .filter((plan) =>
        [...plan.relationIds].every((relationId) => {
          const state = relationStates.get(relationId);
          if (state === undefined) return true;
          const destination = occupied.get(
            relationKey(plan.toNamespace, state.name),
          );
          return (
            destination === undefined ||
            [...destination].every((occupant) => plan.relationIds.has(occupant))
          );
        }),
      )
      .sort((left, right) => compareIds(left.objectId, right.objectId));

    if (ready.length === 0) {
      return {
        ok: false,
        problem: unsupported(
          "transient-schema-collision",
          [...pending.keys()].sort(compareIds),
        ),
      };
    }

    const plan = ready[0]!;
    statements.push(plan.sql);
    for (const relationId of plan.relationIds) {
      const state = relationStates.get(relationId);
      if (state === undefined) continue;
      const sourceKey = relationKey(state.namespace, state.name);
      const source = occupied.get(sourceKey);
      source?.delete(relationId);
      if (source?.size === 0) occupied.delete(sourceKey);
    }
    for (const relationId of plan.relationIds) {
      const state = relationStates.get(relationId);
      if (state === undefined) continue;
      const destinationKey = relationKey(plan.toNamespace, state.name);
      const destination = occupied.get(destinationKey) ?? new Set<ObjectId>();
      destination.add(relationId);
      occupied.set(destinationKey, destination);
      relationStates.set(relationId, {
        ...state,
        namespace: plan.toNamespace,
      });
    }
    pending.delete(plan.objectId);
  }
  return { ok: true, statements };
}

export function renderMigration(
  diff: SemanticDiff,
  registry: ObjectKindRegistry = objectKindRegistry,
): RenderMigrationResult {
  const invariantProblems = validatePostgresInvariants(
    [diff.base, diff.target],
    registry,
  );
  if (invariantProblems.length > 0) {
    return { ok: false, problems: invariantProblems };
  }
  const invalidIdentifierIds = invalidPostgresIdentifierObjectIds(
    diff.base,
    diff.target,
  );
  if (invalidIdentifierIds.length > 0) {
    return {
      ok: false,
      problems: [
        unsupported("invalid-postgres-identifier", invalidIdentifierIds),
      ],
    };
  }
  const baseGraph = buildDependencyGraph(diff.base, registry);
  if (!baseGraph.ok) return baseGraph;
  const targetGraph = buildDependencyGraph(diff.target, registry);
  if (!targetGraph.ok) return targetGraph;
  const removalOrder = baseGraph.value.removalOrder();
  if (!removalOrder.ok) return removalOrder;
  const creationOrder = targetGraph.value.creationOrder();
  if (!creationOrder.ok) return creationOrder;

  const additions = diff.changes.filter(
    (change): change is AddedChange => change.kind === "added",
  );
  const removals = diff.changes.filter(
    (change): change is RemovedChange => change.kind === "removed",
  );
  const renames = diff.changes.filter(
    (change): change is RenamedChange => change.kind === "renamed",
  );
  const properties = diff.changes.filter(
    (change): change is PropertyChange => change.kind === "property-changed",
  );
  const recreateFromBaseIds = new Set(
    properties
      .filter((change) => change.property === "parentId")
      .map((change) => change.objectId),
  );
  const addedIds = new Set(additions.map((change) => change.objectId));
  const removedIds = new Set(removals.map((change) => change.objectId));
  const context = createPostgresRenderingContext({
    base: diff.base,
    target: diff.target,
    registry,
    addedIds,
    removedIds,
    recreateFromBaseIds,
  });
  const renamePlan = planRenames(
    renames.filter((change) => !recreateFromBaseIds.has(change.objectId)),
    diff,
    registry,
    context,
  );
  if (!renamePlan.ok) return { ok: false, problems: [renamePlan.problem] };
  const namespaceRelocationPlan = planNamespaceRelocations(
    properties,
    diff,
    registry,
    context,
    recreateFromBaseIds,
  );
  if (!namespaceRelocationPlan.ok) {
    return { ok: false, problems: [namespaceRelocationPlan.problem] };
  }

  const problems: UnsupportedRenderingProblem[] = [];
  for (const change of additions) {
    const problem = handlerFor(
      registry,
      change.target,
    ).postgres.validateAdded?.(change.target, context);
    if (problem) {
      problems.push({ kind: "unsupported-rendering", ...problem });
    }
  }
  const immediate: string[] = [];
  const preDrops = new Map<ObjectId, string>();
  const deferredAdds = new Map<ObjectId, string>();
  for (const change of properties) {
    const base = diff.base.objects[change.objectId]!;
    const target = diff.target.objects[change.objectId]!;
    const rendered = handlerFor(registry, target).postgres.propertyChanged(
      base as typeof target,
      target,
      change,
      context,
    );
    if (rendered.problem) {
      problems.push({ kind: "unsupported-rendering", ...rendered.problem });
    }
    if (rendered.immediate) immediate.push(rendered.immediate);
    if (rendered.preDrop) preDrops.set(change.objectId, rendered.preDrop);
    if (rendered.deferredAdd) {
      deferredAdds.set(change.objectId, rendered.deferredAdd);
    }
  }
  if (problems.length > 0) return { ok: false, problems };

  const removalRanks = rankByOrder(removalOrder.value);
  const creationRanks = rankByOrder(creationOrder.value);
  const orderedPreDrops = [...preDrops]
    .map(([objectId, sql]) => ({ objectId, sql }))
    .sort(compareByRank(removalRanks));
  const orderedRemovals = [...removals].sort(compareByRank(removalRanks));
  const creationActions = [
    ...additions.map((change) => ({
      objectId: change.objectId,
      sql: handlerFor(registry, change.target).postgres.added(
        change.target,
        context,
      ),
    })),
    ...[...deferredAdds].map(([objectId, sql]) => ({ objectId, sql })),
  ].sort((left, right) => {
    if (
      targetGraph.value.shortestDependencyPath(left.objectId, right.objectId)
    ) {
      return 1;
    }
    if (
      targetGraph.value.shortestDependencyPath(right.objectId, left.objectId)
    ) {
      return -1;
    }
    const leftObject = diff.target.objects[left.objectId]!;
    const rightObject = diff.target.objects[right.objectId]!;
    if (
      "parentId" in leftObject &&
      "parentId" in rightObject &&
      leftObject.parentId === rightObject.parentId &&
      addedIds.has(left.objectId) &&
      addedIds.has(right.objectId)
    ) {
      const leftOrder = handlerFor(
        registry,
        leftObject,
      ).postgres.additionOrder?.(leftObject);
      const rightOrder = handlerFor(
        registry,
        rightObject,
      ).postgres.additionOrder?.(rightObject);
      if (
        leftOrder !== undefined &&
        rightOrder !== undefined &&
        leftOrder !== rightOrder
      ) {
        return leftOrder - rightOrder;
      }
    }
    return compareByRank(creationRanks)(left, right);
  });
  const removalStatements = orderedRemovals.flatMap((change) => {
    const sql = handlerFor(registry, change.base).postgres.removed(
      change.base,
      context,
    );
    return sql ? [sql] : [];
  });
  const creationStatements = creationActions.flatMap(({ sql }) =>
    sql ? [sql] : [],
  );
  const statements = [
    ...renamePlan.statements,
    ...namespaceRelocationPlan.statements,
    ...orderedPreDrops.map(({ sql }) => sql),
    ...immediate,
    ...removalStatements,
    ...creationStatements,
  ];
  return {
    ok: true,
    value: statements.length === 0 ? "" : `${statements.join("\n\n")}\n`,
  };
}
