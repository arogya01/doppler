import { expect, test } from "vitest";
import {
  parseProjectDocument,
  serializeProjectDocument,
} from "./index";

function validProjectInput(): unknown {
  return {
    formatVersion: 1,
    id: "project_doppler",
    name: "Doppler",
    createdAt: "2026-08-25T00:00:00.000Z",
    updatedAt: "2026-08-25T00:01:00.000Z",
    revisions: {
      root: {
        id: "root",
        parentIds: [],
        snapshot: { formatVersion: 1, objects: {} },
        evidence: { kind: "import" },
        createdAt: "2026-08-25T00:00:00.000Z",
      },
    },
    branches: {
      main: { id: "main", name: "Main", headRevisionId: "root" },
    },
    proposals: {
      proposal_one: {
        id: "proposal_one",
        baseRevisionId: "root",
        leftRevisionId: "root",
        rightRevisionId: "root",
        status: "draft",
      },
    },
  };
}

test("parses and byte-stably round trips a valid Project Document V1", () => {
  const parsed = parseProjectDocument(validProjectInput());
  expect(parsed.ok).toBe(true);

  if (!parsed.ok) {
    throw new Error("Expected the valid project fixture to parse");
  }

  const bytes = serializeProjectDocument(parsed.value);
  expect(bytes.endsWith("\n")).toBe(true);
  expect(parseProjectDocument(bytes)).toEqual({ ok: true, value: parsed.value });
  expect(serializeProjectDocument(parsed.value)).toBe(bytes);
});

test("reports a newer Project Document version specifically", () => {
  const input = validProjectInput() as ReturnType<typeof validProjectInput> & {
    formatVersion: number;
  };
  input.formatVersion = 2;

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [{ kind: "unsupported-version", formatVersion: 2 }],
  });
});

test("rejects duplicate branch names through history validation", () => {
  const input = validProjectInput() as any;
  input.branches.feature = {
    id: "feature",
    name: "Main",
    headRevisionId: "root",
  };

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "duplicate-branch-name",
        name: "Main",
        branchIds: ["feature", "main"],
      },
    ],
  });
});

test("rejects a missing branch head", () => {
  const input = validProjectInput() as any;
  input.branches.main.headRevisionId = "missing";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      { kind: "missing-branch-head", branchId: "main", revisionId: "missing" },
    ],
  });
});

test("validates every persisted Schema Snapshot", () => {
  const input = validProjectInput() as any;
  input.revisions.root.snapshot.objects.wrong_key = {
    id: "table_customers",
    kind: "table",
    namespace: "public",
    name: "customers",
    columnIds: [],
  };

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-revision-snapshot",
        revisionId: "root",
        problems: [
          {
            kind: "invalid-address",
            objectId: "wrong_key",
            reason: "registry-key-mismatch",
          },
        ],
      },
    ],
  });
});

test("rejects unknown persisted fields", () => {
  const input = validProjectInput() as any;
  input.unversionedPayload = true;
  const result = parseProjectDocument(input);

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.problems).toContainEqual({
      kind: "invalid-project-document",
      path: [],
      reason: 'Unrecognized key: "unversionedPayload"',
    });
  }
});

test("serialization is stable across registry insertion order", () => {
  const first = validProjectInput() as any;
  first.proposals.proposal_two = {
    id: "proposal_two",
    baseRevisionId: "root",
    leftRevisionId: "root",
    rightRevisionId: "root",
    status: "draft",
  };
  const second = structuredClone(first);
  second.proposals = {
    proposal_two: second.proposals.proposal_two,
    proposal_one: second.proposals.proposal_one,
  };
  const parsedFirst = parseProjectDocument(first);
  const parsedSecond = parseProjectDocument(second);

  expect(parsedFirst.ok).toBe(true);
  expect(parsedSecond.ok).toBe(true);
  if (parsedFirst.ok && parsedSecond.ok) {
    expect(serializeProjectDocument(parsedFirst.value)).toBe(
      serializeProjectDocument(parsedSecond.value),
    );
  }
});

test("rejects a proposal registry key mismatch", () => {
  const input = validProjectInput() as any;
  input.proposals.wrong_key = input.proposals.proposal_one;
  delete input.proposals.proposal_one;

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "proposal-key-mismatch",
        registryProposalId: "wrong_key",
        proposalId: "proposal_one",
      },
    ],
  });
});

test("rejects a proposal pin that does not reference a stored revision", () => {
  const input = validProjectInput() as any;
  input.proposals.proposal_one.leftRevisionId = "missing";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "missing-proposal-revision",
        proposalId: "proposal_one",
        field: "leftRevisionId",
        revisionId: "missing",
      },
    ],
  });
});

test("enforces proposal finalization state", () => {
  const draft = validProjectInput() as any;
  draft.proposals.proposal_one.finalizedRevisionId = "root";
  expect(parseProjectDocument(draft)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-proposal-finalization",
        proposalId: "proposal_one",
        status: "draft",
        reason: "draft-has-finalized-revision",
      },
    ],
  });

  const finalized = validProjectInput() as any;
  finalized.proposals.proposal_one.status = "finalized";
  expect(parseProjectDocument(finalized)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-proposal-finalization",
        proposalId: "proposal_one",
        status: "finalized",
        reason: "finalized-missing-finalized-revision",
      },
    ],
  });
});
