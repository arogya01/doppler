import { expect, test } from "vitest";
import {
  commerceProjectDocument,
  commerceProjectIds,
} from "../fixtures/commerce-project";
import { branchRelation } from "./branch-relation";

test("checkout is one revision ahead of main", () => {
  expect(
    branchRelation(
      commerceProjectDocument.branches[commerceProjectIds.leftBranch]!
        .headRevisionId,
      commerceProjectDocument.branches[commerceProjectIds.mainBranch]!
        .headRevisionId,
      commerceProjectDocument.revisions,
    ),
  ).toEqual({ ahead: 1, behind: 0 });
});

test("main is one revision behind checkout", () => {
  expect(
    branchRelation(
      commerceProjectDocument.branches[commerceProjectIds.mainBranch]!
        .headRevisionId,
      commerceProjectDocument.branches[commerceProjectIds.leftBranch]!
        .headRevisionId,
      commerceProjectDocument.revisions,
    ),
  ).toEqual({ ahead: 0, behind: 1 });
});
