import { expect, test } from "vitest";

import { objectKindRegistry } from "../object-kinds/registry";
import { postgresSchema } from "../postgres-schema";
import {
  parseProjectDocument,
  serializeProjectDocument,
} from "../project-workspace";
import {
  createSemanticEngine,
  objectId,
  type MergeProposalContent,
} from "../semantic-engine";
import {
  commerceProjectDocument,
  commerceProjectIds,
  commerceSnapshot,
} from "./commerce-project";
import { proofScenarios } from "./proof-scenarios";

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
    objectId("table_customers"),
  ]);
  expect(
    [...result.value.leftDiff.changes, ...result.value.rightDiff.changes].some(
      (change) => change.kind === "renamed",
    ),
  ).toBe(false);
});

test("round-trips the demo Project Document without changing identity or history", () => {
  const parsed = parseProjectDocument(commerceProjectDocument);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  const bytes = serializeProjectDocument(parsed.value);
  expect(serializeProjectDocument(parsed.value)).toBe(bytes);
  expect(parseProjectDocument(bytes)).toEqual(parsed);
  expect(parsed.value.id).toBe(commerceProjectIds.project);
  expect(Object.keys(parsed.value.revisions).sort()).toEqual(
    Object.keys(commerceProjectDocument.revisions).sort(),
  );
  expect(Object.keys(parsed.value.branches).sort()).toEqual(
    Object.keys(commerceProjectDocument.branches).sort(),
  );
  expect(parsed.value.revisions[commerceProjectIds.baseRevision]?.snapshot).toEqual(
    commerceSnapshot,
  );
});

test("pins the complete proof contract and canonical SQL bytes", async () => {
  const project = parseProjectDocument(commerceProjectDocument);
  expect(project.ok).toBe(true);
  if (!project.ok) return;
  const contract = proofScenarios.map((scenario) =>
    scenario.kind === "import"
      ? {
          kind: scenario.kind,
          name: scenario.name,
          sql: scenario.sql,
          expectedProblems: scenario.expectedProblems,
        }
      : {
          kind: scenario.kind,
          name: scenario.name,
          pins: scenario.pins,
          expectedUnresolved: scenario.expectedUnresolved,
          expectedResolved: scenario.expectedResolved ?? null,
          expectedSql: scenario.expectedSql,
        },
  );
  await expect(
    `${serializeProjectDocument(project.value)}\n${JSON.stringify(contract, null, 2)}\n`,
  ).toMatchFileSnapshot("./__snapshots__/proof-scenarios.txt");
});
