import {
  handlerFor,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import { validatePostgresInvariants } from "../object-kinds/postgres-invariants";
import {
  compareSchemaSnapshots,
  type SemanticChange,
  type SemanticDiff,
} from "./compare";
import { buildDependencyGraph } from "./dependency-graph";
import { conflictId, type ConflictId, type ObjectId } from "./ids";
import type {
  DatabaseObject,
  SchemaSnapshot,
  ValidatedSchemaSnapshot,
} from "./model";
import type { SchemaOperation } from "./operations";
import type { SemanticProblem, SemanticResult } from "./result";
import { validateSchemaSnapshotWithRegistry } from "./validate";

export type MergeRuleCode =
  | "one-sided-change"
  | "identical-two-sided-change"
  | "disjoint-property-changes"
  | "rename-with-dependent-addition"
  | "same-property"
  | "competing-rename"
  | "drop-versus-modify"
  | "drop-versus-new-dependency"
  | "independent-creations-same-address"
  | "invalid-proposed-snapshot";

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
  readonly objectIds: readonly ObjectId[];
  readonly baseFacts: readonly ProofFact[];
  readonly leftIntent: readonly ProofFact[];
  readonly rightIntent: readonly ProofFact[];
  readonly rule: MergeRule;
  readonly dependencyPath?: readonly ObjectId[];
  readonly validation: readonly ProofValidation[];
  readonly conclusion: string;
}

export interface SemanticChangeCard {
  readonly key: string;
  readonly proofKey: string;
  readonly outcome: "automatic" | "conflict";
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

const automaticValidation: readonly ProofValidation[] = [
  { code: "proposed-snapshot-valid", ok: true, problems: [] },
];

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
}

type OperationApplier = (input: {
  readonly snapshot: ValidatedSchemaSnapshot;
  readonly operation: SchemaOperation;
}) => SemanticResult<{ readonly snapshot: ValidatedSchemaSnapshot }>;

const ruleSummaries: Readonly<Record<MergeRuleCode, string>> = {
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
  "invalid-proposed-snapshot":
    "The combined proposal does not pass whole-snapshot validation.",
};

function mergeRule(code: MergeRuleCode): MergeRule {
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

  // A removal opposed by a new reference is a primary cross-object conflict.
  for (const direction of directions) {
    const graph = buildDependencyGraph(direction.second.target, registry);
    const baseGraph = buildDependencyGraph(direction.second.base, registry);
    if (!graph.ok) continue;
    const removals = direction.first.changes.filter(
      (change): change is Extract<SemanticChange, { kind: "removed" }> =>
        change.kind === "removed",
    );
    const dependencyRoots = [...direction.secondGrouped.keys()].sort(compareText);
    for (const removal of removals) {
      for (const dependencyRootId of dependencyRoots) {
        if (
          reserved.has(removal.objectId) ||
          reserved.has(dependencyRootId)
        ) {
          continue;
        }
        const path = graph.value.shortestDependencyPath(
          dependencyRootId,
          removal.objectId,
        );
        const existedInBase = ownObject(direction.second.base, dependencyRootId);
        const basePath = baseGraph.ok
          ? baseGraph.value.shortestDependencyPath(
              dependencyRootId,
              removal.objectId,
            )
          : undefined;
        if (!path || (existedInBase && basePath)) continue;
        const removalRelated = branchChangesRelatedToRemoval(
          direction.first.changes,
          removal.objectId,
        );
        const affectedIds = [...new Set([...removalRelated, dependencyRootId])]
          .sort(compareText);
        for (const id of affectedIds) reserved.add(id);
        decisions.push({
          outcome: "conflict",
          rule: mergeRule("drop-versus-new-dependency"),
          objectIds: [removal.objectId, dependencyRootId].sort(compareText),
          affectedIds,
          leftChanges: changesForIds(leftGrouped, affectedIds),
          rightChanges: changesForIds(rightGrouped, affectedIds),
          dependencyPath: path,
        });
      }
    }
  }

  // Different new identities claiming one address cannot be silently paired.
  const leftAdditions = leftDiff.changes.filter(
    (change): change is Extract<SemanticChange, { kind: "added" }> =>
      change.kind === "added",
  );
  const rightAdditions = rightDiff.changes.filter(
    (change): change is Extract<SemanticChange, { kind: "added" }> =>
      change.kind === "added",
  );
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
      const affectedIds = [leftAddition.objectId, rightAddition.objectId].sort(
        compareText,
      );
      for (const id of affectedIds) reserved.add(id);
      decisions.push({
        outcome: "conflict",
        rule: mergeRule("independent-creations-same-address"),
        objectIds: affectedIds,
        affectedIds,
        leftChanges: [leftAddition],
        rightChanges: [rightAddition],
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
  const shared = {
    objectIds: [objectId],
    affectedIds: [objectId],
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
    };
  }
  if (merged.conflictingProperties.length > 0) {
    if (leftRenamed || rightRenamed) {
      (safeObject as { name: string }).name = leftRenamed
        ? leftObject.name
        : rightObject.name;
    }
    return {
      ...shared,
      outcome: "conflict",
      rule: mergeRule("same-property"),
      safeObject,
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
    rule: mergeRule("disjoint-property-changes"),
    automaticObject: safeObject,
  };
}

function decisionProof(
  decision: MergeDecision,
  validation: readonly ProofValidation[],
): MergeProof {
  const key = proofKey(decision.rule.code, decision.objectIds);
  const uniqueBaseFacts = new Map<string, ProofFact>();
  for (const change of [...decision.leftChanges, ...decision.rightChanges]) {
    const fact = baseFactFor(change);
    uniqueBaseFacts.set(stableValue(fact), fact);
  }
  return {
    proofKey: key,
    outcome: decision.outcome,
    objectIds: decision.objectIds,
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
    leftIntent: decision.leftChanges.map(factFor),
    rightIntent: decision.rightChanges.map(factFor),
    rule: decision.rule,
    ...(decision.dependencyPath === undefined
      ? {}
      : { dependencyPath: decision.dependencyPath }),
    validation,
    conclusion:
      decision.outcome === "automatic"
        ? "The proven intentions are retained automatically."
        : "A reviewer must choose a semantic resolution.",
  };
}

function conflictFor(decision: MergeDecision): MergeConflict {
  const key = proofKey(decision.rule.code, decision.objectIds);
  return {
    id: mergeConflictId(decision.rule.code, decision.objectIds),
    proofKey: key,
    objectIds: decision.objectIds,
    rule: decision.rule,
    summary: ruleSummaries[decision.rule.code],
  };
}

function applyDecision(
  objects: Record<ObjectId, DatabaseObject>,
  decision: MergeDecision,
  choice: Choice | "automatic" | "safe",
  snapshots: Readonly<Record<Choice, ValidatedSchemaSnapshot>>,
): void {
  if (decision.wholeSnapshot) {
    const selected =
      choice === "left" || choice === "right" ? snapshots[choice] : snapshots.base;
    for (const key of Object.keys(objects)) delete objects[key as ObjectId];
    applySnapshotIds(objects, selected, objectIdsOf(selected));
    return;
  }
  if (choice === "automatic" && decision.automaticObject) {
    objects[decision.objectIds[0]!] = cloneValue(decision.automaticObject);
    return;
  }
  if (choice === "automatic" && decision.automaticSelections) {
    for (const selection of decision.automaticSelections) {
      applySnapshotIds(objects, snapshots[selection.choice], [selection.objectId]);
    }
    return;
  }
  if (choice === "safe" && decision.safeObject) {
    objects[decision.objectIds[0]!] = cloneValue(decision.safeObject);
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
  const result = validateSchemaSnapshotWithRegistry(snapshot, registry);
  const completeResult: SemanticResult<ValidatedSchemaSnapshot> = result.ok
    ? (() => {
        const problems = validatePostgresInvariants([result.value], registry);
        return problems.length > 0
          ? { ok: false as const, problems }
          : result;
      })()
    : result;
  return {
    result: completeResult,
    evidence: completeResult.ok
      ? automaticValidation
      : [
          {
            code: "proposed-snapshot-invalid",
            ok: false,
            problems: completeResult.problems,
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
  const invariantProblems = validatePostgresInvariants(
    [validated.value],
    registry,
  );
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
  const decisions = [...cross.decisions];
  const changedIds = [...new Set([
    ...leftChanges.keys(),
    ...rightChanges.keys(),
  ])].sort(compareText);
  for (const objectId of changedIds) {
    if (cross.reserved.has(objectId)) continue;
    decisions.push(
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
  }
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
  for (const resolution of input.resolutions) {
    if (resolutionById.has(resolution.conflictId)) {
      resolutionProblems.push({
        kind: "invalid-conflict-resolution",
        conflictId: resolution.conflictId,
        reason: "duplicate-resolution",
      });
    } else if (!conflictById.has(resolution.conflictId)) {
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
        const idOrder = compareText(first.conflictId, second.conflictId);
        return idOrder || compareText(first.reason, second.reason);
      }),
    };
  }

  const objects = cloneValue(base.value.objects) as Record<ObjectId, DatabaseObject>;
  const guidedResolutions: Extract<ConflictResolution, { kind: "guided" }>[] = [];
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
      guidedResolutions.push(resolution);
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
      guidedResolutions.push(resolution);
    }
  }

  let proposedSnapshot: SchemaSnapshot = { formatVersion: 1, objects };
  for (const resolution of guidedResolutions.sort((first, second) =>
    compareText(first.conflictId, second.conflictId),
  )) {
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
    for (const operation of resolution.operations) {
      const applied = applyOperation({ snapshot: current, operation });
      if (!applied.ok) return applied;
      current = applied.value.snapshot;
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
    const currentId = mergeConflictId("invalid-proposed-snapshot", objectIds);
    const resolvedInitialValidation =
      validationDecision &&
      resolutionById.has(
        mergeConflictId(
          validationDecision.rule.code,
          validationDecision.objectIds,
        ),
      ) &&
      currentId ===
        mergeConflictId(
          validationDecision.rule.code,
          validationDecision.objectIds,
        );
    if (!resolvedInitialValidation) {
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
  const proofs = proofDecisions
    .map((decision) => decisionProof(decision, validation))
    .sort((first, second) => compareText(first.proofKey, second.proofKey));
  const conflicts = unresolvedDecisions
    .map(conflictFor)
    .sort((first, second) => compareText(first.id, second.id));
  const changeCards = proofs.map((proof) => ({
    key: `card|${proof.proofKey}`,
    proofKey: proof.proofKey,
    outcome: proof.outcome,
    objectIds: proof.objectIds,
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
      resolutions: [...cloneValue(input.resolutions)].sort((first, second) =>
        compareText(first.conflictId, second.conflictId),
      ),
      proofs,
      changeCards,
      validation,
    },
  };
}

export function mergeConflictId(
  rule: MergeRuleCode,
  objectIds: readonly ObjectId[],
): ConflictId {
  return conflictId(`conflict|${encodedParts([rule, ...[...objectIds].sort(compareText)])}`);
}
