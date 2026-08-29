import { expect, test } from "vitest";
import { InMemoryProjectRepository } from "../persistence/in-memory";
import { commerceProjectDocument, commerceProjectIds } from "../fixtures/commerce-project";
import { isWorkingBufferOutOfDate, type WorkingBufferRecord } from "./working-buffer";

test("a buffer is current only when baseRevisionId equals the branch head", () => {
  const buffer: WorkingBufferRecord = {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql: "CREATE TABLE public.broken (;",
    identityDecisions: [],
    editorSelection: { from: 0, to: 12, scrollTop: 0 },
    paneLayout: null,
    updatedAt: "2026-08-29T00:00:00.000Z",
  };
  expect(
    isWorkingBufferOutOfDate(
      buffer,
      commerceProjectDocument.branches[commerceProjectIds.leftBranch]!.headRevisionId,
    ),
  ).toBe(true);
  expect(isWorkingBufferOutOfDate(buffer, commerceProjectIds.baseRevision)).toBe(false);
});
