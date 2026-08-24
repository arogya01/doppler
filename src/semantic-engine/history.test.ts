import { expect, test } from "vitest";
import {
  branchId,
  findMergeBase,
  objectId,
  proposalId,
  revisionId,
  validateHistory,
  validateSchemaSnapshot,
  type RevisionId,
  type SchemaRevision,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from "./index";

function emptySnapshot(): ValidatedSchemaSnapshot {
  const snapshot: SchemaSnapshot = { formatVersion: 1, objects: {} };
  const result = validateSchemaSnapshot(snapshot);

  if (!result.ok) {
    throw new Error("Expected the empty snapshot fixture to be valid");
  }

  return result.value;
}

const snapshot = emptySnapshot();

function snapshotWithTable(idValue: string): ValidatedSchemaSnapshot {
  const id = objectId(idValue);
  const result = validateSchemaSnapshot({
    formatVersion: 1,
    objects: {
      [id]: {
        id,
        kind: "table",
        namespace: "public",
        name: idValue,
        columnIds: [],
      },
    },
  });

  if (!result.ok) {
    throw new Error("Expected the table snapshot fixture to be valid");
  }

  return result.value;
}

function revision(
  idValue: string,
  parentValues: readonly string[],
): SchemaRevision {
  const id = revisionId(idValue);
  const parentIds = parentValues.map(revisionId);

  if (parentIds.length === 0) {
    return {
      id,
      parentIds: [],
      snapshot,
      evidence: { kind: "import" },
      createdAt: "2026-08-25T00:00:00.000Z",
    };
  }

  if (parentIds.length === 2) {
    return {
      id,
      parentIds: [parentIds[0]!, parentIds[1]!],
      snapshot,
      evidence: {
        kind: "merge",
        proposalId: proposalId(`proposal_${idValue}`),
        baseRevisionId: parentIds[0]!,
        leftRevisionId: parentIds[0]!,
        rightRevisionId: parentIds[1]!,
      },
      createdAt: "2026-08-25T00:00:00.000Z",
    };
  }

  throw new Error("This fixture only creates import and merge revisions");
}

function revisions(
  ...values: readonly SchemaRevision[]
): Readonly<Record<RevisionId, SchemaRevision>> {
  return Object.fromEntries(values.map((value) => [value.id, value])) as Record<
    RevisionId,
    SchemaRevision
  >;
}

test("finds the unique nearest shared ancestor", () => {
  const root = revision("root", []);
  const left = revision("left", ["root", "left_seed"]);
  const leftSeed = revision("left_seed", []);
  const right = revision("right", ["root", "right_seed"]);
  const rightSeed = revision("right_seed", []);

  expect(
    findMergeBase(
      revisions(root, leftSeed, rightSeed, left, right),
      left.id,
      right.id,
    ),
  ).toEqual({ ok: true, value: root.id });
});

test("refuses criss-cross history with two nearest shared ancestors", () => {
  const root = revision("root", []);
  const ancestorA = revision("ancestor_a", ["root", "seed_a"]);
  const seedA = revision("seed_a", []);
  const ancestorB = revision("ancestor_b", ["root", "seed_b"]);
  const seedB = revision("seed_b", []);
  const left = revision("left", ["ancestor_b", "ancestor_a"]);
  const right = revision("right", ["ancestor_a", "ancestor_b"]);

  expect(
    findMergeBase(
      revisions(root, seedA, seedB, ancestorA, ancestorB, left, right),
      left.id,
      right.id,
    ),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "ambiguous-merge-base",
        leftRevisionId: left.id,
        rightRevisionId: right.id,
        candidateRevisionIds: [ancestorA.id, ancestorB.id],
      },
    ],
  });
});

test("refuses two maximal shared ancestors even when distance sums differ", () => {
  const ancestorA = revision("ancestor_a", []);
  const ancestorB = revision("ancestor_b", []);
  const seed = revision("seed", []);
  const bridgeFromB = revision("bridge_from_b", ["ancestor_b", "seed"]);
  const left = revision("left", ["ancestor_a", "bridge_from_b"]);
  const right = revision("right", ["ancestor_a", "ancestor_b"]);

  expect(
    findMergeBase(
      revisions(ancestorA, ancestorB, seed, bridgeFromB, left, right),
      left.id,
      right.id,
    ),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "ambiguous-merge-base",
        leftRevisionId: left.id,
        rightRevisionId: right.id,
        candidateRevisionIds: [ancestorA.id, ancestorB.id],
      },
    ],
  });
});

test("history validation reports a missing parent without throwing", () => {
  const child = {
    id: revisionId("child"),
    parentIds: [revisionId("missing")],
    snapshot,
    evidence: {
      kind: "operation",
      operation: {
        kind: "remove-object",
        objectId: revisionId("object") as never,
      },
    },
    createdAt: "2026-08-25T00:00:00.000Z",
  } as const satisfies SchemaRevision;

  expect(validateHistory(revisions(child), {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "missing-parent-revision",
        revisionId: child.id,
        parentRevisionId: revisionId("missing"),
      },
    ],
  });
});

test("history validation rejects a revision registry key mismatch", () => {
  const root = revision("root", []);
  const mismatchedKey = revisionId("wrong_key");
  const registry = { [mismatchedKey]: root } as Record<
    RevisionId,
    SchemaRevision
  >;

  expect(validateHistory(registry, {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "revision-key-mismatch",
        registryRevisionId: mismatchedKey,
        revisionId: root.id,
      },
    ],
  });
});

test("history validation rejects duplicate parent IDs", () => {
  const root = revision("root", []);
  const merge = {
    ...revision("merge", ["root", "seed"]),
    parentIds: [root.id, root.id],
  } as SchemaRevision;

  expect(validateHistory(revisions(root, merge), {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "duplicate-parent-revision",
        revisionId: merge.id,
        parentRevisionId: root.id,
      },
    ],
  });
});

test("history validation requires evidence to match the exact parent count", () => {
  const root = revision("root", []);
  const invalid = {
    id: revisionId("invalid"),
    parentIds: [root.id],
    snapshot,
    evidence: { kind: "import" },
    createdAt: "2026-08-25T00:00:00.000Z",
  } as unknown as SchemaRevision;

  expect(validateHistory(revisions(root, invalid), {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "evidence-parent-count-mismatch",
        revisionId: invalid.id,
        evidenceKind: "import",
        parentCount: 1,
      },
    ],
  });
});

test("history validation checks operation and merge evidence parent counts", () => {
  const root = revision("root", []);
  const operationInvalid = {
    id: revisionId("operation_invalid"),
    parentIds: [],
    snapshot,
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: objectId("unused") },
    },
    createdAt: "2026-08-25T00:00:00.000Z",
  } as unknown as SchemaRevision;
  const mergeInvalid = {
    id: revisionId("merge_invalid"),
    parentIds: [root.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_invalid"),
      baseRevisionId: root.id,
      leftRevisionId: root.id,
      rightRevisionId: root.id,
    },
    createdAt: "2026-08-25T00:00:00.000Z",
  } as unknown as SchemaRevision;

  expect(
    validateHistory(revisions(root, operationInvalid, mergeInvalid), {}),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "evidence-parent-count-mismatch",
        revisionId: mergeInvalid.id,
        evidenceKind: "merge",
        parentCount: 1,
      },
      {
        kind: "evidence-parent-count-mismatch",
        revisionId: operationInvalid.id,
        evidenceKind: "operation",
        parentCount: 0,
      },
    ],
  });
});

test("history validation rejects revision cycles deterministically", () => {
  const a = {
    id: revisionId("a"),
    parentIds: [revisionId("b")],
    snapshot,
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: objectId("old_a") },
    },
    createdAt: "2026-08-25T00:00:00.000Z",
  } as const satisfies SchemaRevision;
  const b = {
    id: revisionId("b"),
    parentIds: [revisionId("a")],
    snapshot: snapshotWithTable("table_b"),
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: objectId("old_b") },
    },
    createdAt: "2026-08-25T00:00:00.000Z",
  } as const satisfies SchemaRevision;

  expect(validateHistory(revisions(b, a), {})).toEqual({
    ok: false,
    problems: [
      { kind: "revision-cycle", revisionIds: [revisionId("a"), revisionId("b")] },
    ],
  });
});

test("history validation rejects a branch whose head is missing", () => {
  const id = branchId("main");
  const missingHead = revisionId("missing");

  expect(
    validateHistory({}, { [id]: { id, name: "Main", headRevisionId: missingHead } }),
  ).toEqual({
    ok: false,
    problems: [
      { kind: "missing-branch-head", branchId: id, revisionId: missingHead },
    ],
  });
});

test("history validation rejects duplicate branch names deterministically", () => {
  const root = revision("root", []);
  const alphaId = branchId("alpha");
  const betaId = branchId("beta");
  const alpha = { id: alphaId, name: "Main", headRevisionId: root.id };
  const beta = { id: betaId, name: "Main", headRevisionId: root.id };
  const expected = {
    ok: false,
    problems: [
      {
        kind: "duplicate-branch-name",
        name: "Main",
        branchIds: [alphaId, betaId],
      },
    ],
  };

  expect(validateHistory(revisions(root), { [betaId]: beta, [alphaId]: alpha })).toEqual(
    expected,
  );
  expect(validateHistory(revisions(root), { [alphaId]: alpha, [betaId]: beta })).toEqual(
    expected,
  );
});

test("history validation rejects a branch registry key mismatch", () => {
  const root = revision("root", []);
  const actualId = branchId("actual");
  const registryId = branchId("wrong_key");

  expect(
    validateHistory(revisions(root), {
      [registryId]: { id: actualId, name: "Main", headRevisionId: root.id },
    }),
  ).toEqual({
    ok: false,
    problems: [
      { kind: "branch-key-mismatch", registryBranchId: registryId, branchId: actualId },
    ],
  });
});

test("history validation rejects a blank branch name", () => {
  const root = revision("root", []);
  const id = branchId("main");

  expect(
    validateHistory(revisions(root), {
      [id]: { id, name: " \t", headRevisionId: root.id },
    }),
  ).toEqual({
    ok: false,
    problems: [{ kind: "blank-branch-name", branchId: id }],
  });
});

test("history validation rejects an empty operation revision", () => {
  const root = revision("root", []);
  const child = {
    id: revisionId("child"),
    parentIds: [root.id],
    snapshot,
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: objectId("unused") },
    },
    createdAt: "2026-08-25T00:00:01.000Z",
  } as const satisfies SchemaRevision;

  expect(validateHistory(revisions(root, child), {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "empty-operation-revision",
        revisionId: child.id,
        parentRevisionId: root.id,
      },
    ],
  });
});

test("reports when valid histories have no shared ancestor", () => {
  const left = revision("left", []);
  const right = revision("right", []);

  expect(findMergeBase(revisions(left, right), left.id, right.id)).toEqual({
    ok: false,
    problems: [
      {
        kind: "no-merge-base",
        leftRevisionId: left.id,
        rightRevisionId: right.id,
      },
    ],
  });
});

test("reports a missing merge input through an own-property-safe lookup", () => {
  const root = revision("root", []);
  const inherited = revision("toString", []);
  const registry = Object.create({ [inherited.id]: inherited }) as Record<
    RevisionId,
    SchemaRevision
  >;
  registry[root.id] = root;

  expect(findMergeBase(registry, root.id, inherited.id)).toEqual({
    ok: false,
    problems: [{ kind: "missing-revision", revisionId: inherited.id }],
  });
});

test("merge-base discovery refuses invalid history before traversal", () => {
  const root = revision("root", []);
  const invalid = {
    id: revisionId("invalid"),
    parentIds: [revisionId("missing")],
    snapshot: snapshotWithTable("changed"),
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: objectId("old") },
    },
    createdAt: "2026-08-25T00:00:01.000Z",
  } as const satisfies SchemaRevision;

  expect(findMergeBase(revisions(root, invalid), root.id, invalid.id)).toEqual({
    ok: false,
    problems: [
      {
        kind: "missing-parent-revision",
        revisionId: invalid.id,
        parentRevisionId: revisionId("missing"),
      },
    ],
  });
});
