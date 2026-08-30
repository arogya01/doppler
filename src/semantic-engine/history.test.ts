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
      message: "Import PostgreSQL schema",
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
      message: "Merge schema",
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

function operationRevision(
  idValue: string,
  parentId: RevisionId,
  nextSnapshot: ValidatedSchemaSnapshot,
): SchemaRevision {
  return {
    id: revisionId(idValue),
    parentIds: [parentId],
    snapshot: nextSnapshot,
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: objectId(`object_${idValue}`) },
    },
    message: "Apply schema operation",
    createdAt: "2026-08-25T00:00:01.000Z",
  };
}

function mergeRevision(
  idValue: string,
  leftRevisionId: RevisionId,
  rightRevisionId: RevisionId,
  baseRevisionId: RevisionId,
): SchemaRevision {
  return {
    id: revisionId(idValue),
    parentIds: [leftRevisionId, rightRevisionId],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId(`proposal_${idValue}`),
      baseRevisionId,
      leftRevisionId,
      rightRevisionId,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  };
}

function linearHistory(length: number): {
  readonly revisions: Readonly<Record<RevisionId, SchemaRevision>>;
  readonly ids: readonly RevisionId[];
} {
  const registry = Object.create(null) as Record<RevisionId, SchemaRevision>;
  const ids: RevisionId[] = [];
  const changedSnapshot = snapshotWithTable("chain_table");

  for (let index = 0; index < length; index += 1) {
    const id = revisionId(`revision_${index.toString().padStart(5, "0")}`);
    ids.push(id);
    registry[id] =
      index === 0
        ? {
            id,
            parentIds: [],
            snapshot,
            evidence: { kind: "import" },
            message: "Import PostgreSQL schema",
            createdAt: "2026-08-25T00:00:00.000Z",
          }
        : operationRevision(
            id,
            ids[index - 1]!,
            index % 2 === 0 ? snapshot : changedSnapshot,
          );
  }

  return { revisions: registry, ids };
}

test("sql evidence is a one-parent revision with a message", () => {
  const child: SchemaRevision = {
    id: revisionId("revision_sql"),
    parentIds: [revisionId("revision_root")],
    snapshot: snapshotWithTable("orders"),
    evidence: {
      kind: "sql",
      sql: 'CREATE TABLE "public"."orders" ();',
      identityDecisions: [],
    },
    message: "Add orders",
    createdAt: "2026-08-29T00:00:00.000Z",
  };
  const root: SchemaRevision = {
    id: revisionId("revision_root"),
    parentIds: [],
    snapshot,
    evidence: { kind: "import" },
    message: "Import PostgreSQL schema",
    createdAt: "2026-08-29T00:00:00.000Z",
  };
  const result = validateHistory(
    { [root.id]: root, [child.id]: child },
    { [branchId("main")]: { id: branchId("main"), name: "main", headRevisionId: child.id } },
  );
  expect(result.ok).toBe(true);
});

test("history validation rejects a blank revision message", () => {
  const root: SchemaRevision = {
    id: revisionId("revision_root"),
    parentIds: [],
    snapshot,
    evidence: { kind: "import" },
    message: "   ",
    createdAt: "2026-08-29T00:00:00.000Z",
  };
  expect(validateHistory({ [root.id]: root }, {})).toEqual({
    ok: false,
    problems: [
      { kind: "blank-revision-message", revisionId: root.id },
    ],
  });
});

test("finds the unique nearest shared ancestor", () => {
  const root = revision("root", []);
  const left = operationRevision("left", root.id, snapshotWithTable("left_table"));
  const right = operationRevision("right", root.id, snapshotWithTable("right_table"));

  expect(
    findMergeBase(revisions(root, left, right), left.id, right.id),
  ).toEqual({ ok: true, value: root.id });
});

test("refuses criss-cross history with two nearest shared ancestors", () => {
  const root = revision("root", []);
  const ancestorA = operationRevision(
    "ancestor_a",
    root.id,
    snapshotWithTable("table_a"),
  );
  const ancestorB = operationRevision(
    "ancestor_b",
    root.id,
    snapshotWithTable("table_b"),
  );
  const left = mergeRevision("left", ancestorA.id, ancestorB.id, root.id);
  const right = mergeRevision("right", ancestorB.id, ancestorA.id, root.id);

  expect(
    findMergeBase(
      revisions(root, ancestorA, ancestorB, left, right),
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
  const root = revision("root", []);
  const ancestorA = operationRevision(
    "ancestor_a",
    root.id,
    snapshotWithTable("table_a"),
  );
  const ancestorB = operationRevision(
    "ancestor_b",
    root.id,
    snapshotWithTable("table_b"),
  );
  const bridgeFromB = operationRevision("bridge_from_b", ancestorB.id, snapshot);
  const left = mergeRevision("left", ancestorA.id, bridgeFromB.id, root.id);
  const right = mergeRevision("right", ancestorA.id, ancestorB.id, root.id);

  expect(
    findMergeBase(
      revisions(root, ancestorA, ancestorB, bridgeFromB, left, right),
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
    message: "Apply schema operation",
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
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_merge"),
      baseRevisionId: root.id,
      leftRevisionId: root.id,
      rightRevisionId: root.id,
    },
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
    message: "Import PostgreSQL schema",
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
    message: "Apply schema operation",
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
    message: "Merge schema",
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

test("merge evidence parent order must be exactly left then right", () => {
  const root = revision("root", []);
  const left = operationRevision("left", root.id, snapshotWithTable("left_table"));
  const right = operationRevision("right", root.id, snapshotWithTable("right_table"));
  const merge = {
    id: revisionId("merge"),
    parentIds: [right.id, left.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_merge"),
      baseRevisionId: root.id,
      leftRevisionId: left.id,
      rightRevisionId: right.id,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  } as const satisfies SchemaRevision;

  expect(validateHistory(revisions(root, left, right, merge), {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "merge-parent-order-mismatch",
        revisionId: merge.id,
        parentRevisionIds: [right.id, left.id],
        leftRevisionId: left.id,
        rightRevisionId: right.id,
      },
    ],
  });
});

test("merge evidence rejects an unrelated pinned base", () => {
  const root = revision("root", []);
  const unrelated = revision("unrelated", []);
  const left = operationRevision("left", root.id, snapshotWithTable("left_table"));
  const right = operationRevision("right", root.id, snapshotWithTable("right_table"));
  const merge = {
    id: revisionId("merge"),
    parentIds: [left.id, right.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_merge"),
      baseRevisionId: unrelated.id,
      leftRevisionId: left.id,
      rightRevisionId: right.id,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  } as const satisfies SchemaRevision;

  expect(
    validateHistory(revisions(root, unrelated, left, right, merge), {}),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "merge-base-mismatch",
        revisionId: merge.id,
        baseRevisionId: unrelated.id,
        actualBaseRevisionId: root.id,
      },
    ],
  });
});

test("merge-base queries reject invalid merge provenance in referenced history", () => {
  const root = revision("root", []);
  const unrelated = revision("unrelated", []);
  const left = operationRevision("left", root.id, snapshotWithTable("left_table"));
  const right = operationRevision("right", root.id, snapshotWithTable("right_table"));
  const merge = {
    id: revisionId("merge"),
    parentIds: [left.id, right.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_merge"),
      baseRevisionId: unrelated.id,
      leftRevisionId: left.id,
      rightRevisionId: right.id,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  } as const satisfies SchemaRevision;

  expect(
    findMergeBase(
      revisions(root, unrelated, left, right, merge),
      merge.id,
      left.id,
    ),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "merge-base-mismatch",
        revisionId: merge.id,
        baseRevisionId: unrelated.id,
        actualBaseRevisionId: root.id,
      },
    ],
  });
});

test("merge evidence requires every pinned revision to exist", () => {
  const root = revision("root", []);
  const left = operationRevision("left", root.id, snapshotWithTable("left_table"));
  const missing = revisionId("missing");
  const merge = {
    id: revisionId("merge"),
    parentIds: [left.id, missing],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_merge"),
      baseRevisionId: root.id,
      leftRevisionId: left.id,
      rightRevisionId: missing,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  } as const satisfies SchemaRevision;

  expect(validateHistory(revisions(root, left, merge), {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "missing-parent-revision",
        revisionId: merge.id,
        parentRevisionId: missing,
      },
      {
        kind: "missing-merge-evidence-revision",
        revisionId: merge.id,
        field: "rightRevisionId",
        referencedRevisionId: missing,
      },
    ],
  });
});

test("merge evidence preserves a structured no-base failure", () => {
  const left = revision("left", []);
  const right = revision("right", []);
  const merge = {
    id: revisionId("merge"),
    parentIds: [left.id, right.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_merge"),
      baseRevisionId: left.id,
      leftRevisionId: left.id,
      rightRevisionId: right.id,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  } as const satisfies SchemaRevision;

  expect(validateHistory(revisions(left, right, merge), {})).toEqual({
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

test("merge evidence preserves a structured ambiguous-base failure", () => {
  const root = revision("root", []);
  const ancestorA = operationRevision(
    "ancestor_a",
    root.id,
    snapshotWithTable("table_a"),
  );
  const ancestorB = operationRevision(
    "ancestor_b",
    root.id,
    snapshotWithTable("table_b"),
  );
  const left = {
    id: revisionId("left_merge"),
    parentIds: [ancestorA.id, ancestorB.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_left"),
      baseRevisionId: root.id,
      leftRevisionId: ancestorA.id,
      rightRevisionId: ancestorB.id,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  } as const satisfies SchemaRevision;
  const right = {
    id: revisionId("right_merge"),
    parentIds: [ancestorB.id, ancestorA.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_right"),
      baseRevisionId: root.id,
      leftRevisionId: ancestorB.id,
      rightRevisionId: ancestorA.id,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:02.000Z",
  } as const satisfies SchemaRevision;
  const final = {
    id: revisionId("final_merge"),
    parentIds: [left.id, right.id],
    snapshot,
    evidence: {
      kind: "merge",
      proposalId: proposalId("proposal_final"),
      baseRevisionId: root.id,
      leftRevisionId: left.id,
      rightRevisionId: right.id,
    },
    message: "Merge schema",
    createdAt: "2026-08-25T00:00:03.000Z",
  } as const satisfies SchemaRevision;

  expect(
    validateHistory(
      revisions(root, ancestorA, ancestorB, left, right, final),
      {},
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

test("history validation rejects revision cycles deterministically", () => {
  const a = {
    id: revisionId("a"),
    parentIds: [revisionId("b")],
    snapshot,
    evidence: {
      kind: "operation",
      operation: { kind: "remove-object", objectId: objectId("old_a") },
    },
    message: "Apply schema operation",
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
    message: "Apply schema operation",
    createdAt: "2026-08-25T00:00:00.000Z",
  } as const satisfies SchemaRevision;

  expect(validateHistory(revisions(b, a), {})).toEqual({
    ok: false,
    problems: [
      { kind: "revision-cycle", revisionIds: [revisionId("a"), revisionId("b")] },
    ],
  });
});

test("cycle diagnostics exclude acyclic revisions blocked by a cycle", () => {
  const a = operationRevision("a", revisionId("b"), snapshot);
  const b = operationRevision("b", revisionId("a"), snapshotWithTable("table_b"));
  const c = operationRevision("c", a.id, snapshotWithTable("table_c"));

  expect(validateHistory(revisions(c, b, a), {})).toEqual({
    ok: false,
    problems: [
      { kind: "revision-cycle", revisionIds: [revisionId("a"), revisionId("b")] },
    ],
  });
});

test("cycle diagnostics report multiple components and self-loops separately", () => {
  const a = operationRevision("a", revisionId("b"), snapshot);
  const b = operationRevision("b", revisionId("a"), snapshotWithTable("table_b"));
  const x = operationRevision("x", revisionId("y"), snapshot);
  const y = operationRevision("y", revisionId("x"), snapshotWithTable("table_y"));
  const self = operationRevision("self", revisionId("self"), snapshot);

  expect(validateHistory(revisions(y, self, b, x, a), {})).toEqual({
    ok: false,
    problems: [
      {
        kind: "empty-operation-revision",
        revisionId: self.id,
        parentRevisionId: self.id,
      },
      { kind: "revision-cycle", revisionIds: [revisionId("a"), revisionId("b")] },
      { kind: "revision-cycle", revisionIds: [revisionId("self")] },
      { kind: "revision-cycle", revisionIds: [revisionId("x"), revisionId("y")] },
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

test("history problems order Unicode identifiers by code units", () => {
  const root = revision("root", []);
  const asciiId = branchId("z");
  const unicodeId = branchId("ä");

  expect(
    validateHistory(revisions(root), {
      [unicodeId]: { id: unicodeId, name: "Main", headRevisionId: root.id },
      [asciiId]: { id: asciiId, name: "Main", headRevisionId: root.id },
    }),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "duplicate-branch-name",
        name: "Main",
        branchIds: [asciiId, unicodeId],
      },
    ],
  });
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
    message: "Apply schema operation",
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
    message: "Apply schema operation",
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

test(
  "validates and queries a 20,000-revision chain without recursive overflow",
  () => {
    const history = linearHistory(20_000);
    expect(validateHistory(history.revisions, {}).ok).toBe(true);
    expect(
      findMergeBase(
        history.revisions,
        history.ids[19_999]!,
        history.ids[10_000]!,
      ),
    ).toEqual({ ok: true, value: history.ids[10_000] });
  },
  15_000,
);

test(
  "extracts an exact 20,000-revision cycle without recursive overflow",
  () => {
    const history = linearHistory(20_000);
    const registry = history.revisions as Record<RevisionId, SchemaRevision>;
    const firstId = history.ids[0]!;
    const lastId = history.ids[19_999]!;
    registry[firstId] = operationRevision(firstId, lastId, snapshot);

    expect(validateHistory(registry, {})).toEqual({
      ok: false,
      problems: [
        {
          kind: "revision-cycle",
          revisionIds: history.ids,
        },
      ],
    });
  },
  15_000,
);

test(
  "finds the nearest ancestor when thousands of ancestors are common",
  () => {
    const history = linearHistory(5_000);
    expect(
      findMergeBase(
        history.revisions,
        history.ids[4_999]!,
        history.ids[4_000]!,
      ),
    ).toEqual({ ok: true, value: history.ids[4_000] });
  },
  10_000,
);

test(
  "validates thousands of shallow sibling merges with one reusable analysis",
  () => {
    const registry = Object.create(null) as Record<RevisionId, SchemaRevision>;
    const root = revision("merge_rich_root", []);
    registry[root.id] = root;

    for (let index = 0; index < 3_000; index += 1) {
      const suffix = index.toString().padStart(4, "0");
      const left = operationRevision(
        `merge_rich_left_${suffix}`,
        root.id,
        snapshotWithTable(`left_table_${suffix}`),
      );
      const right = operationRevision(
        `merge_rich_right_${suffix}`,
        root.id,
        snapshotWithTable(`right_table_${suffix}`),
      );
      const merge = mergeRevision(
        `merge_rich_merge_${suffix}`,
        left.id,
        right.id,
        root.id,
      );
      registry[left.id] = left;
      registry[right.id] = right;
      registry[merge.id] = merge;
    }

    expect(validateHistory(registry, {}).ok).toBe(true);
  },
  15_000,
);
