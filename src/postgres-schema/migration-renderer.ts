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

export function renderMigration(
  diff: SemanticDiff,
  registry: ObjectKindRegistry = objectKindRegistry,
): RenderMigrationResult {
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

  const problems: UnsupportedRenderingProblem[] = [];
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
  ].sort(compareByRank(creationRanks));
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
    ...immediate,
    ...orderedPreDrops.map(({ sql }) => sql),
    ...removalStatements,
    ...creationStatements,
  ];
  return {
    ok: true,
    value: statements.length === 0 ? "" : `${statements.join("\n\n")}\n`,
  };
}
