import { expect, test } from "vitest";
import { commerceProjectDocument, commerceProjectIds } from "../fixtures/commerce-project";
import {
  isWorkingBufferOutOfDate,
  parseWorkingBuffer,
  type WorkingBufferRecord,
} from "./working-buffer";

function validBuffer(): WorkingBufferRecord {
  return {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql: "CREATE TABLE public.broken (;",
    identityDecisions: [],
    editorSelection: { from: 0, to: 12, scrollTop: 0 },
    paneLayout: {
      profile: "desktop",
      explorerWidthPx: 240,
      inspectorWidthPx: 320,
      explorerCollapsed: false,
      inspectorCollapsed: false,
      mobileTab: "editor",
    },
    updatedAt: "2026-08-29T00:00:00.000Z",
  };
}

test("a buffer is current only when baseRevisionId equals the branch head", () => {
  const buffer = validBuffer();
  expect(
    isWorkingBufferOutOfDate(
      buffer,
      commerceProjectDocument.branches[commerceProjectIds.leftBranch]!.headRevisionId,
    ),
  ).toBe(true);
  expect(isWorkingBufferOutOfDate(buffer, commerceProjectIds.baseRevision)).toBe(false);
});

test.each([
  ["negative selection start", { from: -1, to: 12, scrollTop: 0 }],
  ["reversed selection", { from: 12, to: 3, scrollTop: 0 }],
  ["fractional selection end", { from: 0, to: 1.5, scrollTop: 0 }],
  ["infinite scroll position", { from: 0, to: 12, scrollTop: Infinity }],
  ["negative scroll position", { from: 0, to: 12, scrollTop: -1 }],
])("parseWorkingBuffer rejects %s instead of normalizing it", (_label, editorSelection) => {
  expect(parseWorkingBuffer({ ...validBuffer(), editorSelection })).toEqual({
    ok: false,
  });
});

test.each([
  ["explorer width below the minimum", 159, 320],
  ["explorer width above the maximum", 481, 320],
  ["fractional inspector width", 240, 320.5],
  ["infinite inspector width", 240, Infinity],
])(
  "parseWorkingBuffer rejects %s instead of normalizing it",
  (_label, explorerWidthPx, inspectorWidthPx) => {
    const paneLayout = {
      ...validBuffer().paneLayout,
      explorerWidthPx,
      inspectorWidthPx,
    };
    expect(parseWorkingBuffer({ ...validBuffer(), paneLayout })).toEqual({
      ok: false,
    });
  },
);

test("parseWorkingBuffer accepts inclusive selection and pane-width boundaries", () => {
  const buffer = {
    ...validBuffer(),
    editorSelection: { from: 7, to: 7, scrollTop: 12 },
    paneLayout: {
      ...validBuffer().paneLayout,
      explorerWidthPx: 160,
      inspectorWidthPx: 480,
    },
  };
  expect(parseWorkingBuffer(buffer)).toEqual({ ok: true, value: buffer });
});

test("parseWorkingBuffer round-trips a fractional browser scroll offset", () => {
  const buffer = {
    ...validBuffer(),
    editorSelection: { from: 7, to: 12, scrollTop: 12.5 },
  };
  expect(parseWorkingBuffer(buffer)).toEqual({ ok: true, value: buffer });
});
