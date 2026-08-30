import { expect, test } from "vitest";
import {
  commerceIds,
  commerceProjectIds,
  commerceValidatedSnapshot,
} from "../fixtures/commerce-project";
import { postgresSchema } from "../postgres-schema";
import {
  createSemanticEngine,
  objectId,
} from "../semantic-engine";
import { objectKindRegistry } from "../object-kinds/registry";
import { analyzeWorkingBuffer } from "./analyze-working-buffer";
import {
  blockerSentence,
  type WorkingBufferRecord,
} from "./working-buffer";

const engine = createSemanticEngine(objectKindRegistry);

function nextId() {
  let n = 0;
  return () => objectId(`working_${++n}`);
}

function buffer(
  sql: string,
  overrides: Partial<WorkingBufferRecord> = {},
): WorkingBufferRecord {
  return {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.mainBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T03:00:00.000Z",
    ...overrides,
  };
}

async function analyze(
  sql: string,
  overrides: Partial<WorkingBufferRecord> = {},
  branchHeadRevisionId = commerceProjectIds.baseRevision,
) {
  return analyzeWorkingBuffer({
    buffer: buffer(sql, overrides),
    branchHeadRevisionId,
    baseSnapshot: commerceValidatedSnapshot,
    importSql: postgresSchema.importSql,
    nextObjectId: nextId(),
    compareSnapshots: engine.compareSnapshots,
  });
}

test("invalid SQL blocks revision creation without a candidate snapshot", async () => {
  const analysis = await analyze("CREATE TABLE public.broken (;");
  expect(analysis.state).toBe("invalid-sql");
  expect(analysis.candidateSnapshot).toBeNull();
  expect(analysis.workingChanges).toBeNull();
  expect(analysis.revisionBlockers).toContainEqual({ kind: "sql-parse-failed" });
  expect(blockerSentence({ kind: "sql-parse-failed" })).toBe("SQL parsing failed.");
  expect(analysis.migrationSql).toBeNull();
  expect(analysis.migrationBlocker).toBe("SQL parsing failed.");
  expect(analysis.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "sql-syntax" }),
    ]),
  );
});

test("unsupported SQL blocks revision creation", async () => {
  const analysis = await analyze("CREATE VIEW public.v AS SELECT 1");
  expect(analysis.state).toBe("unsupported-sql");
  expect(analysis.candidateSnapshot).toBeNull();
  expect(analysis.revisionBlockers).toContainEqual({ kind: "unsupported-sql" });
  expect(blockerSentence({ kind: "unsupported-sql" })).toBe("Unsupported SQL.");
});

test("schema validation failure blocks revision creation", async () => {
  const analysis = await analyze(
    "CREATE TABLE child (parent_id integer, CONSTRAINT child_parent_fkey FOREIGN KEY (parent_id) REFERENCES missing (id));",
  );
  expect(analysis.state).toBe("invalid-schema");
  expect(analysis.candidateSnapshot).toBeNull();
  expect(analysis.revisionBlockers).toContainEqual({
    kind: "invalid-candidate-snapshot",
  });
  expect(blockerSentence({ kind: "invalid-candidate-snapshot" })).toBe(
    "The candidate snapshot is invalid.",
  );
});

test("identical SQL to the branch head is a clean buffer", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const analysis = await analyze(rendered.value);
  expect(analysis.state).toBe("clean");
  expect(analysis.changeCount).toBe(0);
  expect(analysis.revisionBlockers).toContainEqual({ kind: "no-working-changes" });
  expect(analysis.candidateSnapshot).not.toBeNull();
  const range = analysis.objectRanges.find(
    (entry) => entry.objectId === commerceIds.customers,
  );
  expect(range).toBeDefined();
  expect(range!.from).toBeLessThan(range!.to);
  expect(rendered.value.slice(range!.from, range!.to)).toContain("customers");
});

test("valid add-column SQL yields working changes and preserves original ids", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const sql = rendered.value.replace(
    `"name" TEXT NOT NULL`,
    `"name" TEXT NOT NULL,\n  "loyalty_points" BIGINT`,
  );
  const analysis = await analyze(sql);
  expect(analysis.state).toBe("valid-working-changes");
  expect(analysis.candidateSnapshot?.objects[commerceIds.customerEmail]?.id).toBe(
    commerceIds.customerEmail,
  );
  expect(analysis.workingChanges?.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "added",
        objectKind: "column",
        address: ["public", "customers", "loyalty_points"],
      }),
    ]),
  );
  expect(analysis.changeCount).toBeGreaterThan(0);
  expect(analysis.revisionBlockers).toEqual([]);
  expect(analysis.migrationBlocker).toBeNull();
  expect(analysis.migrationSql).toContain("loyalty_points");
});

test("valid add-index SQL renders complete migration SQL from the branch head", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const analysis = await analyze(
    `${rendered.value}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`,
  );
  expect(analysis.state).toBe("valid-working-changes");
  expect(analysis.migrationSql).toContain("CREATE INDEX");
  expect(analysis.migrationSql).toContain("orders_checkout_idx");
  expect(analysis.migrationBlocker).toBeNull();
});

test("eligible rename SQL without a decision is an unresolved identity question", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const analysis = await analyze(rendered.value.replaceAll('"customers"', '"clients"'));
  expect(analysis.state).toBe("unresolved-identity-question");
  expect(analysis.revisionBlockers).toContainEqual({
    kind: "unresolved-identity-question",
  });
  expect(blockerSentence({ kind: "unresolved-identity-question" })).toBe(
    "Unresolved identity question.",
  );
  expect(analysis.candidateSnapshot).not.toBeNull();
  expect(analysis.identityQuestions).toEqual([
    expect.objectContaining({
      establishedObjectId: commerceIds.customers,
      candidateAddress: ["public", "clients"],
      objectKind: "table",
    }),
  ]);
});

test("out-of-date buffers keep SQL diagnostics and always block revision", async () => {
  const analysis = await analyze(
    "CREATE TABLE public.broken (;",
    { baseRevisionId: commerceProjectIds.baseRevision },
    commerceProjectIds.leftRevision,
  );
  expect(analysis.outOfDate).toBe(true);
  expect(analysis.state).toBe("invalid-sql");
  expect(analysis.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "out-of-date",
        baseRevisionId: commerceProjectIds.baseRevision,
        branchHeadRevisionId: commerceProjectIds.leftRevision,
      }),
      expect.objectContaining({ kind: "sql-syntax" }),
    ]),
  );
  expect(analysis.revisionBlockers).toEqual(
    expect.arrayContaining([
      { kind: "out-of-date" },
      { kind: "sql-parse-failed" },
    ]),
  );

  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const stale = await analyze(
    rendered.value,
    { baseRevisionId: commerceProjectIds.baseRevision },
    commerceProjectIds.leftRevision,
  );
  expect(stale.outOfDate).toBe(true);
  expect(stale.state).toBe("out-of-date");
  expect(stale.revisionBlockers).toContainEqual({ kind: "out-of-date" });
});
