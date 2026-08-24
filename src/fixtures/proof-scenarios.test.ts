import { expect, test } from "vitest";

import { objectKindRegistry } from "../object-kinds/registry";
import { postgresSchema } from "../postgres-schema";
import {
  parseProjectDocument,
  serializeProjectDocument,
} from "../project-workspace";
import {
  analyzeHistory,
  createSemanticEngine,
  objectId,
  type MergeProposalContent,
} from "../semantic-engine";
import {
  commerceProjectIds,
  commerceSnapshot,
} from "./commerce-project";
import {
  commerceProofProjectDocument,
  proofScenarios,
} from "./proof-scenarios";

test("defines the six accepted executable proof scenarios", () => {
  expect(proofScenarios).toHaveLength(6);
});

function artifact(proposal: MergeProposalContent) {
  return {
    conflicts: proposal.conflicts.map((conflict) => ({
      id: conflict.id,
      proofKey: conflict.proofKey,
      ruleCode: conflict.rule.code,
      objectIds: conflict.objectIds,
    })),
    proofs: proposal.proofs.map((proof) => ({
      proofKey: proof.proofKey,
      outcome: proof.outcome,
      status: proof.status,
      ruleCode: proof.rule.code,
      objectIds: proof.objectIds,
      dependencyPath: proof.dependencyPath ?? null,
      validationCodes: proof.validation.map((validation) => validation.code),
      resolution: proof.resolution?.kind ?? null,
    })),
    validation: proposal.validation.map(({ code, ok }) => ({ code, ok })),
    resolutions: proposal.resolutions.map(({ conflictId, kind }) => ({
      conflictId,
      kind,
    })),
  };
}

for (const scenario of proofScenarios) {
  test(scenario.name, async () => {
    if (scenario.kind === "import") {
      let next = 0;
      const result = await postgresSchema.importSql({
        sql: scenario.sql,
        nextId: () => objectId(`unsupported_${++next}`),
      });
      expect(result).toEqual({ ok: false, problems: scenario.expectedProblems });
      expect(next).toBe(0);
      return;
    }

    expect(scenario.pins.left.branchName).not.toBe(scenario.pins.right.branchName);
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge(
      scenario.input,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(artifact(result.value)).toEqual(scenario.expectedUnresolved);

    const resolved = scenario.resolutions
      ? createSemanticEngine(objectKindRegistry).analyzeMerge({
          ...scenario.input,
          resolutions: scenario.resolutions,
        })
      : result;
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    if (scenario.expectedResolved) {
      expect(artifact(resolved.value)).toEqual(scenario.expectedResolved);
    }
    const rendered = postgresSchema.renderSnapshot(resolved.value.proposedSnapshot);
    expect(rendered).toEqual({ ok: true, value: scenario.expectedSql });
  });
}

test("repeats every merge byte-for-byte and preserves semantic Left/Right symmetry", () => {
  const engine = createSemanticEngine(objectKindRegistry);
  for (const scenario of proofScenarios) {
    if (scenario.kind !== "merge") continue;
    const first = engine.analyzeMerge(scenario.input);
    const second = engine.analyzeMerge(scenario.input);
    expect(second).toEqual(first);
    expect(first.ok).toBe(true);
    if (!first.ok) continue;

    const swapped = engine.analyzeMerge({
      base: scenario.input.base,
      left: scenario.input.right,
      right: scenario.input.left,
      resolutions: [],
    });
    expect(swapped.ok).toBe(true);
    if (!swapped.ok) continue;
    expect({
      artifact: artifact(swapped.value),
      proposedSnapshot: swapped.value.proposedSnapshot,
    }).toEqual({
      artifact: artifact(first.value),
      proposedSnapshot: first.value.proposedSnapshot,
    });
  }
});

test("keeps lineage-loss identities separate instead of guessing a rename", () => {
  const scenario = proofScenarios.find(
    (candidate) =>
      candidate.kind === "merge" && candidate.name.includes("lineage loss"),
  );
  expect(scenario?.kind).toBe("merge");
  if (!scenario || scenario.kind !== "merge") return;
  const result = createSemanticEngine(objectKindRegistry).analyzeMerge(
    scenario.input,
  );
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.conflicts[0]?.objectIds).toEqual([
    objectId("column_customer_contact_name_left"),
    objectId("column_customer_contact_name_right"),
    objectId("column_customer_name"),
  ]);
  expect(
    [...result.value.leftDiff.changes, ...result.value.rightDiff.changes].some(
      (change) => change.kind === "renamed",
    ),
  ).toBe(false);
});

test("round-trips the extended demo Project Document with executable scenario pins", () => {
  const parsed = parseProjectDocument(commerceProofProjectDocument);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  const bytes = serializeProjectDocument(parsed.value);
  expect(serializeProjectDocument(parsed.value)).toBe(bytes);
  expect(parseProjectDocument(bytes)).toEqual(parsed);
  expect(parsed.value.id).toBe(commerceProjectIds.project);
  expect(Object.keys(parsed.value.revisions).sort()).toEqual(
    Object.keys(commerceProofProjectDocument.revisions).sort(),
  );
  expect(Object.keys(parsed.value.branches).sort()).toEqual(
    Object.keys(commerceProofProjectDocument.branches).sort(),
  );
  expect(parsed.value.revisions[commerceProjectIds.baseRevision]?.snapshot).toEqual(
    commerceSnapshot,
  );
  const history = analyzeHistory(parsed.value.revisions, parsed.value.branches);
  expect(history.ok).toBe(true);
  if (!history.ok) return;
  const engine = createSemanticEngine(objectKindRegistry);
  for (const revision of Object.values(parsed.value.revisions)) {
    if (revision.evidence.kind !== "operation") continue;
    const parentId = revision.parentIds[0];
    expect(parentId).toBeDefined();
    if (!parentId) continue;
    const parent = parsed.value.revisions[parentId];
    expect(parent).toBeDefined();
    if (!parent) continue;
    const replayed = engine.applyOperation({
      snapshot: parent.snapshot,
      operation: revision.evidence.operation,
    });
    expect(replayed).toMatchObject({ ok: true });
    if (replayed.ok) expect(replayed.value.snapshot).toEqual(revision.snapshot);
  }
  const branchIds = new Set<string>();
  const revisionIds = new Set<string>();
  for (const scenario of proofScenarios) {
    if (scenario.kind !== "merge") continue;
    expect(scenario.pins.baseRevisionId).toBe(commerceProjectIds.baseRevision);
    expect(branchIds.has(scenario.pins.left.branchId)).toBe(false);
    expect(branchIds.has(scenario.pins.right.branchId)).toBe(false);
    expect(revisionIds.has(scenario.pins.left.revisionId)).toBe(false);
    expect(revisionIds.has(scenario.pins.right.revisionId)).toBe(false);
    branchIds.add(scenario.pins.left.branchId);
    branchIds.add(scenario.pins.right.branchId);
    revisionIds.add(scenario.pins.left.revisionId);
    revisionIds.add(scenario.pins.right.revisionId);
    const base = parsed.value.revisions[scenario.pins.baseRevisionId];
    const leftBranch = parsed.value.branches[scenario.pins.left.branchId];
    const rightBranch = parsed.value.branches[scenario.pins.right.branchId];
    const left = parsed.value.revisions[scenario.pins.left.revisionId];
    const right = parsed.value.revisions[scenario.pins.right.revisionId];
    expect(base?.snapshot).toEqual(scenario.input.base);
    expect(leftBranch).toEqual({
      id: scenario.pins.left.branchId,
      name: scenario.pins.left.branchName,
      headRevisionId: scenario.pins.left.revisionId,
    });
    expect(rightBranch).toEqual({
      id: scenario.pins.right.branchId,
      name: scenario.pins.right.branchName,
      headRevisionId: scenario.pins.right.revisionId,
    });
    expect(left?.snapshot).toEqual(scenario.input.left);
    expect(right?.snapshot).toEqual(scenario.input.right);
    expect(
      history.value.findMergeBase(
        scenario.pins.left.revisionId,
        scenario.pins.right.revisionId,
      ),
    ).toEqual({ ok: true, value: scenario.pins.baseRevisionId });
  }
});

function fullEvidence(proposal: MergeProposalContent) {
  return {
    conflicts: proposal.conflicts,
    proofs: proposal.proofs,
    changeCards: proposal.changeCards,
    validation: proposal.validation,
    resolutions: proposal.resolutions,
  };
}

function normalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeJson);
  if (value && typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, normalizeJson(record[key])]),
    );
  }
  return value;
}

test("pins the complete proof contract and canonical SQL bytes", async () => {
  const project = parseProjectDocument(commerceProofProjectDocument);
  expect(project.ok).toBe(true);
  if (!project.ok) return;
  const engine = createSemanticEngine(objectKindRegistry);
  const contract = proofScenarios.map((scenario) => {
    if (scenario.kind === "import") {
      return {
        kind: scenario.kind,
        name: scenario.name,
        sql: scenario.sql,
        expectedProblems: scenario.expectedProblems,
      };
    }
    const unresolved = engine.analyzeMerge(scenario.input);
    expect(unresolved.ok).toBe(true);
    if (!unresolved.ok) throw new Error("Expected unresolved proof proposal");
    const resolved = scenario.resolutions
      ? engine.analyzeMerge({
          ...scenario.input,
          resolutions: scenario.resolutions,
        })
      : unresolved;
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("Expected resolved proof proposal");
    for (const proof of unresolved.value.proofs) {
      expect(proof.baseFacts.length).toBeGreaterThan(0);
      expect(proof.rule.summary.length).toBeGreaterThan(0);
      expect(proof.conclusion.length).toBeGreaterThan(0);
      expect(proof.validation.length).toBeGreaterThan(0);
    }
    expect(unresolved.value.changeCards).toHaveLength(
      unresolved.value.proofs.length,
    );
    return {
      kind: scenario.kind,
      name: scenario.name,
      pins: scenario.pins,
      expectedUnresolved: scenario.expectedUnresolved,
      expectedResolved: scenario.expectedResolved ?? null,
      unresolvedEvidence: fullEvidence(unresolved.value),
      resolvedEvidence: fullEvidence(resolved.value),
      expectedSql: scenario.expectedSql,
    };
  });
  await expect(
    `${serializeProjectDocument(project.value)}\n${JSON.stringify(normalizeJson(contract), null, 2)}\n`,
  ).toMatchFileSnapshot("./__snapshots__/proof-scenarios.txt");
});
