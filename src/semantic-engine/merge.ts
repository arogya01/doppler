import {
  handlerFor,
  identityCandidateEvidence,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import type { IdentityCandidateEvidence } from "../object-kinds/handlers";
import {
  compareSchemaSnapshots,
  type SemanticChange,
  type SemanticDiff,
} from "./compare";
import { buildDependencyGraph } from "./dependency-graph";
import { conflictId, type ConflictId, type ObjectId } from "./ids";
import { validateSemanticInvariants } from "./invariants";
import type {
  DatabaseObject,
  SchemaSnapshot,
  ValidatedSchemaSnapshot,
} from "./model";
import { objectOwnerId } from "./model";
import {
  validateSchemaOperationData,
  type SchemaOperation,
} from "./operations";
import type { SemanticProblem, SemanticResult } from "./result";
import { validateSchemaSnapshotWithRegistry } from "./validate";

export type BuiltInMergeRuleCode =
  | "one-sided-change"
  | "identical-two-sided-change"
  | "disjoint-property-changes"
  | "rename-with-dependent-addition"
  | "same-property"
  | "competing-rename"
  | "drop-versus-modify"
  | "drop-versus-new-dependency"
  | "independent-creations-same-address"
  | "ambiguous-identity-after-lineage-loss"
  | "overlapping-automatic-changes"
  | "overlapping-change"
  | "invalid-proposed-snapshot";

export type MergeRuleCode = string;

export interface MergeRule {
  readonly code: MergeRuleCode;
  readonly summary: string;
}

export interface ProofFact {
  readonly code: string;
  readonly summary: string;
  readonly objectIds: readonly ObjectId[];
  readonly property?: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface ProofValidation {
  readonly code: "proposed-snapshot-valid" | "proposed-snapshot-invalid";
  readonly ok: boolean;
  readonly problems: readonly SemanticProblem[];
}

export interface MergeProof {
  readonly proofKey: string;
  readonly outcome: "automatic" | "conflict";
  readonly status: "automatic" | "unresolved" | "resolved";
  readonly objectIds: readonly ObjectId[];
  readonly baseFacts: readonly ProofFact[];
  readonly leftIntent: readonly ProofFact[];
  readonly rightIntent: readonly ProofFact[];
  readonly rule: MergeRule;
  readonly dependencyPath?: readonly ObjectId[];
  readonly validation: readonly ProofValidation[];
  readonly resolution?: ConflictResolution;
  readonly conclusion: string;
}

export interface SemanticChangeCard {
  readonly key: string;
  readonly proofKey: string;
  readonly outcome: "automatic" | "conflict";
  readonly status: "automatic" | "unresolved" | "resolved";
  readonly objectIds: readonly ObjectId[];
  readonly summary: string;
}

export interface MergeConflict {
  readonly id: ConflictId;
  readonly proofKey: string;
  readonly objectIds: readonly ObjectId[];
  readonly rule: MergeRule;
  readonly summary: string;
}

export type ConflictResolution =
  | { readonly kind: "keep-base"; readonly conflictId: ConflictId }
  | { readonly kind: "use-left"; readonly conflictId: ConflictId }
  | { readonly kind: "use-right"; readonly conflictId: ConflictId }
  | {
      readonly kind: "guided";
      readonly conflictId: ConflictId;
      readonly operations: readonly SchemaOperation[];
    };

export interface AnalyzeMergeInput {
  readonly base: SchemaSnapshot;
  readonly left: SchemaSnapshot;
  readonly right: SchemaSnapshot;
  readonly resolutions: readonly ConflictResolution[];
}

export interface MergeProposalContent {
  readonly base: ValidatedSchemaSnapshot;
  readonly left: ValidatedSchemaSnapshot;
  readonly right: ValidatedSchemaSnapshot;
  readonly leftDiff: SemanticDiff;
  readonly rightDiff: SemanticDiff;
  readonly proposedSnapshot: SchemaSnapshot;
  readonly conflicts: readonly MergeConflict[];
  readonly resolutions: readonly ConflictResolution[];
  readonly proofs: readonly MergeProof[];
  readonly changeCards: readonly SemanticChangeCard[];
  readonly validation: readonly ProofValidation[];
}

type ResolutionProblem = Extract<
  SemanticProblem,
  { kind: "invalid-conflict-resolution" }
>;

function isPlainDataRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isDensePlainDataArray(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    return false;
  }
  for (const key of Reflect.ownKeys(value)) {
    if (key === "length") continue;
    if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key)) return false;
    const index = Number(key);
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (
      index >= value.length ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    ) {
      return false;
    }
  }
  return Object.keys(value).length === value.length;
}

function ownDataValue(
  record: Readonly<Record<string, unknown>>,
  field: string,
): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, field);
  return descriptor && descriptor.enumerable && "value" in descriptor
    ? descriptor.value
    : undefined;
}

function hasExactDataFields(
  record: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): boolean {
  const expected = new Set(fields);
  return (
    fields.every((field) => Object.prototype.hasOwnProperty.call(record, field)) &&
    Reflect.ownKeys(record).every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(record, key)!;
      return (
        typeof key === "string" &&
        expected.has(key) &&
        descriptor.enumerable &&
        "value" in descriptor
      );
    })
  );
}

function parseConflictResolutions(
  registry: ObjectKindRegistry,
  value: unknown,
): SemanticResult<readonly ConflictResolution[]> {
  if (!isDensePlainDataArray(value)) {
    return {
      ok: false,
      problems: [
        {
          kind: "invalid-conflict-resolution",
          path: ["resolutions"],
          reason: "malformed-resolution-list",
        },
      ],
    };
  }
  const resolutions: ConflictResolution[] = [];
  const problems: ResolutionProblem[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) {
      problems.push({
        kind: "invalid-conflict-resolution",
        path: ["resolutions", index],
        reason: "malformed-resolution",
      });
      continue;
    }
    const raw = value[index];
    if (!isPlainDataRecord(raw)) {
      problems.push({
        kind: "invalid-conflict-resolution",
        path: ["resolutions", index],
        reason: "malformed-resolution",
      });
      continue;
    }
    const kind = ownDataValue(raw, "kind");
    const rawConflictId = ownDataValue(raw, "conflictId");
    if (
      kind !== "keep-base" &&
      kind !== "use-left" &&
      kind !== "use-right" &&
      kind !== "guided"
    ) {
      problems.push({
        kind: "invalid-conflict-resolution",
        path: ["resolutions", index, "kind"],
        reason: "unknown-resolution-kind",
      });
      continue;
    }
    if (typeof rawConflictId !== "string" || rawConflictId.trim().length === 0) {
      problems.push({
        kind: "invalid-conflict-resolution",
        path: ["resolutions", index, "conflictId"],
        reason: "malformed-conflict-id",
      });
      continue;
    }
    const id = conflictId(rawConflictId);
    const fields = kind === "guided"
      ? ["kind", "conflictId", "operations"]
      : ["kind", "conflictId"];
    if (!hasExactDataFields(raw, fields)) {
      problems.push({
        kind: "invalid-conflict-resolution",
        conflictId: id,
        path: ["resolutions", index],
        reason: "malformed-resolution",
      });
      continue;
    }
    if (kind !== "guided") {
      resolutions.push({ kind, conflictId: id });
      continue;
    }
    const operationsValue = ownDataValue(raw, "operations");
    if (!isDensePlainDataArray(operationsValue)) {
      problems.push({
        kind: "invalid-conflict-resolution",
        conflictId: id,
        path: ["resolutions", index, "operations"],
        reason: "invalid-guided-operation",
      });
      continue;
    }
    if (operationsValue.length === 0) {
      problems.push({
        kind: "invalid-conflict-resolution",
        conflictId: id,
        path: ["resolutions", index, "operations"],
        reason: "empty-guided-resolution",
      });
      continue;
    }
    const operations: SchemaOperation[] = [];
    let invalidOperation = false;
    for (let operationIndex = 0; operationIndex < operationsValue.length; operationIndex += 1) {
      const operation = Object.prototype.hasOwnProperty.call(
        operationsValue,
        operationIndex,
      )
        ? validateSchemaOperationData(registry, operationsValue[operationIndex])
        : { ok: false as const };
      if (!operation.ok) {
        problems.push({
          kind: "invalid-conflict-resolution",
          conflictId: id,
          path: ["resolutions", index, "operations", operationIndex],
          reason: "invalid-guided-operation",
        });
        invalidOperation = true;
      } else {
        operations.push(operation.value);
      }
    }
    if (!invalidOperation) {
      resolutions.push({ kind, conflictId: id, operations });
    }
  }
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, value: resolutions };
}

function validValidation(): readonly ProofValidation[] {
  return [{ code: "proposed-snapshot-valid", ok: true, problems: [] }];
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry) => cloneValue(entry)) as T;
  }
  if (value && typeof value === "object") {
    const copy = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value).sort(compareText)) {
      copy[key] = cloneValue((value as Record<string, unknown>)[key]);
    }
    return copy as T;
  }
  return value;
}

function detachedSnapshot(snapshot: SchemaSnapshot): SchemaSnapshot {
  return cloneValue(snapshot);
}

function factFor(change: SemanticChange): ProofFact {
  const property =
    change.kind === "property-changed" ? change.property : undefined;
  return {
    code: change.kind,
    summary:
      change.kind === "added"
        ? "Adds this object."
        : change.kind === "removed"
          ? "Removes this object."
          : change.kind === "renamed"
            ? "Renames this object."
            : `Changes ${change.property}.`,
    objectIds: [change.objectId],
    ...(property === undefined ? {} : { property }),
    details:
      change.kind === "added"
        ? { address: [...change.address], objectKind: change.objectKind }
        : change.kind === "removed"
          ? { address: [...change.address], objectKind: change.objectKind }
          : change.kind === "renamed"
            ? { from: [...change.from], to: [...change.to] }
            : {
                property: change.property,
                before: cloneValue(change.before),
                after: cloneValue(change.after),
              },
  };
}

function identityCandidateFact(
  evidence: IdentityCandidateEvidence,
): ProofFact {
  return {
    code: "identity-candidate-evidence",
    summary:
      "This branch presents an unlinked reviewer candidate, never an automatic pairing.",
    objectIds: [evidence.baseObjectId, evidence.candidateObjectId],
    details: cloneValue(evidence) as unknown as Readonly<Record<string, unknown>>,
  };
}

function baseFactFor(change: SemanticChange): ProofFact {
  return change.kind === "added"
    ? {
        code: "base-object-absent",
        summary: "Base does not contain this new identity.",
        objectIds: [change.objectId],
        details: { objectKind: change.objectKind },
      }
    : change.kind === "removed"
      ? {
          code: "base-object-present",
          summary: "Base contains the identity at this address.",
          objectIds: [change.objectId],
          details: { address: [...change.address], objectKind: change.objectKind },
        }
      : change.kind === "renamed"
        ? {
            code: "base-address",
            summary: "Base records the prior address for this identity.",
            objectIds: [change.objectId],
            details: { address: [...change.from] },
          }
        : {
            code: "base-property",
            summary: `Base records the prior ${change.property} value.`,
            objectIds: [change.objectId],
            property: change.property,
            details: {
              property: change.property,
              value: cloneValue(change.before),
            },
          };
}

function changesByObject(
  changes: readonly SemanticChange[],
): ReadonlyMap<ObjectId, readonly SemanticChange[]> {
  const grouped = new Map<ObjectId, SemanticChange[]>();
  for (const change of changes) {
    const group = grouped.get(change.objectId) ?? [];
    group.push(change);
    grouped.set(change.objectId, group);
  }
  return grouped;
}

function encodedParts(parts: readonly string[]): string {
  return parts.map((part) => `${part.length}:${part}`).join("|");
}

function proofKey(rule: MergeRuleCode, objectIds: readonly ObjectId[]): string {
  return `proof|${encodedParts([rule, ...[...objectIds].sort(compareText)])}`;
}

function objectIdsOf(
  snapshot: SchemaSnapshot,
): readonly ObjectId[] {
  return Object.keys(snapshot.objects).sort(compareText) as ObjectId[];
}

type Choice = "base" | "left" | "right";

interface MergeDecision {
  readonly outcome: "automatic" | "conflict";
  readonly rule: MergeRule;
  readonly objectIds: readonly ObjectId[];
  readonly affectedIds: readonly ObjectId[];
  readonly primaryObjectId?: ObjectId;
  readonly leftChanges: readonly SemanticChange[];
  readonly rightChanges: readonly SemanticChange[];
  readonly dependencyPath?: readonly ObjectId[];
  readonly automaticObject?: DatabaseObject;
  readonly automaticChoice?: Choice;
  readonly automaticSelections?: readonly {
    readonly objectId: ObjectId;
    readonly choice: Choice;
  }[];
  readonly safeObject?: DatabaseObject;
  readonly applyChoice?: Choice;
  readonly wholeSnapshot?: boolean;
  readonly automaticMembers?: readonly MergeDecision[];
  readonly contestedFactLocators?: readonly ContestedFactLocator[];
  readonly leftIdentityCandidateEvidence?: readonly IdentityCandidateEvidence[];
  readonly rightIdentityCandidateEvidence?: readonly IdentityCandidateEvidence[];
}

type OperationApplier = (input: {
  readonly snapshot: ValidatedSchemaSnapshot;
  readonly operation: SchemaOperation;
}) => SemanticResult<{ readonly snapshot: ValidatedSchemaSnapshot }>;

interface ContestedFact {
  readonly objectId: ObjectId;
  readonly aspect: "presence" | "object" | "name" | "property";
  readonly property?: string;
  readonly leftValue: unknown;
  readonly rightValue: unknown;
}

type ContestedFactLocator = Omit<
  ContestedFact,
  "leftValue" | "rightValue"
>;

function contestedFactValue(
  snapshot: SchemaSnapshot,
  fact: ContestedFactLocator,
): unknown {
  const object = ownObject(snapshot, fact.objectId);
  if (fact.aspect === "presence") return object !== undefined;
  if (fact.aspect === "object") return object;
  if (fact.aspect === "name") return object?.name;
  return object === undefined || fact.property === undefined
    ? undefined
    : (object as unknown as Readonly<Record<string, unknown>>)[fact.property];
}

function factLocatorsForChanges(
  changes: readonly SemanticChange[],
): readonly ContestedFactLocator[] {
  const facts = new Map<string, ContestedFactLocator>();
  for (const change of changes) {
    const fact: ContestedFactLocator =
      change.kind === "added" || change.kind === "removed"
        ? { objectId: change.objectId, aspect: "presence" }
        : change.kind === "renamed"
          ? { objectId: change.objectId, aspect: "name" }
          : {
              objectId: change.objectId,
              aspect: "property",
              property: change.property,
            };
    facts.set(stableValue(fact), fact);
  }
  return [...facts.values()].sort((left, right) =>
    compareText(stableValue(left), stableValue(right)),
  );
}

function uniqueFactLocators(
  locators: readonly ContestedFactLocator[],
): readonly ContestedFactLocator[] {
  const unique = new Map<string, ContestedFactLocator>();
  for (const locator of locators) unique.set(stableValue(locator), locator);
  return [...unique.values()].sort((left, right) =>
    compareText(stableValue(left), stableValue(right)),
  );
}

function contestedFacts(
  decision: MergeDecision,
  snapshots: Readonly<Record<Choice, ValidatedSchemaSnapshot>>,
): readonly ContestedFact[] {
  const locators = decision.contestedFactLocators ?? factLocatorsForChanges([
    ...decision.leftChanges,
    ...decision.rightChanges,
  ]);
  return locators
    .map((fact) => ({
      ...fact,
      leftValue: cloneValue(contestedFactValue(snapshots.left, fact)),
      rightValue: cloneValue(contestedFactValue(snapshots.right, fact)),
    }))
    .filter((fact) =>
      stableValue(fact.leftValue) !== stableValue(fact.rightValue),
    )
    .sort((left, right) =>
      compareText(stableValue(left), stableValue(right)),
    );
}

const ruleSummaries: Readonly<Record<BuiltInMergeRuleCode, string>> = {
  "one-sided-change": "Only one branch changes this identity.",
  "identical-two-sided-change": "Both branches make the same change.",
  "disjoint-property-changes": "The changed properties do not compete.",
  "rename-with-dependent-addition": "Both intentions can survive.",
  "same-property": "Both branches require different values for one property.",
  "competing-rename": "Both branches rename the same identity differently.",
  "drop-versus-modify": "One branch drops an identity the other changes.",
  "drop-versus-new-dependency":
    "One branch drops an identity required by a new dependency.",
  "independent-creations-same-address":
    "Independent identities claim the same database address.",
  "ambiguous-identity-after-lineage-loss":
    "Both branches remove one known identity and introduce different unlinked successors at the same address.",
  "overlapping-automatic-changes":
    "Compatible lifecycle decisions overlap and must be applied together.",
  "overlapping-change":
    "Multiple conflicting lifecycle decisions overlap.",
  "invalid-proposed-snapshot":
    "The combined proposal does not pass whole-snapshot validation.",
};

function mergeRule(code: BuiltInMergeRuleCode): MergeRule {
  return { code, summary: ruleSummaries[code] };
}

function ownObject(
  snapshot: SchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, objectId)
    ? snapshot.objects[objectId]
    : undefined;
}

function stableValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    return `{${Object.keys(record)
      .sort(compareText)
      .map((key) => `${JSON.stringify(key)}:${stableValue(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function applySnapshotIds(
  objects: Record<ObjectId, DatabaseObject>,
  snapshot: SchemaSnapshot,
  objectIds: readonly ObjectId[],
): void {
  for (const objectId of objectIds) {
    const object = ownObject(snapshot, objectId);
    if (object) objects[objectId] = cloneValue(object);
    else delete objects[objectId];
  }
}

function changesForIds(
  grouped: ReadonlyMap<ObjectId, readonly SemanticChange[]>,
  objectIds: readonly ObjectId[],
): readonly SemanticChange[] {
  return objectIds.flatMap((objectId) => grouped.get(objectId) ?? []);
}

function branchChangesRelatedToRemoval(
  changes: readonly SemanticChange[],
  removedId: ObjectId,
): readonly ObjectId[] {
  const related = new Set<ObjectId>([removedId]);
  for (const change of changes) {
    if (
      change.kind === "property-changed" &&
      ((Array.isArray(change.before) && change.before.includes(removedId)) ||
        (Array.isArray(change.after) && change.after.includes(removedId)))
    ) {
      related.add(change.objectId);
    }
  }
  return [...related].sort(compareText);
}

function lineageSuccessorLifecycle(
  graph: ReturnType<typeof buildDependencyGraph>,
  target: SchemaSnapshot,
  addedIds: ReadonlySet<ObjectId>,
  successorId: ObjectId,
): readonly ObjectId[] {
  if (!graph.ok) return [successorId];

  const successorClosure = graph.value.ownedClosure(successorId);
  const lifecycle = new Set(successorClosure);
  const dependentsByDependency = new Map<ObjectId, ObjectId[]>();
  for (const objectId of objectIdsOf(target)) {
    for (const dependencyId of graph.value.directDependencyIds(objectId)) {
      const dependents = dependentsByDependency.get(dependencyId) ?? [];
      dependents.push(objectId);
      dependentsByDependency.set(dependencyId, dependents);
    }
  }
  for (const dependents of dependentsByDependency.values()) {
    dependents.sort(compareText);
  }

  const pending = [...successorClosure].sort(compareText);
  const queued = new Set(pending);
  const reached = new Set<ObjectId>();
  const enqueue = (objectIds: readonly ObjectId[]): void => {
    for (const objectId of [...objectIds].sort(compareText)) {
      if (reached.has(objectId) || queued.has(objectId)) continue;
      queued.add(objectId);
      pending.push(objectId);
    }
  };
  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    const candidateId = pending[cursor]!;
    queued.delete(candidateId);
    if (reached.has(candidateId)) continue;
    reached.add(candidateId);

    if (addedIds.has(candidateId) && !lifecycle.has(candidateId)) {
      const candidate = ownObject(target, candidateId);
      const directOwnerId = candidate && objectOwnerId(candidate);
      let expansion: readonly ObjectId[];
      if (directOwnerId === undefined) {
        expansion = graph.value.ownedClosure(candidateId);
      } else if (!addedIds.has(directOwnerId)) {
        expansion = [candidateId];
      } else {
        let addedOwnerRootId = directOwnerId;
        let owner = ownObject(target, addedOwnerRootId);
        while (owner) {
          const ownerId = objectOwnerId(owner);
          if (ownerId === undefined || !addedIds.has(ownerId)) break;
          addedOwnerRootId = ownerId;
          owner = ownObject(target, ownerId);
        }
        expansion = graph.value.ownedClosure(addedOwnerRootId);
      }

      for (const ownedId of expansion) {
        lifecycle.add(ownedId);
      }
      enqueue(expansion);
    }

    enqueue(dependentsByDependency.get(candidateId) ?? []);
  }
  return [...lifecycle].sort(compareText);
}

interface RemovalIntention {
  readonly rootId: ObjectId;
  readonly closureIds: readonly ObjectId[];
  readonly affectedIds: readonly ObjectId[];
}

function removalIntentions(
  registry: ObjectKindRegistry,
  diff: SemanticDiff,
): ReadonlyMap<ObjectId, RemovalIntention> {
  const removedIds = new Set(
    diff.changes
      .filter(
        (change): change is Extract<SemanticChange, { kind: "removed" }> =>
          change.kind === "removed",
      )
      .map((change) => change.objectId),
  );
  const graph = buildDependencyGraph(diff.base, registry);
  if (!graph.ok) return new Map();
  const adjacency = new Map<ObjectId, Set<ObjectId>>();
  for (const removedId of removedIds) adjacency.set(removedId, new Set());
  for (const removedId of removedIds) {
    for (const dependencyId of graph.value.directDependencyIds(removedId)) {
      if (!removedIds.has(dependencyId)) continue;
      adjacency.get(removedId)!.add(dependencyId);
      adjacency.get(dependencyId)!.add(removedId);
    }
  }
  const intentions = new Map<ObjectId, RemovalIntention>();
  const visited = new Set<ObjectId>();
  for (const removedId of [...removedIds].sort(compareText)) {
    if (visited.has(removedId)) continue;
    const pending = [removedId];
    const closureIds: ObjectId[] = [];
    visited.add(removedId);
    while (pending.length > 0) {
      const currentId = pending.shift()!;
      closureIds.push(currentId);
      for (const adjacentId of [...(adjacency.get(currentId) ?? [])].sort(
        compareText,
      )) {
        if (visited.has(adjacentId)) continue;
        visited.add(adjacentId);
        pending.push(adjacentId);
      }
    }
    closureIds.sort(compareText);
    const affected = new Set<ObjectId>(closureIds);
    for (const closureId of closureIds) {
      for (const relatedId of branchChangesRelatedToRemoval(
        diff.changes,
        closureId,
      )) {
        affected.add(relatedId);
      }
    }
    const rootId = closureIds.find((id) => {
      const object = ownObject(diff.base, id);
      const ownerId = object ? objectOwnerId(object) : undefined;
      return ownerId === undefined || !removedIds.has(ownerId);
    }) ?? closureIds[0]!;
    intentions.set(rootId, {
      rootId,
      closureIds,
      affectedIds: [...affected].sort(compareText),
    });
  }
  return intentions;
}

interface BranchRemovalIntention {
  readonly side: "left" | "right";
  readonly intention: RemovalIntention;
}

interface RemovalComponent {
  readonly left: readonly RemovalIntention[];
  readonly right: readonly RemovalIntention[];
}

function intersects(
  left: readonly ObjectId[],
  right: readonly ObjectId[],
): boolean {
  const rightIds = new Set(right);
  return left.some((id) => rightIds.has(id));
}

/**
 * Pair removal lifecycles by closure overlap before either branch is applied.
 * A table removal can therefore absorb several descendant removals from the
 * other branch into one symmetric decision rather than whichever root happens
 * to sort first winning.
 */
function removalComponents(
  left: ReadonlyMap<ObjectId, RemovalIntention>,
  right: ReadonlyMap<ObjectId, RemovalIntention>,
): readonly RemovalComponent[] {
  const entries: BranchRemovalIntention[] = [
    ...[...left.values()].map((intention) => ({
      side: "left" as const,
      intention,
    })),
    ...[...right.values()].map((intention) => ({
      side: "right" as const,
      intention,
    })),
  ].sort((leftEntry, rightEntry) =>
    compareText(leftEntry.intention.rootId, rightEntry.intention.rootId) ||
    compareText(leftEntry.side, rightEntry.side),
  );
  const visited = new Set<BranchRemovalIntention>();
  const components: RemovalComponent[] = [];

  for (const entry of entries) {
    if (visited.has(entry)) continue;
    const pending = [entry];
    const component: BranchRemovalIntention[] = [];
    visited.add(entry);
    while (pending.length > 0) {
      const current = pending.shift()!;
      component.push(current);
      for (const candidate of entries) {
        if (
          visited.has(candidate) ||
          candidate.side === current.side ||
          !intersects(
            current.intention.closureIds,
            candidate.intention.closureIds,
          )
        ) {
          continue;
        }
        visited.add(candidate);
        pending.push(candidate);
      }
    }
    components.push({
      left: component
        .filter(({ side }) => side === "left")
        .map(({ intention }) => intention)
        .sort((a, b) => compareText(a.rootId, b.rootId)),
      right: component
        .filter(({ side }) => side === "right")
        .map(({ intention }) => intention)
        .sort((a, b) => compareText(a.rootId, b.rootId)),
    });
  }

  return components.sort((leftComponent, rightComponent) => {
    const key = (component: RemovalComponent) =>
      stableValue(
        [...component.left, ...component.right]
          .flatMap(({ closureIds }) => closureIds)
          .filter((id, index, ids) => ids.indexOf(id) === index)
          .sort(compareText),
      );
    return compareText(key(leftComponent), key(rightComponent));
  });
}

function crossBranchDecisions(
  registry: ObjectKindRegistry,
  leftDiff: SemanticDiff,
  rightDiff: SemanticDiff,
  leftGrouped: ReadonlyMap<ObjectId, readonly SemanticChange[]>,
  rightGrouped: ReadonlyMap<ObjectId, readonly SemanticChange[]>,
): { readonly decisions: MergeDecision[]; readonly reserved: Set<ObjectId> } {
  const decisions: MergeDecision[] = [];
  const reserved = new Set<ObjectId>();
  const directions = [
    {
      first: leftDiff,
      second: rightDiff,
      firstGrouped: leftGrouped,
      secondGrouped: rightGrouped,
      firstChoice: "left" as const,
      secondChoice: "right" as const,
    },
    {
      first: rightDiff,
      second: leftDiff,
      firstGrouped: rightGrouped,
      secondGrouped: leftGrouped,
      firstChoice: "right" as const,
      secondChoice: "left" as const,
    },
  ];

  // Owner removal and all owned descendants form one lifecycle intention.
  const leftRemovals = removalIntentions(registry, leftDiff);
  const rightRemovals = removalIntentions(registry, rightDiff);
  const leftAdditions = leftDiff.changes.filter(
    (change): change is Extract<SemanticChange, { kind: "added" }> =>
      change.kind === "added",
  );
  const rightAdditions = rightDiff.changes.filter(
    (change): change is Extract<SemanticChange, { kind: "added" }> =>
      change.kind === "added",
  );
  const leftRemovedIds = new Set(
    leftDiff.changes
      .filter(
        (change): change is Extract<SemanticChange, { kind: "removed" }> =>
          change.kind === "removed",
      )
      .map(({ objectId }) => objectId),
  );
  const rightRemovedIds = new Set(
    rightDiff.changes
      .filter(
        (change): change is Extract<SemanticChange, { kind: "removed" }> =>
          change.kind === "removed",
      )
      .map(({ objectId }) => objectId),
  );
  const leftAddedIds = new Set(leftAdditions.map(({ objectId }) => objectId));
  const rightAddedIds = new Set(rightAdditions.map(({ objectId }) => objectId));
  const leftTargetGraph = buildDependencyGraph(leftDiff.target, registry);
  const rightTargetGraph = buildDependencyGraph(rightDiff.target, registry);

  // When both branches discard a known identity and independently create
  // same-address successors, the shared shape is evidence of ambiguity, not
  // evidence that either new identity continues the old one.
  for (const leftAddition of leftAdditions) {
    for (const rightAddition of rightAdditions) {
      if (
        leftAddition.objectId === rightAddition.objectId ||
        stableValue(leftAddition.address) !== stableValue(rightAddition.address)
      ) {
        continue;
      }
      const leftObject = ownObject(leftDiff.target, leftAddition.objectId);
      const rightObject = ownObject(rightDiff.target, rightAddition.objectId);
      if (
        !leftObject ||
        !rightObject ||
        leftObject.kind !== rightObject.kind ||
        objectOwnerId(leftObject) !== objectOwnerId(rightObject)
      ) {
        continue;
      }
      const candidates = [...leftRemovedIds]
        .filter((oldId) => rightRemovedIds.has(oldId))
        .map((oldId) => {
          const oldObject = ownObject(leftDiff.base, oldId);
          if (!oldObject) return undefined;
          const leftEvidence = identityCandidateEvidence(
            registry,
            oldObject,
            leftObject,
            leftDiff.base,
            leftDiff.target,
          );
          const rightEvidence = identityCandidateEvidence(
            registry,
            oldObject,
            rightObject,
            rightDiff.base,
            rightDiff.target,
          );
          return leftEvidence?.eligible && rightEvidence?.eligible
            ? { oldId, leftEvidence, rightEvidence }
            : undefined;
        })
        .filter((candidate): candidate is NonNullable<typeof candidate> =>
          candidate !== undefined,
        )
        .sort((left, right) => compareText(left.oldId, right.oldId));
      if (candidates.length !== 1) continue;
      const { oldId, leftEvidence, rightEvidence } = candidates[0]!;
      const leftRemoval = [...leftRemovals.values()].find(({ closureIds }) =>
        closureIds.includes(oldId),
      );
      const rightRemoval = [...rightRemovals.values()].find(({ closureIds }) =>
        closureIds.includes(oldId),
      );
      if (!leftRemoval || !rightRemoval) continue;
      const leftSuccessorLifecycle = lineageSuccessorLifecycle(
        leftTargetGraph,
        leftDiff.target,
        leftAddedIds,
        leftAddition.objectId,
      );
      const rightSuccessorLifecycle = lineageSuccessorLifecycle(
        rightTargetGraph,
        rightDiff.target,
        rightAddedIds,
        rightAddition.objectId,
      );
      const affectedIds = [...new Set([
        ...leftRemoval.affectedIds,
        ...rightRemoval.affectedIds,
        ...leftSuccessorLifecycle,
        ...rightSuccessorLifecycle,
        ...branchChangesRelatedToRemoval(
          leftDiff.changes,
          leftAddition.objectId,
        ),
        ...branchChangesRelatedToRemoval(
          rightDiff.changes,
          rightAddition.objectId,
        ),
      ])].sort(compareText);
      if (affectedIds.some((id) => reserved.has(id))) continue;
      for (const id of affectedIds) reserved.add(id);
      decisions.push({
        outcome: "conflict",
        rule: mergeRule("ambiguous-identity-after-lineage-loss"),
        objectIds: [
          oldId,
          leftAddition.objectId,
          rightAddition.objectId,
        ].sort(compareText),
        affectedIds,
        leftChanges: changesForIds(leftGrouped, affectedIds),
        rightChanges: changesForIds(rightGrouped, affectedIds),
        leftIdentityCandidateEvidence: [leftEvidence],
        rightIdentityCandidateEvidence: [rightEvidence],
      });
    }
  }

  for (const component of removalComponents(leftRemovals, rightRemovals)) {
    const leftClosureIds = [...new Set(
      component.left.flatMap(({ closureIds }) => closureIds),
    )].sort(compareText);
    const rightClosureIds = [...new Set(
      component.right.flatMap(({ closureIds }) => closureIds),
    )].sort(compareText);
    const closureIds = [...new Set([
      ...leftClosureIds,
      ...rightClosureIds,
    ])].sort(compareText);
    const affectedIds = [...new Set(
      [...component.left, ...component.right].flatMap(
        ({ affectedIds: ids }) => ids,
      ),
    )].sort(compareText);
    if (closureIds.some((id) => reserved.has(id))) continue;

    if (component.left.length > 0 && component.right.length > 0) {
      for (const id of affectedIds) reserved.add(id);
      if (stableValue(leftClosureIds) === stableValue(rightClosureIds)) {
        decisions.push({
          outcome: "automatic",
          rule: mergeRule("identical-two-sided-change"),
          objectIds: closureIds,
          affectedIds,
          leftChanges: changesForIds(leftGrouped, affectedIds),
          rightChanges: changesForIds(rightGrouped, affectedIds),
          automaticChoice: "left",
        });
      } else {
        decisions.push({
          outcome: "conflict",
          rule: mergeRule("drop-versus-modify"),
          objectIds: closureIds,
          affectedIds,
          leftChanges: changesForIds(leftGrouped, affectedIds),
          rightChanges: changesForIds(rightGrouped, affectedIds),
        });
      }
      continue;
    }
    const removalIntentionsForSide =
      component.left.length > 0 ? component.left : component.right;
    const removalSide = component.left.length > 0
      ? "left" as const
      : "right" as const;
    const oppositeDiff = removalSide === "left" ? rightDiff : leftDiff;
    const oppositeGrouped = removalSide === "left" ? rightGrouped : leftGrouped;
    const targetGraph = buildDependencyGraph(oppositeDiff.target, registry);
    const baseGraph = buildDependencyGraph(oppositeDiff.base, registry);
    const dependencyRoots: {
      readonly id: ObjectId;
      readonly path: readonly ObjectId[];
    }[] = [];
    if (targetGraph.ok) {
      for (const candidateId of [...oppositeGrouped.keys()].sort(compareText)) {
        if (closureIds.includes(candidateId)) continue;
        for (const removedId of closureIds) {
          const path = targetGraph.value.shortestDependencyPath(
            candidateId,
            removedId,
          );
          const basePath = baseGraph.ok
            ? baseGraph.value.shortestDependencyPath(candidateId, removedId)
            : undefined;
          if (path && !basePath) {
            dependencyRoots.push({ id: candidateId, path });
            break;
          }
        }
      }
    }
    const modifiedClosureIds = closureIds.filter((id) =>
      oppositeGrouped.has(id),
    );
    const extraIds = dependencyRoots.map(({ id }) => id);
    const completeAffectedIds = [...new Set([
      ...affectedIds,
      ...extraIds,
      ...modifiedClosureIds,
    ])].sort(compareText);
    for (const id of completeAffectedIds) reserved.add(id);
    if (dependencyRoots.length > 0) {
      const objectIds = [...new Set([
        ...removalIntentionsForSide.map(({ rootId }) => rootId),
        ...extraIds,
      ])].sort(compareText);
      decisions.push({
        outcome: "conflict",
        rule: mergeRule("drop-versus-new-dependency"),
        objectIds,
        affectedIds: completeAffectedIds,
        leftChanges: changesForIds(leftGrouped, completeAffectedIds),
        rightChanges: changesForIds(rightGrouped, completeAffectedIds),
        dependencyPath: [...dependencyRoots].sort((left, right) =>
          compareText(stableValue(left.path), stableValue(right.path)),
        )[0]!.path,
      });
    } else if (modifiedClosureIds.length > 0) {
      decisions.push({
        outcome: "conflict",
        rule: mergeRule("drop-versus-modify"),
        objectIds: [...new Set([
          ...removalIntentionsForSide.map(({ rootId }) => rootId),
          ...modifiedClosureIds,
        ])].sort(compareText),
        affectedIds: completeAffectedIds,
        leftChanges: changesForIds(leftGrouped, completeAffectedIds),
        rightChanges: changesForIds(rightGrouped, completeAffectedIds),
      });
    } else {
      decisions.push({
        outcome: "automatic",
        rule: mergeRule("one-sided-change"),
        objectIds: closureIds,
        affectedIds: completeAffectedIds,
        leftChanges: changesForIds(leftGrouped, completeAffectedIds),
        rightChanges: changesForIds(rightGrouped, completeAffectedIds),
        automaticChoice: removalSide,
      });
    }
  }

  // Different new identities claiming one address cannot be silently paired.
  const additionClosure = (
    graph: ReturnType<typeof buildDependencyGraph>,
    addedIds: ReadonlySet<ObjectId>,
    rootId: ObjectId,
  ): readonly ObjectId[] =>
    (graph.ok ? graph.value.ownedClosure(rootId) : [rootId])
      .filter((id) => addedIds.has(id))
      .sort(compareText);
  for (const leftAddition of leftAdditions) {
    for (const rightAddition of rightAdditions) {
      if (
        leftAddition.objectId === rightAddition.objectId ||
        reserved.has(leftAddition.objectId) ||
        reserved.has(rightAddition.objectId) ||
        stableValue(leftAddition.address) !== stableValue(rightAddition.address)
      ) {
        continue;
      }
      const affectedIds = [...new Set([
        ...additionClosure(
          leftTargetGraph,
          leftAddedIds,
          leftAddition.objectId,
        ),
        ...additionClosure(
          rightTargetGraph,
          rightAddedIds,
          rightAddition.objectId,
        ),
      ])].sort(compareText);
      for (const id of affectedIds) reserved.add(id);
      decisions.push({
        outcome: "conflict",
        rule: mergeRule("independent-creations-same-address"),
        objectIds: affectedIds,
        affectedIds,
        leftChanges: changesForIds(leftGrouped, affectedIds),
        rightChanges: changesForIds(rightGrouped, affectedIds),
      });
    }
  }

  // Known identity lets a rename and a new reference coexist.
  for (const direction of directions) {
    const graph = buildDependencyGraph(direction.second.target, registry);
    if (!graph.ok) continue;
    const renames = direction.first.changes.filter(
      (change): change is Extract<SemanticChange, { kind: "renamed" }> =>
        change.kind === "renamed",
    );
    const additions = direction.second.changes.filter(
      (change): change is Extract<SemanticChange, { kind: "added" }> =>
        change.kind === "added",
    );
    for (const rename of renames) {
      for (const addition of additions) {
        if (
          reserved.has(rename.objectId) ||
          reserved.has(addition.objectId) ||
          direction.secondGrouped.has(rename.objectId)
        ) {
          continue;
        }
        const path = graph.value.shortestReferencePath(
          addition.objectId,
          rename.objectId,
        );
        if (!path) continue;
        const affectedIds = [rename.objectId, addition.objectId].sort(compareText);
        for (const id of affectedIds) reserved.add(id);
        decisions.push({
          outcome: "automatic",
          rule: mergeRule("rename-with-dependent-addition"),
          objectIds: affectedIds,
          affectedIds,
          leftChanges: changesForIds(leftGrouped, affectedIds),
          rightChanges: changesForIds(rightGrouped, affectedIds),
          dependencyPath: path,
          automaticSelections: [
            { objectId: rename.objectId, choice: direction.firstChoice },
            { objectId: addition.objectId, choice: direction.secondChoice },
          ].sort((left, right) => compareText(left.objectId, right.objectId)),
        });
      }
    }
  }

  return { decisions, reserved };
}

function objectDecision(
  registry: ObjectKindRegistry,
  objectId: ObjectId,
  base: ValidatedSchemaSnapshot,
  left: ValidatedSchemaSnapshot,
  right: ValidatedSchemaSnapshot,
  leftChanges: readonly SemanticChange[],
  rightChanges: readonly SemanticChange[],
): MergeDecision {
  const baseObject = ownObject(base, objectId);
  const leftObject = ownObject(left, objectId);
  const rightObject = ownObject(right, objectId);
  const lifecycleMemberIds = [...leftChanges, ...rightChanges]
    .filter(
      (change): change is Extract<
        SemanticChange,
        { kind: "property-changed" }
      > => change.kind === "property-changed",
    )
    .flatMap((change) => [change.before, change.after])
    .flatMap((value) => Array.isArray(value) ? value : [])
    .filter((candidate): candidate is ObjectId => {
      if (typeof candidate !== "string") return false;
      const candidateId = candidate as ObjectId;
      const inBase = ownObject(base, candidateId) !== undefined;
      const inLeft = ownObject(left, candidateId) !== undefined;
      const inRight = ownObject(right, candidateId) !== undefined;
      return inBase !== inLeft || inBase !== inRight || inLeft !== inRight;
    });
  const affectedIds = [...new Set([objectId, ...lifecycleMemberIds])].sort(
    compareText,
  );
  const shared = {
    objectIds: affectedIds,
    affectedIds,
    primaryObjectId: objectId,
    leftChanges,
    rightChanges,
  } as const;

  if (leftChanges.length === 0 || rightChanges.length === 0) {
    return {
      ...shared,
      outcome: "automatic",
      rule: mergeRule("one-sided-change"),
      automaticChoice: leftChanges.length > 0 ? "left" : "right",
    };
  }
  if (!baseObject) {
    if (leftObject && rightObject && stableValue(leftObject) === stableValue(rightObject)) {
      return {
        ...shared,
        outcome: "automatic",
        rule: mergeRule("identical-two-sided-change"),
        automaticChoice: "left",
      };
    }
    return {
      ...shared,
      outcome: "conflict",
      rule: mergeRule("same-property"),
      contestedFactLocators: [{ objectId, aspect: "object" }],
    };
  }
  if (!leftObject && !rightObject) {
    return {
      ...shared,
      outcome: "automatic",
      rule: mergeRule("identical-two-sided-change"),
      automaticChoice: "left",
    };
  }
  if (!leftObject || !rightObject) {
    return {
      ...shared,
      outcome: "conflict",
      rule: mergeRule("drop-versus-modify"),
      safeObject: cloneValue(baseObject),
    };
  }
  if (stableValue(leftObject) === stableValue(rightObject)) {
    return {
      ...shared,
      outcome: "automatic",
      rule: mergeRule("identical-two-sided-change"),
      automaticChoice: "left",
    };
  }

  const merged = handlerFor(registry, baseObject).merge(
    baseObject,
    leftObject as typeof baseObject,
    rightObject as typeof baseObject,
  );
  const leftRenamed = leftObject.name !== baseObject.name;
  const rightRenamed = rightObject.name !== baseObject.name;
  const competingRename =
    leftRenamed && rightRenamed && leftObject.name !== rightObject.name;
  const safeObject = cloneValue(merged.object);
  if (competingRename) {
    return {
      ...shared,
      outcome: "conflict",
      rule: mergeRule("competing-rename"),
      safeObject,
      contestedFactLocators: [{ objectId, aspect: "name" }],
    };
  }
  if (merged.outcome === "conflict") {
    if (leftRenamed || rightRenamed) {
      (safeObject as { name: string }).name = leftRenamed
        ? leftObject.name
        : rightObject.name;
    }
    return {
      ...shared,
      outcome: "conflict",
      rule: cloneValue(merged.rule),
      safeObject,
      contestedFactLocators: merged.conflictingProperties.map((property) => ({
        objectId,
        aspect: "property" as const,
        property,
      })),
    };
  }
  if (leftRenamed || rightRenamed) {
    (safeObject as { name: string }).name = leftRenamed
      ? leftObject.name
      : rightObject.name;
  }
  return {
    ...shared,
    outcome: "automatic",
    rule: cloneValue(merged.rule),
    automaticObject: safeObject,
  };
}

function uniqueChanges(
  changes: readonly SemanticChange[],
): readonly SemanticChange[] {
  const unique = new Map<string, SemanticChange>();
  for (const change of changes) unique.set(stableValue(change), change);
  return [...unique.values()].sort((left, right) =>
    compareText(stableValue(left), stableValue(right)),
  );
}

class IndexUnionFind {
  readonly #parents: Int32Array;
  readonly #ranks: Uint8Array;

  constructor(size: number) {
    this.#parents = Int32Array.from({ length: size }, (_, index) => index);
    this.#ranks = new Uint8Array(size);
  }

  find(index: number): number {
    let root = index;
    while (this.#parents[root] !== root) root = this.#parents[root]!;
    while (this.#parents[index] !== index) {
      const parent = this.#parents[index]!;
      this.#parents[index] = root;
      index = parent;
    }
    return root;
  }

  union(left: number, right: number): void {
    let leftRoot = this.find(left);
    let rightRoot = this.find(right);
    if (leftRoot === rightRoot) return;
    if (this.#ranks[leftRoot]! < this.#ranks[rightRoot]!) {
      [leftRoot, rightRoot] = [rightRoot, leftRoot];
    }
    this.#parents[rightRoot] = leftRoot;
    if (this.#ranks[leftRoot] === this.#ranks[rightRoot]) {
      this.#ranks[leftRoot]! += 1;
    }
  }
}

class IndexMinHeap {
  readonly #values: number[] = [];

  constructor(
    private readonly compare: (left: number, right: number) => number,
  ) {}

  get size(): number {
    return this.#values.length;
  }

  push(value: number): void {
    let index = this.#values.push(value) - 1;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const parent = this.#values[parentIndex]!;
      if (this.compare(parent, value) <= 0) break;
      this.#values[index] = parent;
      index = parentIndex;
    }
    this.#values[index] = value;
  }

  pop(): number | undefined {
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
      const smallerIndex =
        rightIndex < this.#values.length &&
        this.compare(this.#values[rightIndex]!, this.#values[leftIndex]!) < 0
          ? rightIndex
          : leftIndex;
      if (this.compare(last, this.#values[smallerIndex]!) <= 0) break;
      this.#values[index] = this.#values[smallerIndex]!;
      index = smallerIndex;
    }
    this.#values[index] = last;
    return first;
  }
}

function orderedAutomaticMembers(
  members: readonly MergeDecision[],
): readonly MergeDecision[] {
  const fallbackOrder = (left: MergeDecision, right: MergeDecision) => (
    right.affectedIds.length - left.affectedIds.length ||
      compareText(
        proofKey(left.rule.code, left.objectIds),
        proofKey(right.rule.code, right.objectIds),
      )
  );
  const primaryIds = members.map(
    (member) => member.primaryObjectId ?? member.objectIds[0]!,
  );
  const affectedSets = members.map(
    ({ affectedIds }) => new Set(affectedIds),
  );
  const membersByAffectedId = new Map<ObjectId, number[]>();
  for (let index = 0; index < members.length; index += 1) {
    for (const affectedId of members[index]!.affectedIds) {
      const affectedMembers = membersByAffectedId.get(affectedId) ?? [];
      affectedMembers.push(index);
      membersByAffectedId.set(affectedId, affectedMembers);
    }
  }
  const outgoing = Array.from({ length: members.length }, () => [] as number[]);
  const dependencyCounts = new Int32Array(members.length);
  for (
    let candidateIndex = 0;
    candidateIndex < members.length;
    candidateIndex += 1
  ) {
    const affectingPeers =
      membersByAffectedId.get(primaryIds[candidateIndex]!) ?? [];
    for (const peerIndex of affectingPeers) {
      if (
        peerIndex === candidateIndex ||
        affectedSets[candidateIndex]!.has(primaryIds[peerIndex]!)
      ) {
        continue;
      }
      outgoing[peerIndex]!.push(candidateIndex);
      dependencyCounts[candidateIndex]! += 1;
    }
  }

  const compareIndices = (left: number, right: number) =>
    fallbackOrder(members[left]!, members[right]!);
  const ready = new IndexMinHeap(compareIndices);
  for (let index = 0; index < members.length; index += 1) {
    if (dependencyCounts[index] === 0) ready.push(index);
  }
  const fallbackIndices = Array.from(
    { length: members.length },
    (_, index) => index,
  ).sort(compareIndices);
  const processed = new Uint8Array(members.length);
  const ordered: MergeDecision[] = [];
  let fallbackCursor = 0;
  while (ordered.length < members.length) {
    let nextIndex = ready.pop();
    if (nextIndex === undefined) {
      while (
        fallbackCursor < fallbackIndices.length &&
        processed[fallbackIndices[fallbackCursor]!] === 1
      ) {
        fallbackCursor += 1;
      }
      nextIndex = fallbackIndices[fallbackCursor];
      fallbackCursor += 1;
    }
    if (nextIndex === undefined || processed[nextIndex] === 1) continue;
    processed[nextIndex] = 1;
    ordered.push(members[nextIndex]!);
    for (const dependentIndex of outgoing[nextIndex]!) {
      dependencyCounts[dependentIndex]! -= 1;
      if (
        dependencyCounts[dependentIndex] === 0 &&
        processed[dependentIndex] === 0
      ) {
        ready.push(dependentIndex);
      }
    }
  }
  return ordered;
}

function planDecisionComponents(
  candidates: readonly MergeDecision[],
): readonly MergeDecision[] {
  const components: MergeDecision[] = [];
  const orderedCandidates = [...candidates].sort((left, right) =>
    compareText(
      stableValue(left.affectedIds),
      stableValue(right.affectedIds),
    ) || compareText(
      proofKey(left.rule.code, left.objectIds),
      proofKey(right.rule.code, right.objectIds),
    ),
  );

  const unionFind = new IndexUnionFind(orderedCandidates.length);
  const firstCandidateByAffectedId = new Map<ObjectId, number>();
  for (let index = 0; index < orderedCandidates.length; index += 1) {
    for (const affectedId of orderedCandidates[index]!.affectedIds) {
      const firstIndex = firstCandidateByAffectedId.get(affectedId);
      if (firstIndex === undefined) {
        firstCandidateByAffectedId.set(affectedId, index);
      } else {
        unionFind.union(firstIndex, index);
      }
    }
  }
  const memberIndicesByRoot = new Map<number, number[]>();
  for (let index = 0; index < orderedCandidates.length; index += 1) {
    const root = unionFind.find(index);
    const memberIndices = memberIndicesByRoot.get(root) ?? [];
    memberIndices.push(index);
    memberIndicesByRoot.set(root, memberIndices);
  }

  for (const memberIndices of memberIndicesByRoot.values()) {
    const members = memberIndices.map((index) => orderedCandidates[index]!);
    if (members.length === 1) {
      components.push(members[0]!);
      continue;
    }

    const conflicts = members.filter(({ outcome }) => outcome === "conflict");
    const objectIds = [...new Set(
      members.flatMap(({ objectIds: ids }) => ids),
    )].sort(compareText);
    const affectedIds = [...new Set(
      members.flatMap(({ affectedIds: ids }) => ids),
    )].sort(compareText);
    const leftChanges = uniqueChanges(
      members.flatMap(({ leftChanges: changes }) => changes),
    );
    const rightChanges = uniqueChanges(
      members.flatMap(({ rightChanges: changes }) => changes),
    );
    if (conflicts.length === 0) {
      components.push({
        outcome: "automatic",
        rule: mergeRule("overlapping-automatic-changes"),
        objectIds,
        affectedIds,
        leftChanges,
        rightChanges,
        automaticMembers: orderedAutomaticMembers(members),
      });
      continue;
    }

    const leftIdentityCandidateEvidence = conflicts.flatMap(
      ({ leftIdentityCandidateEvidence: evidence }) => evidence ?? [],
    );
    const rightIdentityCandidateEvidence = conflicts.flatMap(
      ({ rightIdentityCandidateEvidence: evidence }) => evidence ?? [],
    );
    components.push({
      outcome: "conflict",
      rule: conflicts.length === 1
        ? cloneValue(conflicts[0]!.rule)
        : mergeRule("overlapping-change"),
      objectIds,
      affectedIds,
      leftChanges,
      rightChanges,
      contestedFactLocators: uniqueFactLocators(
        conflicts.flatMap((conflict) =>
          conflict.contestedFactLocators ?? factLocatorsForChanges([
            ...conflict.leftChanges,
            ...conflict.rightChanges,
          ]),
        ),
      ),
      ...(conflicts.length === 1 && conflicts[0]!.dependencyPath
        ? { dependencyPath: [...conflicts[0]!.dependencyPath] }
        : {}),
      ...(leftIdentityCandidateEvidence.length > 0
        ? { leftIdentityCandidateEvidence }
        : {}),
      ...(rightIdentityCandidateEvidence.length > 0
        ? { rightIdentityCandidateEvidence }
        : {}),
      applyChoice: "base",
    });
  }

  return components.sort((left, right) =>
    compareText(
      proofKey(left.rule.code, left.objectIds),
      proofKey(right.rule.code, right.objectIds),
    ),
  );
}

function decisionProof(
  decision: MergeDecision,
  validation: readonly ProofValidation[],
  resolution: ConflictResolution | undefined,
  unresolved: boolean,
): MergeProof {
  const key = proofKey(decision.rule.code, decision.objectIds);
  const status = decision.outcome === "automatic"
    ? "automatic" as const
    : unresolved || resolution === undefined
      ? "unresolved" as const
      : "resolved" as const;
  const uniqueBaseFacts = new Map<string, ProofFact>();
  for (const change of [...decision.leftChanges, ...decision.rightChanges]) {
    const fact = baseFactFor(change);
    uniqueBaseFacts.set(stableValue(fact), fact);
  }
  return {
    proofKey: key,
    outcome: decision.outcome,
    status,
    objectIds: [...decision.objectIds],
    baseFacts:
      uniqueBaseFacts.size > 0
        ? [...uniqueBaseFacts.values()].sort((left, right) =>
            compareText(stableValue(left), stableValue(right)),
          )
        : [
            {
              code: "base-identities",
              summary: "Base establishes the identities involved in the decision.",
              objectIds: decision.objectIds,
              details: { objectIds: [...decision.objectIds] },
            },
          ],
    leftIntent: [
      ...decision.leftChanges.map(factFor),
      ...(decision.leftIdentityCandidateEvidence ?? []).map(
        identityCandidateFact,
      ),
    ],
    rightIntent: [
      ...decision.rightChanges.map(factFor),
      ...(decision.rightIdentityCandidateEvidence ?? []).map(
        identityCandidateFact,
      ),
    ],
    rule: cloneValue(decision.rule),
    ...(decision.dependencyPath === undefined
      ? {}
      : { dependencyPath: decision.dependencyPath }),
    validation: cloneValue(validation),
    ...(resolution === undefined ? {} : { resolution: cloneValue(resolution) }),
    conclusion:
      decision.rule.code === "ambiguous-identity-after-lineage-loss"
        ? status === "resolved"
          ? `The reviewer selected ${resolution!.kind} without treating either successor as a proven continuation of the removed identity.`
          : status === "unresolved"
            ? "Lineage does not prove either new identity continues the removed identity; a reviewer must choose without heuristic pairing."
            : "The lineage-loss conflict cannot be automatic."
        : status === "automatic"
          ? "The proven intentions are retained automatically."
          : status === "resolved"
            ? `The conflict is resolved by ${resolution!.kind}.`
            : resolution === undefined
              ? "A reviewer must choose a semantic resolution."
              : "The supplied resolution does not produce a valid proposal.",
  };
}

function conflictFor(decision: MergeDecision): MergeConflict {
  const key = proofKey(decision.rule.code, decision.objectIds);
  return {
    id: mergeConflictId(decision.rule.code, decision.objectIds),
    proofKey: key,
    objectIds: [...decision.objectIds],
    rule: cloneValue(decision.rule),
    summary: decision.rule.summary,
  };
}

function applyDecision(
  objects: Record<ObjectId, DatabaseObject>,
  decision: MergeDecision,
  choice: Choice | "automatic" | "safe",
  snapshots: Readonly<Record<Choice, ValidatedSchemaSnapshot>>,
): void {
  if (choice === "automatic" && decision.automaticMembers) {
    for (const member of decision.automaticMembers) {
      applyDecision(objects, member, "automatic", snapshots);
    }
    return;
  }
  if (decision.wholeSnapshot) {
    const selected =
      choice === "left" || choice === "right" ? snapshots[choice] : snapshots.base;
    for (const key of Object.keys(objects)) delete objects[key as ObjectId];
    applySnapshotIds(objects, selected, objectIdsOf(selected));
    return;
  }
  if (choice === "automatic" && decision.automaticObject) {
    objects[decision.primaryObjectId ?? decision.objectIds[0]!] = cloneValue(
      decision.automaticObject,
    );
    return;
  }
  if (choice === "automatic" && decision.automaticSelections) {
    for (const selection of decision.automaticSelections) {
      applySnapshotIds(objects, snapshots[selection.choice], [selection.objectId]);
    }
    return;
  }
  if (choice === "safe" && decision.safeObject) {
    objects[decision.primaryObjectId ?? decision.objectIds[0]!] = cloneValue(
      decision.safeObject,
    );
    return;
  }
  const selectedChoice =
    choice === "automatic"
      ? decision.automaticChoice ?? "base"
      : choice === "safe"
        ? decision.applyChoice ?? "base"
        : choice;
  applySnapshotIds(objects, snapshots[selectedChoice], decision.affectedIds);
}

function validationFor(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): {
  readonly result: SemanticResult<ValidatedSchemaSnapshot>;
  readonly evidence: readonly ProofValidation[];
} {
  const completeResult = validateMergeInputSnapshot(snapshot, registry);
  return {
    result: completeResult,
    evidence: completeResult.ok
      ? validValidation()
      : [
          {
            code: "proposed-snapshot-invalid",
            ok: false,
            problems: cloneValue(completeResult.problems),
          },
        ],
  };
}

function validateMergeInputSnapshot(
  snapshot: SchemaSnapshot,
  registry: ObjectKindRegistry,
): SemanticResult<ValidatedSchemaSnapshot> {
  const validated = validateSchemaSnapshotWithRegistry(snapshot, registry);
  if (!validated.ok) return validated;
  const graph = buildDependencyGraph(validated.value, registry);
  if (!graph.ok) return graph;
  const creationOrder = graph.value.creationOrder();
  if (!creationOrder.ok) return creationOrder;
  const invariantProblems = validateSemanticInvariants(validated.value, registry);
  return invariantProblems.length > 0
    ? { ok: false, problems: invariantProblems }
    : validated;
}

function problemObjectIds(
  problems: readonly SemanticProblem[],
  fallback: readonly ObjectId[],
): readonly ObjectId[] {
  const ids = new Set<ObjectId>();
  for (const problem of problems) {
    if ("objectId" in problem) ids.add(problem.objectId);
    if ("objectIds" in problem) {
      for (const id of problem.objectIds) ids.add(id);
    }
    if ("referencedId" in problem) ids.add(problem.referencedId);
  }
  return (ids.size > 0 ? [...ids] : [...fallback]).sort(compareText);
}

export function analyzeMerge(
  registry: ObjectKindRegistry,
  input: AnalyzeMergeInput,
  applyOperation?: OperationApplier,
): SemanticResult<MergeProposalContent> {
  let parsedResolutions: SemanticResult<readonly ConflictResolution[]>;
  try {
    parsedResolutions = parseConflictResolutions(
      registry,
      input.resolutions as unknown,
    );
  } catch {
    parsedResolutions = {
      ok: false,
      problems: [
        {
          kind: "invalid-conflict-resolution",
          path: ["resolutions"],
          reason: "malformed-resolution-list",
        },
      ],
    };
  }
  if (!parsedResolutions.ok) return parsedResolutions;
  const resolutions = parsedResolutions.value;
  const base = validateMergeInputSnapshot(input.base, registry);
  const left = validateMergeInputSnapshot(input.left, registry);
  const right = validateMergeInputSnapshot(input.right, registry);
  if (!base.ok || !left.ok || !right.ok) {
    return {
      ok: false,
      problems: [
        ...(base.ok ? [] : base.problems),
        ...(left.ok ? [] : left.problems),
        ...(right.ok ? [] : right.problems),
      ],
    };
  }

  const leftCompared = compareSchemaSnapshots(registry, {
    base: base.value,
    target: left.value,
  });
  const rightCompared = compareSchemaSnapshots(registry, {
    base: base.value,
    target: right.value,
  });
  if (!leftCompared.ok || !rightCompared.ok) {
    return {
      ok: false,
      problems: [
        ...(leftCompared.ok ? [] : leftCompared.problems),
        ...(rightCompared.ok ? [] : rightCompared.problems),
      ],
    };
  }

  const leftDiff = leftCompared.value;
  const rightDiff = rightCompared.value;
  const leftChanges = changesByObject(leftDiff.changes);
  const rightChanges = changesByObject(rightDiff.changes);
  const cross = crossBranchDecisions(
    registry,
    leftDiff,
    rightDiff,
    leftChanges,
    rightChanges,
  );
  const decisionCandidates = [...cross.decisions];
  const changedIds = [...new Set([
    ...leftChanges.keys(),
    ...rightChanges.keys(),
  ])].sort(compareText);
  const objectCandidates = changedIds
    .filter((objectId) => !cross.reserved.has(objectId))
    .map((objectId) =>
      objectDecision(
        registry,
        objectId,
        base.value,
        left.value,
        right.value,
        leftChanges.get(objectId) ?? [],
        rightChanges.get(objectId) ?? [],
      ),
    );
  for (const candidate of objectCandidates) {
    decisionCandidates.push({
      ...candidate,
      leftChanges: changesForIds(leftChanges, candidate.affectedIds),
      rightChanges: changesForIds(rightChanges, candidate.affectedIds),
    });
  }
  const decisions = [...planDecisionComponents(decisionCandidates)];
  decisions.sort((first, second) => {
    const firstKey = proofKey(first.rule.code, first.objectIds);
    const secondKey = proofKey(second.rule.code, second.objectIds);
    return compareText(firstKey, secondKey);
  });

  const snapshots = {
    base: base.value,
    left: left.value,
    right: right.value,
  } as const;
  const initialObjects = cloneValue(base.value.objects) as Record<
    ObjectId,
    DatabaseObject
  >;
  for (const decision of decisions) {
    applyDecision(
      initialObjects,
      decision,
      decision.outcome === "automatic" ? "automatic" : "safe",
      snapshots,
    );
  }
  const initialSnapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: initialObjects,
  };
  const initialValidation = validationFor(initialSnapshot, registry);
  let validationDecision: MergeDecision | undefined;
  if (!initialValidation.result.ok) {
    const objectIds = problemObjectIds(
      initialValidation.result.problems,
      changedIds,
    );
    validationDecision = {
      outcome: "conflict",
      rule: mergeRule("invalid-proposed-snapshot"),
      objectIds,
      affectedIds: objectIds,
      leftChanges: changesForIds(leftChanges, objectIds),
      rightChanges: changesForIds(rightChanges, objectIds),
      wholeSnapshot: true,
    };
  }

  const discoverableConflicts = [
    ...decisions.filter((decision) => decision.outcome === "conflict"),
    ...(validationDecision ? [validationDecision] : []),
  ];
  const conflictById = new Map(
    discoverableConflicts.map((decision) => [
      mergeConflictId(decision.rule.code, decision.objectIds),
      decision,
    ]),
  );
  const resolutionById = new Map<ConflictId, ConflictResolution>();
  const resolutionProblems: Extract<
    SemanticProblem,
    { kind: "invalid-conflict-resolution" }
  >[] = [];
  for (const resolution of resolutions) {
    const decision = conflictById.get(resolution.conflictId);
    if (resolutionById.has(resolution.conflictId)) {
      resolutionProblems.push({
        kind: "invalid-conflict-resolution",
        conflictId: resolution.conflictId,
        reason: "duplicate-resolution",
      });
    } else if (!decision) {
      resolutionProblems.push({
        kind: "invalid-conflict-resolution",
        conflictId: resolution.conflictId,
        reason: "stale-conflict",
      });
    } else {
      resolutionById.set(resolution.conflictId, resolution);
    }
  }
  if (resolutionProblems.length > 0) {
    return {
      ok: false,
      problems: resolutionProblems.sort((first, second) => {
        const idOrder = compareText(
          first.conflictId ?? "",
          second.conflictId ?? "",
        );
        return idOrder || compareText(first.reason, second.reason);
      }),
    };
  }

  const objects = cloneValue(base.value.objects) as Record<ObjectId, DatabaseObject>;
  const guidedResolutions: {
    readonly resolution: Extract<ConflictResolution, { kind: "guided" }>;
    readonly decision: MergeDecision;
  }[] = [];
  for (const decision of decisions) {
    if (decision.outcome === "automatic") {
      applyDecision(objects, decision, "automatic", snapshots);
      continue;
    }
    const id = mergeConflictId(decision.rule.code, decision.objectIds);
    const resolution = resolutionById.get(id);
    if (!resolution || resolution.kind === "keep-base") {
      applyDecision(objects, decision, "safe", snapshots);
    } else if (resolution.kind === "use-left") {
      applyDecision(objects, decision, "left", snapshots);
    } else if (resolution.kind === "use-right") {
      applyDecision(objects, decision, "right", snapshots);
    } else {
      applyDecision(objects, decision, "safe", snapshots);
      guidedResolutions.push({ resolution, decision });
    }
  }
  if (validationDecision) {
    const id = mergeConflictId(
      validationDecision.rule.code,
      validationDecision.objectIds,
    );
    const resolution = resolutionById.get(id);
    if (resolution?.kind === "keep-base") {
      applyDecision(objects, validationDecision, "base", snapshots);
    } else if (resolution?.kind === "use-left") {
      applyDecision(objects, validationDecision, "left", snapshots);
    } else if (resolution?.kind === "use-right") {
      applyDecision(objects, validationDecision, "right", snapshots);
    } else if (resolution?.kind === "guided") {
      applyDecision(objects, validationDecision, "base", snapshots);
      guidedResolutions.push({ resolution, decision: validationDecision });
    }
  }

  let proposedSnapshot: SchemaSnapshot = { formatVersion: 1, objects };
  for (const guided of guidedResolutions.sort((first, second) =>
    compareText(first.resolution.conflictId, second.resolution.conflictId),
  )) {
    const { resolution, decision } = guided;
    if (!applyOperation) {
      return {
        ok: false,
        problems: [
          {
            kind: "invalid-conflict-resolution",
            conflictId: resolution.conflictId,
            reason: "stale-conflict",
          },
        ],
      };
    }
    const validBeforeOperation = validateSchemaSnapshotWithRegistry(
      proposedSnapshot,
      registry,
    );
    if (!validBeforeOperation.ok) return validBeforeOperation;
    let current = validBeforeOperation.value;
    const beforeOperations = stableValue(current);
    for (const operation of resolution.operations) {
      const applied = applyOperation({ snapshot: current, operation });
      if (!applied.ok) return applied;
      current = applied.value.snapshot;
    }
    if (stableValue(current) === beforeOperations) {
      return {
        ok: false,
        problems: [
          {
            kind: "invalid-conflict-resolution",
            conflictId: resolution.conflictId,
            reason: "no-op-guided-resolution",
          },
        ],
      };
    }
    const facts = contestedFacts(decision, snapshots);
    if (
      !facts.some((fact) =>
        stableValue(contestedFactValue(validBeforeOperation.value, fact)) !==
        stableValue(contestedFactValue(current, fact)),
      )
    ) {
      return {
        ok: false,
        problems: [
          {
            kind: "invalid-conflict-resolution",
            conflictId: resolution.conflictId,
            reason: "irrelevant-guided-resolution",
          },
        ],
      };
    }
    proposedSnapshot = current;
  }

  const finalValidation = validationFor(proposedSnapshot, registry);
  const validation = finalValidation.evidence;
  const unresolvedDecisions = decisions.filter((decision) => {
    if (decision.outcome !== "conflict") return false;
    const id = mergeConflictId(decision.rule.code, decision.objectIds);
    return !resolutionById.has(id);
  });
  if (!finalValidation.result.ok) {
    const objectIds = problemObjectIds(finalValidation.result.problems, changedIds);
    unresolvedDecisions.push({
      outcome: "conflict",
      rule: mergeRule("invalid-proposed-snapshot"),
      objectIds,
      affectedIds: objectIds,
      leftChanges: changesForIds(leftChanges, objectIds),
      rightChanges: changesForIds(rightChanges, objectIds),
      wholeSnapshot: true,
    });
  }
  const proofDecisions = [
    ...decisions,
    ...(validationDecision ? [validationDecision] : []),
  ];
  for (const decision of unresolvedDecisions) {
    if (
      decision.rule.code === "invalid-proposed-snapshot" &&
      !proofDecisions.some(
        (candidate) =>
          proofKey(candidate.rule.code, candidate.objectIds) ===
          proofKey(decision.rule.code, decision.objectIds),
      )
    ) {
      proofDecisions.push(decision);
    }
  }
  const uniqueProofDecisions = new Map<string, MergeDecision>();
  for (const decision of proofDecisions) {
    uniqueProofDecisions.set(
      proofKey(decision.rule.code, decision.objectIds),
      decision,
    );
  }
  const unresolvedProofKeys = new Set(
    unresolvedDecisions.map((decision) =>
      proofKey(decision.rule.code, decision.objectIds),
    ),
  );
  const proofs = [...uniqueProofDecisions.values()]
    .map((decision) => {
      const key = proofKey(decision.rule.code, decision.objectIds);
      const resolution = decision.outcome === "conflict"
        ? resolutionById.get(
            mergeConflictId(decision.rule.code, decision.objectIds),
          )
        : undefined;
      return decisionProof(
        decision,
        validation,
        resolution,
        unresolvedProofKeys.has(key),
      );
    })
    .sort((first, second) => compareText(first.proofKey, second.proofKey));
  const conflicts = unresolvedDecisions
    .map(conflictFor)
    .sort((first, second) => compareText(first.id, second.id));
  const changeCards = proofs.map((proof) => ({
    key: `card|${proof.proofKey}`,
    proofKey: proof.proofKey,
    outcome: proof.outcome,
    status: proof.status,
    objectIds: [...proof.objectIds],
    summary: proof.conclusion,
  }));

  return {
    ok: true,
    value: {
      base: detachedSnapshot(base.value) as ValidatedSchemaSnapshot,
      left: detachedSnapshot(left.value) as ValidatedSchemaSnapshot,
      right: detachedSnapshot(right.value) as ValidatedSchemaSnapshot,
      leftDiff: cloneValue(leftDiff),
      rightDiff: cloneValue(rightDiff),
      proposedSnapshot: detachedSnapshot(
        finalValidation.result.ok ? finalValidation.result.value : proposedSnapshot,
      ),
      conflicts,
      resolutions: [...cloneValue(resolutions)].sort((first, second) =>
        compareText(first.conflictId, second.conflictId),
      ),
      proofs,
      changeCards,
      validation: cloneValue(validation),
    },
  };
}

export function mergeConflictId(
  rule: MergeRuleCode,
  objectIds: readonly ObjectId[],
): ConflictId {
  return conflictId(`conflict|${encodedParts([rule, ...[...objectIds].sort(compareText)])}`);
}
