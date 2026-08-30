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
    defaultTargetBranchId: "main",
    revisions: {
      root: {
        id: "root",
        parentIds: [],
        snapshot: { formatVersion: 1, objects: {} },
        evidence: { kind: "import" },
        message: "Import PostgreSQL schema",
        createdAt: "2026-08-25T00:00:00.000Z",
      },
    },
    branches: {
      main: { id: "main", name: "Main", headRevisionId: "root" },
      left_source: {
        id: "left_source",
        name: "Left source",
        headRevisionId: "root",
      },
      right_source: {
        id: "right_source",
        name: "Right source",
        headRevisionId: "root",
      },
    },
    proposals: {
      proposal_one: {
        id: "proposal_one",
        title: "Right source -> Left source",
        baseRevisionId: "root",
        sourceBranchId: "right_source",
        targetBranchId: "left_source",
        sourceRevisionId: "root",
        targetRevisionId: "root",
        status: "draft",
      },
    },
  };
}

function validFinalizedProjectInput(): any {
  const input = validProjectInput() as any;
  input.revisions.left = {
    id: "left",
    parentIds: ["root"],
    snapshot: {
      formatVersion: 1,
      objects: {
        left_table: {
          id: "left_table",
          kind: "table",
          namespace: "public",
          name: "left_table",
          columnIds: [],
        },
      },
    },
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: "unused_left" },
    },
    message: "Apply schema operation",
    createdAt: "2026-08-25T00:00:01.000Z",
  };
  input.revisions.right = {
    id: "right",
    parentIds: ["root"],
    snapshot: {
      formatVersion: 1,
      objects: {
        right_table: {
          id: "right_table",
          kind: "table",
          namespace: "public",
          name: "right_table",
          columnIds: [],
        },
      },
    },
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: "unused_right" },
    },
    message: "Apply schema operation",
    createdAt: "2026-08-25T00:00:01.000Z",
  };
  input.revisions.merge = {
    id: "merge",
    parentIds: ["left", "right"],
    snapshot: { formatVersion: 1, objects: {} },
    evidence: {
      kind: "merge",
      proposalId: "proposal_one",
      baseRevisionId: "root",
      leftRevisionId: "left",
      rightRevisionId: "right",
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  };
  input.branches.main.headRevisionId = "merge";
  input.branches.left_source.headRevisionId = "left";
  input.branches.right_source.headRevisionId = "right";
  input.proposals.proposal_one = {
    id: "proposal_one",
    title: "Right source -> Left source",
    baseRevisionId: "root",
    sourceBranchId: "right_source",
    targetBranchId: "left_source",
    sourceRevisionId: "right",
    targetRevisionId: "left",
    status: "merged",
    finalizedRevisionId: "merge",
  };
  return input;
}

function ownRecord<T>(
  entries: readonly (readonly [string, T])[],
): Record<string, T> {
  const record = Object.create(null) as Record<string, T>;
  for (const [key, value] of entries) {
    Object.defineProperty(record, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return record;
}

function defineOwnPrototypeField(target: object): void {
  Object.defineProperty(target, "__proto__", {
    value: { injected: true },
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

test("rejects a revision missing a message", () => {
  const input = validProjectInput() as any;
  delete input.revisions.root.message;
  const parsed = parseProjectDocument(input);
  expect(parsed.ok).toBe(false);
  if (parsed.ok) return;
  expect(parsed.problems).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "invalid-project-document",
        path: ["revisions", "root", "message"],
      }),
    ]),
  );
});

test("sql evidence round-trips through the project document", () => {
  const input = validProjectInput() as any;
  input.revisions.root.message = "Import PostgreSQL schema";
  input.revisions.orders = {
    id: "orders",
    parentIds: ["root"],
    snapshot: {
      formatVersion: 1,
      objects: {
        orders: {
          id: "orders",
          kind: "table",
          namespace: "public",
          name: "orders",
          columnIds: [],
        },
      },
    },
    evidence: {
      kind: "sql",
      sql: 'CREATE TABLE "public"."orders" ();',
      identityDecisions: [],
    },
    message: "Add orders",
    createdAt: "2026-08-29T00:00:00.000Z",
  };
  input.branches.main.headRevisionId = "orders";

  const parsed = parseProjectDocument(input);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(
    Object.values(parsed.value.revisions).find(
      (revision) => revision.message === "Add orders",
    ),
  ).toMatchObject({
    message: "Add orders",
    evidence: {
      kind: "sql",
      sql: 'CREATE TABLE "public"."orders" ();',
      identityDecisions: [],
    },
  });
  const bytes = serializeProjectDocument(parsed.value);
  expect(parseProjectDocument(bytes)).toEqual({ ok: true, value: parsed.value });
});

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

test("normalizes omitted proposal resolutions and preserves accepted choices", () => {
  const omitted = parseProjectDocument(validProjectInput());
  expect(omitted).toMatchObject({
    ok: true,
    value: { proposals: { proposal_one: { resolutions: [] } } },
  });

  const input = validProjectInput() as any;
  input.proposals.proposal_one.resolutions = [
    { kind: "keep-base", conflictId: "conflict_one" },
  ];
  expect(parseProjectDocument(input)).toMatchObject({
    ok: true,
    value: {
      proposals: {
        proposal_one: {
          resolutions: [{ kind: "keep-base", conflictId: "conflict_one" }],
        },
      },
    },
  });
});

test("accepts legacy V1 proposals without inventing a creation timestamp", () => {
  const parsed = parseProjectDocument(validProjectInput());
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(Object.values(parsed.value.proposals)[0]).not.toHaveProperty("createdAt");
});

test("rejects legacy V1 proposals that predate durable source branch links", () => {
  const input = validProjectInput() as any;
  delete input.proposals.proposal_one.sourceBranchId;
  delete input.proposals.proposal_one.targetBranchId;

  expect(parseProjectDocument(input)).toMatchObject({
    ok: false,
    problems: [
      { kind: "invalid-project-document", path: ["proposals", "proposal_one", "sourceBranchId"] },
      { kind: "invalid-project-document", path: ["proposals", "proposal_one", "targetBranchId"] },
    ],
  });
});

test("rejects left/right/result proposal fields and finalized status", () => {
  const directional = validProjectInput() as any;
  directional.proposals.proposal_one.leftBranchId = "left_source";
  directional.proposals.proposal_one.rightBranchId = "right_source";
  expect(parseProjectDocument(directional)).toMatchObject({
    ok: false,
    problems: expect.arrayContaining([
      expect.objectContaining({
        kind: "invalid-project-document",
        path: ["proposals", "proposal_one"],
      }),
    ]),
  });

  const resultBranch = validProjectInput() as any;
  resultBranch.proposals.proposal_one.resultBranchId = "main";
  expect(parseProjectDocument(resultBranch)).toMatchObject({
    ok: false,
    problems: expect.arrayContaining([
      expect.objectContaining({
        kind: "invalid-project-document",
        path: ["proposals", "proposal_one"],
      }),
    ]),
  });

  const finalized = validProjectInput() as any;
  finalized.proposals.proposal_one.status = "finalized";
  expect(parseProjectDocument(finalized)).toMatchObject({
    ok: false,
    problems: expect.arrayContaining([
      expect.objectContaining({
        kind: "invalid-project-document",
        path: expect.arrayContaining(["proposals", "proposal_one"]),
      }),
    ]),
  });
});

test("requires defaultTargetBranchId", () => {
  const input = validProjectInput() as any;
  delete input.defaultTargetBranchId;
  expect(parseProjectDocument(input)).toMatchObject({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path: ["defaultTargetBranchId"],
      },
    ],
  });
});

test("accepts explicit identity-pairing revision evidence", () => {
  const input = validProjectInput() as any;
  input.revisions.root.snapshot.objects.established = {
    id: "established",
    kind: "table",
    namespace: "public",
    name: "customers",
    columnIds: [],
  };
  input.revisions.lost = {
    id: "lost",
    parentIds: ["root"],
    snapshot: {
      formatVersion: 1,
      objects: {
        candidate: {
          id: "candidate",
          kind: "table",
          namespace: "public",
          name: "customers",
          columnIds: [],
        },
      },
    },
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: "established" },
    },
    message: "Apply schema operation",
    createdAt: "2026-08-25T00:00:00.500Z",
  };
  input.revisions.paired = {
    id: "paired",
    parentIds: ["lost"],
    snapshot: {
      formatVersion: 1,
      objects: {
        established: {
          id: "established",
          kind: "table",
          namespace: "public",
          name: "customers",
          columnIds: [],
        },
      },
    },
    evidence: {
      kind: "identity-pairing",
      candidateObjectId: "candidate",
      establishedObjectId: "established",
      baseRevisionId: "root",
    },
    message: "Pair object identity",
    createdAt: "2026-08-25T00:00:01.000Z",
  };
  input.branches.main.headRevisionId = "paired";

  expect(parseProjectDocument(input)).toMatchObject({ ok: true });
});

test("rejects identity-pairing evidence that does not exactly replay", () => {
  const input = validProjectInput() as any;
  input.revisions.paired = {
    id: "paired",
    parentIds: ["root"],
    snapshot: {
      formatVersion: 1,
      objects: {
        unrelated: {
          id: "unrelated",
          kind: "table",
          namespace: "public",
          name: "unrelated",
          columnIds: [],
        },
      },
    },
    evidence: {
      kind: "identity-pairing",
      candidateObjectId: "candidate",
      establishedObjectId: "established",
      baseRevisionId: "root",
    },
    message: "Pair object identity",
    createdAt: "2026-08-25T00:00:01.000Z",
  };
  input.branches.main.headRevisionId = "paired";

  expect(parseProjectDocument(input)).toMatchObject({
    ok: false,
    problems: [{ kind: "invalid-identity-pairing-evidence", revisionId: "paired" }],
  });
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

test("dispatches a newer format before applying V1 prototype rules", () => {
  const input = validProjectInput() as any;
  input.formatVersion = 2;
  defineOwnPrototypeField(input);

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
    title: "Right source -> Left source",
    baseRevisionId: "root",
    sourceBranchId: "right_source",
    targetBranchId: "left_source",
    sourceRevisionId: "root",
    targetRevisionId: "root",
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
  input.proposals.proposal_one.targetRevisionId = "missing";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "missing-proposal-revision",
        proposalId: "proposal_one",
        field: "targetRevisionId",
        revisionId: "missing",
      },
    ],
  });
});

test("rejects an unrelated merge base on a draft proposal", () => {
  const input = validProjectInput() as any;
  input.revisions.unrelated = {
    ...input.revisions.root,
    id: "unrelated",
  };
  input.proposals.proposal_one.baseRevisionId = "unrelated";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "proposal-base-mismatch",
        proposalId: "proposal_one",
        baseRevisionId: "unrelated",
        actualBaseRevisionId: "root",
      },
    ],
  });
});

test("preserves a structured no-base failure for draft proposal pins", () => {
  const input = validProjectInput() as any;
  input.revisions.right_root = {
    ...input.revisions.root,
    id: "right_root",
  };
  input.proposals.proposal_one.sourceRevisionId = "right_root";
  input.branches.right_source.headRevisionId = "right_root";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "no-merge-base",
        leftRevisionId: "root",
        rightRevisionId: "right_root",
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

  const merged = validProjectInput() as any;
  merged.proposals.proposal_one.status = "merged";
  expect(parseProjectDocument(merged)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-proposal-finalization",
        proposalId: "proposal_one",
        status: "merged",
        reason: "merged-missing-finalized-revision",
      },
    ],
  });
});

test("preserves matching prototype-sensitive IDs in every registry", () => {
  const input = validProjectInput() as any;
  const root = input.revisions.root;
  root.id = "__proto__";
  root.snapshot.objects = ownRecord([
    [
      "__proto__",
      {
        id: "__proto__",
        kind: "table",
        namespace: "public",
        name: "prototype_table",
        columnIds: [],
      },
    ],
  ]);
  input.revisions = ownRecord([["__proto__", root]]);
  input.branches = ownRecord([
    [
      "constructor",
      { id: "constructor", name: "Main", headRevisionId: "__proto__" },
    ],
    [
      "toString",
      { id: "toString", name: "Right", headRevisionId: "__proto__" },
    ],
  ]);
  input.proposals.proposal_one.id = "__proto__";
  input.proposals.proposal_one.baseRevisionId = "__proto__";
  input.proposals.proposal_one.sourceRevisionId = "__proto__";
  input.proposals.proposal_one.targetRevisionId = "__proto__";
  input.proposals.proposal_one.sourceBranchId = "toString";
  input.proposals.proposal_one.targetBranchId = "constructor";
  input.defaultTargetBranchId = "constructor";
  input.proposals = ownRecord([
    ["__proto__", input.proposals.proposal_one],
  ]);

  const parsed = parseProjectDocument(input);
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(Object.keys(parsed.value.revisions)).toEqual(["__proto__"]);
    expect(Object.keys(parsed.value.branches)).toEqual([
      "constructor",
      "toString",
    ]);
    expect(Object.keys(parsed.value.proposals)).toEqual(["__proto__"]);
    expect(
      Object.keys(Object.values(parsed.value.revisions)[0]!.snapshot.objects),
    ).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(parsed.value.revisions)).toBeNull();
    expect(parseProjectDocument(serializeProjectDocument(parsed.value))).toEqual(
      parsed,
    );
  }
});

test.each([
  {
    location: "top level",
    path: ["__proto__"],
    mutate(input: any) {
      defineOwnPrototypeField(input);
    },
  },
  {
    location: "revision",
    path: ["revisions", "root", "__proto__"],
    mutate(input: any) {
      defineOwnPrototypeField(input.revisions.root);
    },
  },
  {
    location: "branch",
    path: ["branches", "main", "__proto__"],
    mutate(input: any) {
      defineOwnPrototypeField(input.branches.main);
    },
  },
  {
    location: "proposal",
    path: ["proposals", "proposal_one", "__proto__"],
    mutate(input: any) {
      defineOwnPrototypeField(input.proposals.proposal_one);
    },
  },
  {
    location: "evidence",
    path: ["revisions", "root", "evidence", "__proto__"],
    mutate(input: any) {
      defineOwnPrototypeField(input.revisions.root.evidence);
    },
  },
  {
    location: "operation",
    path: ["revisions", "root", "evidence", "operation", "__proto__"],
    mutate(input: any) {
      input.revisions.root.parentIds = ["parent"];
      input.revisions.root.evidence = {
        kind: "operation",
        operation: { kind: "remove-object", objectId: "unused" },
      };
      defineOwnPrototypeField(input.revisions.root.evidence.operation);
    },
  },
  {
    location: "database object",
    path: [
      "revisions",
      "root",
      "snapshot",
      "objects",
      "table_customers",
      "__proto__",
    ],
    mutate(input: any) {
      const table = {
        id: "table_customers",
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      };
      defineOwnPrototypeField(table);
      input.revisions.root.snapshot.objects.table_customers = table;
    },
  },
])("rejects an own __proto__ field inside a typed $location object", ({ path, mutate }) => {
  const input = validProjectInput() as any;
  mutate(input);

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path,
        reason: 'Unrecognized key: "__proto__"',
      },
    ],
  });
});

test("round trips reciprocal finalized merge provenance", () => {
  const parsed = parseProjectDocument(validFinalizedProjectInput());
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parseProjectDocument(serializeProjectDocument(parsed.value))).toEqual(
      parsed,
    );
  }
});

test("rejects merge evidence whose proposal is missing", () => {
  const input = validFinalizedProjectInput();
  delete input.proposals.proposal_one;

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "missing-merge-proposal",
        revisionId: "merge",
        proposalId: "proposal_one",
      },
    ],
  });
});

test("rejects merge evidence whose proposal pins differ", () => {
  const input = validFinalizedProjectInput();
  input.proposals.proposal_one.sourceRevisionId = "root";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "merge-proposal-pins-mismatch",
        revisionId: "merge",
        proposalId: "proposal_one",
        fields: ["rightRevisionId"],
      },
    ],
  });
});

test("rejects a finalized proposal linked to a non-merge revision", () => {
  const input = validFinalizedProjectInput();
  input.proposals.proposal_one.finalizedRevisionId = "left";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-finalized-revision",
        proposalId: "proposal_one",
        finalizedRevisionId: "left",
        reason: "not-merge-revision",
      },
      {
        kind: "merge-proposal-finalization-mismatch",
        revisionId: "merge",
        proposalId: "proposal_one",
        status: "merged",
        finalizedRevisionId: "left",
      },
    ],
  });
});

test("requires finalized proposal and merge revision linkage to be reciprocal", () => {
  const input = validFinalizedProjectInput();
  input.revisions.merge.evidence.proposalId = "missing_proposal";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-finalized-revision",
        proposalId: "proposal_one",
        finalizedRevisionId: "merge",
        reason: "proposal-link-mismatch",
      },
      {
        kind: "missing-merge-proposal",
        revisionId: "merge",
        proposalId: "missing_proposal",
      },
    ],
  });
});

test("serializes nested integer-like registry keys in lexicographic order", () => {
  const input = validProjectInput() as any;
  input.revisions.root.snapshot.objects = ownRecord([
    [
      "2",
      {
        id: "2",
        kind: "table",
        namespace: "public",
        name: "two",
        columnIds: [],
      },
    ],
    [
      "10",
      {
        id: "10",
        kind: "table",
        namespace: "public",
        name: "ten",
        columnIds: [],
      },
    ],
  ]);

  const parsed = parseProjectDocument(input);
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    const bytes = serializeProjectDocument(parsed.value);
    expect(
      bytes
        .split("\n")
        .filter((line) => /^\s+"(?:10|2)": \{$/.test(line)),
    ).toEqual(['          "10": {', '          "2": {']);
    expect(parseProjectDocument(bytes)).toEqual(parsed);
  }
});

test.each([
  {
    location: "project ID",
    path: ["id"],
    mutate(input: any) {
      input.id = " \t";
    },
  },
  {
    location: "revision ID",
    path: ["revisions", "root", "id"],
    mutate(input: any) {
      input.revisions.root.id = " \t";
    },
  },
  {
    location: "branch ID",
    path: ["branches", "main", "id"],
    mutate(input: any) {
      input.branches.main.id = " \t";
    },
  },
  {
    location: "proposal ID",
    path: ["proposals", "proposal_one", "id"],
    mutate(input: any) {
      input.proposals.proposal_one.id = " \t";
    },
  },
  {
    location: "Database Object ID",
    path: [
      "revisions",
      "root",
      "snapshot",
      "objects",
      "table_customers",
      "id",
    ],
    mutate(input: any) {
      input.revisions.root.snapshot.objects.table_customers = {
        id: " \t",
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      };
    },
  },
])("rejects a blank branded $location", ({ path, mutate }) => {
  const input = validProjectInput() as any;
  mutate(input);

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      { kind: "invalid-project-document", path, reason: "must not be blank" },
    ],
  });
});

test("rejects a non-string branded ID", () => {
  const input = validProjectInput() as any;
  input.id = 42;

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path: ["id"],
        reason: "Invalid input: expected string, received number",
      },
    ],
  });
});

test("rejects a blank project name", () => {
  const input = validProjectInput() as any;
  input.name = " \n";

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path: ["name"],
        reason: "must not be blank",
      },
    ],
  });
});

test.each([
  {
    field: "createdAt",
    path: ["createdAt"],
    mutate(input: any) {
      input.createdAt = "2026-02-30T00:00:00.000Z";
    },
  },
  {
    field: "updatedAt",
    path: ["updatedAt"],
    mutate(input: any) {
      input.updatedAt = "not-an-instant";
    },
  },
  {
    field: "revision createdAt",
    path: ["revisions", "root", "createdAt"],
    mutate(input: any) {
      input.revisions.root.createdAt = "2026-08-25";
    },
  },
])("rejects an invalid $field timestamp", ({ path, mutate }) => {
  const input = validProjectInput() as any;
  mutate(input);

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path,
        reason: "Invalid ISO datetime",
      },
    ],
  });
});

test("rejects an ordinary unknown field nested in a typed object", () => {
  const input = validProjectInput() as any;
  input.revisions.root.evidence.unversionedPayload = true;

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path: ["revisions", "root", "evidence"],
        reason: 'Unrecognized key: "unversionedPayload"',
      },
    ],
  });
});

test("orders Unicode validation paths by locale-independent code units", () => {
  const input = validProjectInput() as any;
  input.branches = ownRecord([
    ["ä", { id: " ", name: "Unicode", headRevisionId: "root" }],
    ["z", { id: " ", name: "ASCII", headRevisionId: "root" }],
  ]);

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path: ["branches", "z", "id"],
        reason: "must not be blank",
      },
      {
        kind: "invalid-project-document",
        path: ["branches", "ä", "id"],
        reason: "must not be blank",
      },
    ],
  });
});

test.each([
  {
    location: "draft finalizedRevisionId",
    path: ["proposals", "proposal_one", "finalizedRevisionId"],
    mutate(input: any) {
      input.proposals.proposal_one.finalizedRevisionId = undefined;
    },
  },
  {
    location: "optional operation property",
    path: [
      "revisions",
      "root",
      "evidence",
      "operation",
      "dataType",
    ],
    mutate(input: any) {
      input.revisions.root.evidence = {
        kind: "operation",
        operation: {
          kind: "change-column",
          objectId: "column_one",
          dataType: undefined,
        },
      };
    },
  },
  {
    location: "array element",
    path: ["revisions", "root", "parentIds", 0],
    mutate(input: any) {
      input.revisions.root.parentIds = [undefined];
    },
  },
  {
    location: "sparse array element",
    path: ["revisions", "root", "parentIds", 0],
    mutate(input: any) {
      input.revisions.root.parentIds = Array(1);
    },
  },
  {
    location: "required property",
    path: ["updatedAt"],
    mutate(input: any) {
      input.updatedAt = undefined;
    },
  },
])("rejects explicit undefined at a programmatic $location", ({ path, mutate }) => {
  const input = validProjectInput() as any;
  mutate(input);

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path,
        reason: "Explicit undefined is not valid JSON",
      },
    ],
  });
});

test("rejects a self-referential programmatic input without overflowing", () => {
  const input = validProjectInput() as any;
  input.self = input;

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path: ["self"],
        reason: "Cyclic value is not valid JSON",
      },
    ],
  });
});

test("rejects a mutual programmatic cycle at its deterministic path", () => {
  const input = validProjectInput() as any;
  const nested: any = {};
  input.nested = nested;
  nested.project = input;

  expect(parseProjectDocument(input)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-project-document",
        path: ["nested", "project"],
        reason: "Cyclic value is not valid JSON",
      },
    ],
  });
});

test("allows shared acyclic values across valid JSON paths", () => {
  const input = validProjectInput() as any;
  const sharedColumnIds: string[] = [];
  input.revisions.root.snapshot.objects = {
    table_a: {
      id: "table_a",
      kind: "table",
      namespace: "public",
      name: "table_a",
      columnIds: sharedColumnIds,
    },
    table_b: {
      id: "table_b",
      kind: "table",
      namespace: "public",
      name: "table_b",
      columnIds: sharedColumnIds,
    },
  };

  expect(parseProjectDocument(input).ok).toBe(true);
});

test(
  "handles deeply nested programmatic JSON without recursive overflow",
  () => {
    const input = validProjectInput() as any;
    input.deep = {};
    let cursor = input.deep;
    for (let depth = 0; depth < 20_000; depth += 1) {
      cursor.child = {};
      cursor = cursor.child;
    }

    expect(parseProjectDocument(input)).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-project-document",
          path: [],
          reason: 'Unrecognized key: "deep"',
        },
      ],
    });
  },
  10_000,
);
