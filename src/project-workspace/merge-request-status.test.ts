import { expect, test } from "vitest";
import {
  commerceProjectIds,
} from "../fixtures/commerce-project";
import { proposalId } from "../semantic-engine";
import type { StoredMergeProposalV1 } from "./project-document";
import { mergeRequestUiStatus } from "./merge-request-status";

const draft: StoredMergeProposalV1 = {
  id: proposalId("proposal_status"),
  title: "reporting -> checkout",
  baseRevisionId: commerceProjectIds.baseRevision,
  sourceBranchId: commerceProjectIds.rightBranch,
  targetBranchId: commerceProjectIds.leftBranch,
  sourceRevisionId: commerceProjectIds.rightRevision,
  targetRevisionId: commerceProjectIds.leftRevision,
  resolutions: [],
  status: "draft",
};

const analysisReady = {
  conflicts: [],
  validation: [{ ok: true as const, code: "proposed-snapshot-valid" }],
} as const;

test("merged proposals stay merged regardless of later head movement", () => {
  expect(
    mergeRequestUiStatus({
      proposal: {
        ...draft,
        status: "merged",
        finalizedRevisionId: commerceProjectIds.baseRevision,
      },
      sourceHeadRevisionId: commerceProjectIds.baseRevision,
      targetHeadRevisionId: commerceProjectIds.baseRevision,
      analysis: null,
      pending: true,
    }),
  ).toBe("merged");
});

test("pending analysis is checking until a result arrives", () => {
  expect(
    mergeRequestUiStatus({
      proposal: draft,
      sourceHeadRevisionId: draft.sourceRevisionId,
      targetHeadRevisionId: draft.targetRevisionId,
      analysis: null,
      pending: true,
    }),
  ).toBe("checking");
});

test("moved source or target heads make the proposal out of date", () => {
  expect(
    mergeRequestUiStatus({
      proposal: draft,
      sourceHeadRevisionId: commerceProjectIds.baseRevision,
      targetHeadRevisionId: draft.targetRevisionId,
      analysis: analysisReady as never,
      pending: false,
    }),
  ).toBe("out-of-date");
  expect(
    mergeRequestUiStatus({
      proposal: draft,
      sourceHeadRevisionId: draft.sourceRevisionId,
      targetHeadRevisionId: commerceProjectIds.baseRevision,
      analysis: analysisReady as never,
      pending: false,
    }),
  ).toBe("out-of-date");
});

test("unresolved conflicts and invalid proposed schemas have dedicated statuses", () => {
  expect(
    mergeRequestUiStatus({
      proposal: draft,
      sourceHeadRevisionId: draft.sourceRevisionId,
      targetHeadRevisionId: draft.targetRevisionId,
      analysis: { conflicts: [{ id: "conflict" }], validation: [] } as never,
      pending: false,
    }),
  ).toBe("conflicts");
  expect(
    mergeRequestUiStatus({
      proposal: draft,
      sourceHeadRevisionId: draft.sourceRevisionId,
      targetHeadRevisionId: draft.targetRevisionId,
      analysis: {
        conflicts: [],
        validation: [{ ok: false, code: "proposed-snapshot-invalid" }],
      } as never,
      pending: false,
    }),
  ).toBe("invalid-proposed-schema");
});

test("a complete valid analysis is ready, and missing analysis is draft", () => {
  expect(
    mergeRequestUiStatus({
      proposal: draft,
      sourceHeadRevisionId: draft.sourceRevisionId,
      targetHeadRevisionId: draft.targetRevisionId,
      analysis: analysisReady as never,
      pending: false,
    }),
  ).toBe("ready");
  expect(
    mergeRequestUiStatus({
      proposal: draft,
      sourceHeadRevisionId: draft.sourceRevisionId,
      targetHeadRevisionId: draft.targetRevisionId,
      analysis: null,
      pending: false,
    }),
  ).toBe("draft");
});
