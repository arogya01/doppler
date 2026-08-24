import {
  handlerFor,
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  buildDependencyGraph,
  type DependencyGraph,
  type ObjectId,
  type SemanticChange,
  type SemanticDiff,
  type SemanticProblem,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import {
  createPostgresRenderingContext,
  invalidPostgresIdentifierObjectIds,
  postgresObjectComparator,
  type UnsupportedRenderingProblem,
} from "./renderer";
import type { DatabaseObject } from "../semantic-engine/model";
import {
  buildPostgresInvariantProof,
  validatePostgresInvariants,
  type PostgresInvariantProof,
} from "../object-kinds/postgres-invariants";

export type MigrationRenderingProblem = SemanticProblem | UnsupportedRenderingProblem;

export type RenderMigrationResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly problems: readonly MigrationRenderingProblem[] };

type AddedChange = Extract<SemanticChange, { readonly kind: "added" }>;
type RemovedChange = Extract<SemanticChange, { readonly kind: "removed" }>;
type RenamedChange = Extract<SemanticChange, { readonly kind: "renamed" }>;
type PropertyChange = Extract<SemanticChange, { readonly kind: "property-changed" }>;

function compareIds(left: ObjectId, right: ObjectId): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function unsupported(
  reason: string,
  objectIds: readonly ObjectId[],
): UnsupportedRenderingProblem {
  return { kind: "unsupported-rendering", reason, objectIds };
}

interface SqlAction {
  readonly key: string;
  readonly objectId: ObjectId;
  readonly sql: string | undefined;
  readonly stage: number;
  readonly sequence: number;
}

class SqlActionMinHeap {
  readonly #values: string[] = [];

  constructor(
    private readonly compare: (left: string, right: string) => number,
  ) {}

  get size(): number {
    return this.#values.length;
  }

  push(value: string): void {
    let index = this.#values.push(value) - 1;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      if (this.compare(this.#values[parentIndex]!, value) <= 0) break;
      this.#values[index] = this.#values[parentIndex]!;
      index = parentIndex;
    }
    this.#values[index] = value;
  }

  pop(): string | undefined {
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
      const childIndex =
        rightIndex < this.#values.length &&
        this.compare(
          this.#values[rightIndex]!,
          this.#values[leftIndex]!,
        ) < 0
          ? rightIndex
          : leftIndex;
      if (this.compare(last, this.#values[childIndex]!) <= 0) break;
      this.#values[index] = this.#values[childIndex]!;
      index = childIndex;
    }
    this.#values[index] = last;
    return first;
  }
}

function sqlActionComparator(
  snapshot: ValidatedSchemaSnapshot,
  registry: ObjectKindRegistry,
  positionOrderedAdditions: ReadonlySet<ObjectId>,
  actionByKey: ReadonlyMap<string, SqlAction>,
) {
  const canonical = postgresObjectComparator(snapshot, registry);
  return (leftKey: string, rightKey: string): number => {
    const leftAction = actionByKey.get(leftKey)!;
    const rightAction = actionByKey.get(rightKey)!;
    if (leftAction.stage !== rightAction.stage) {
      return leftAction.stage - rightAction.stage;
    }
    const leftId = leftAction.objectId;
    const rightId = rightAction.objectId;
    const left = snapshot.objects[leftId]!;
    const right = snapshot.objects[rightId]!;
    if (
      positionOrderedAdditions.has(leftId) &&
      positionOrderedAdditions.has(rightId) &&
      "parentId" in left &&
      "parentId" in right &&
      left.parentId === right.parentId
    ) {
      const leftOrder = handlerFor(
        registry,
        left,
      ).postgres.additionOrder?.(left);
      const rightOrder = handlerFor(
        registry,
        right,
      ).postgres.additionOrder?.(right);
      if (
        leftOrder !== undefined &&
        rightOrder !== undefined &&
        leftOrder !== rightOrder
      ) {
        return leftOrder - rightOrder;
      }
    }
    const canonicalOrder = canonical(left, right);
    if (canonicalOrder !== 0) return canonicalOrder;
    if (leftAction.sequence !== rightAction.sequence) {
      return leftAction.sequence - rightAction.sequence;
    }
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  };
}

function orderSqlActions(input: {
  readonly actions: readonly SqlAction[];
  readonly snapshot: ValidatedSchemaSnapshot;
  readonly graph: DependencyGraph;
  readonly proof: PostgresInvariantProof;
  readonly registry: ObjectKindRegistry;
  readonly direction: "creation" | "removal";
  readonly positionOrderedAdditions?: ReadonlySet<ObjectId>;
}):
  | { readonly ok: true; readonly actions: readonly SqlAction[] }
  | { readonly ok: false; readonly problem: UnsupportedRenderingProblem } {
  const actionByKey = new Map(
    input.actions.map((action) => [action.key, action]),
  );
  const actionKeysByObjectId = new Map<ObjectId, string[]>();
  for (const action of input.actions) {
    const keys = actionKeysByObjectId.get(action.objectId) ?? [];
    keys.push(action.key);
    actionKeysByObjectId.set(action.objectId, keys);
  }
  const dependencies = new Map<string, Set<string>>(
    [...actionByKey.keys()].map((actionKey) => [actionKey, new Set()]),
  );
  for (const action of input.actions) {
    const creationDependencies = [
      ...input.graph.directDependencyIds(action.objectId),
      ...input.proof.providerIds(action.objectId),
      ...input.proof.endpointColumnIds(action.objectId),
    ];
    for (const dependencyId of creationDependencies) {
      for (const dependencyKey of actionKeysByObjectId.get(dependencyId) ?? []) {
        if (dependencyKey === action.key) continue;
        if (input.direction === "creation") {
          dependencies.get(action.key)!.add(dependencyKey);
        } else {
          dependencies.get(dependencyKey)!.add(action.key);
        }
      }
    }
  }

  for (const actionKeys of actionKeysByObjectId.values()) {
    const orderedKeys = [...actionKeys].sort((leftKey, rightKey) => {
      const left = actionByKey.get(leftKey)!;
      const right = actionByKey.get(rightKey)!;
      return left.sequence - right.sequence;
    });
    for (let index = 1; index < orderedKeys.length; index += 1) {
      dependencies.get(orderedKeys[index]!)!.add(orderedKeys[index - 1]!);
    }
  }

  const dependents = new Map<string, Set<string>>();
  for (const [actionKey, actionDependencies] of dependencies) {
    for (const dependencyKey of actionDependencies) {
      const current = dependents.get(dependencyKey) ?? new Set<string>();
      current.add(actionKey);
      dependents.set(dependencyKey, current);
    }
  }
  const ready = new SqlActionMinHeap(
    sqlActionComparator(
      input.snapshot,
      input.registry,
      input.positionOrderedAdditions ?? new Set(),
      actionByKey,
    ),
  );
  for (const [actionKey, actionDependencies] of dependencies) {
    if (actionDependencies.size === 0) ready.push(actionKey);
  }

  const ordered: SqlAction[] = [];
  while (ready.size > 0) {
    const actionKey = ready.pop()!;
    ordered.push(actionByKey.get(actionKey)!);
    for (const dependentKey of dependents.get(actionKey) ?? []) {
      const remaining = dependencies.get(dependentKey)!;
      remaining.delete(actionKey);
      if (remaining.size === 0) ready.push(dependentKey);
    }
  }
  if (ordered.length !== actionByKey.size) {
    const orderedKeys = new Set(ordered.map((action) => action.key));
    return {
      ok: false,
      problem: unsupported(
        "sql-dependency-cycle",
        [...new Set(
          [...actionByKey]
            .filter(([actionKey]) => !orderedKeys.has(actionKey))
            .map(([, action]) => action.objectId),
        )].sort(compareIds),
      ),
    };
  }
  return { ok: true, actions: ordered };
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
  const baseProof = buildPostgresInvariantProof(diff.base, registry);
  const targetProof = buildPostgresInvariantProof(diff.target, registry);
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
  const immediate: SqlAction[] = [];
  const typeChangedColumnIds = new Set<ObjectId>();
  const preDrops = new Map<ObjectId, string>();
  const deferredAdds = new Map<ObjectId, string>();
  for (const [sequence, change] of properties.entries()) {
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
    if (rendered.immediate) {
      immediate.push({
        key: `property:${change.objectId}:${change.property}`,
        objectId: change.objectId,
        sql: rendered.immediate,
        stage: 0,
        sequence,
      });
      if (change.property === "dataType" && target.kind === "column") {
        typeChangedColumnIds.add(target.id);
      }
    }
    if (rendered.preDrop) preDrops.set(change.objectId, rendered.preDrop);
    if (rendered.deferredAdd) {
      deferredAdds.set(change.objectId, rendered.deferredAdd);
    }
  }
  for (const target of Object.values(diff.target.objects)) {
    const base = diff.base.objects[target.id];
    if (base === undefined) continue;
    const baseProviderIds = baseProof.providerIds(target.id);
    const targetProviderIds = new Set(targetProof.providerIds(target.id));
    const providerWillBeReplaced = baseProviderIds.some(
      (providerId) =>
        !targetProviderIds.has(providerId) ||
        removedIds.has(providerId) ||
        recreateFromBaseIds.has(providerId) ||
        preDrops.has(providerId),
    );
    const endpointWillBeCast = targetProof
      .endpointColumnIds(target.id)
      .some((columnId) => typeChangedColumnIds.has(columnId));
    if (!providerWillBeReplaced && !endpointWillBeCast) continue;
    const drop = handlerFor(registry, target).postgres.removed(target, context);
    const add = handlerFor(registry, target).postgres.added(target, context);
    if (drop && !preDrops.has(target.id)) preDrops.set(target.id, drop);
    if (add && !deferredAdds.has(target.id)) {
      deferredAdds.set(target.id, add);
    }
  }
  if (problems.length > 0) return { ok: false, problems };

  const destructivePlan = orderSqlActions({
    actions: [
      ...[...preDrops].map(([objectId, sql], sequence) => ({
        key: `pre-drop:${objectId}`,
        objectId,
        sql,
        stage: 0,
        sequence,
      })),
      ...removals.map((change) => ({
        key: `remove:${change.objectId}`,
        objectId: change.objectId,
        sql: handlerFor(registry, change.base).postgres.removed(
          change.base,
          context,
        ),
        stage: 1,
        sequence: 0,
      })),
    ],
    snapshot: diff.base,
    graph: baseGraph.value,
    proof: baseProof,
    registry,
    direction: "removal",
  });
  if (!destructivePlan.ok) {
    return { ok: false, problems: [destructivePlan.problem] };
  }
  const creationActions = [
    ...immediate,
    ...additions.map((change, sequence) => ({
      key: `add:${change.objectId}`,
      objectId: change.objectId,
      sql: handlerFor(registry, change.target).postgres.added(
        change.target,
        context,
      ),
      stage: 1,
      sequence,
    })),
    ...[...deferredAdds].map(([objectId, sql], sequence) => ({
      key: `deferred-add:${objectId}`,
      objectId,
      sql,
      stage: 1,
      sequence,
    })),
  ];
  const creationPlan = orderSqlActions({
    actions: creationActions,
    snapshot: diff.target,
    graph: targetGraph.value,
    proof: targetProof,
    registry,
    direction: "creation",
    positionOrderedAdditions: addedIds,
  });
  if (!creationPlan.ok) {
    return { ok: false, problems: [creationPlan.problem] };
  }
  const destructiveStatements = destructivePlan.actions.flatMap(({ sql }) =>
    sql ? [sql] : [],
  );
  const creationStatements = creationPlan.actions.flatMap(({ sql }) =>
    sql ? [sql] : [],
  );
  const statements = [
    ...renamePlan.statements,
    ...namespaceRelocationPlan.statements,
    ...destructiveStatements,
    ...creationStatements,
  ];
  return {
    ok: true,
    value: statements.length === 0 ? "" : `${statements.join("\n\n")}\n`,
  };
}
