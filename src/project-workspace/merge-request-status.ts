import type { MergeProposalContent, RevisionId } from "../semantic-engine";
import type { StoredMergeProposalV1 } from "./project-document";

export type MergeRequestUiStatus =
  | "draft"
  | "checking"
  | "ready"
  | "conflicts"
  | "invalid-proposed-schema"
  | "out-of-date"
  | "merging"
  | "merged";

type MergeRequestStatusInput<
  Proposal extends StoredMergeProposalV1 = StoredMergeProposalV1,
> = {
  readonly proposal: Proposal;
  readonly sourceHeadRevisionId: RevisionId;
  readonly targetHeadRevisionId: RevisionId;
  readonly analysis: MergeProposalContent | null;
  readonly pending: boolean;
};

export function mergeRequestStatusLabel(status: MergeRequestUiStatus): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "checking":
    case "merging":
      return "Checking";
    case "ready":
      return "Ready";
    case "conflicts":
    case "invalid-proposed-schema":
      return "Conflicts";
    case "out-of-date":
      return "Out of date";
    case "merged":
      return "Merged";
  }
}

export function mergeRequestUiStatus(
  input: MergeRequestStatusInput<
    Extract<StoredMergeProposalV1, { readonly status: "draft" }>
  >,
): Exclude<MergeRequestUiStatus, "merged">;
export function mergeRequestUiStatus(
  input: MergeRequestStatusInput<
    Extract<StoredMergeProposalV1, { readonly status: "merged" }>
  >,
): "merged";
export function mergeRequestUiStatus(
  input: MergeRequestStatusInput,
): MergeRequestUiStatus;
export function mergeRequestUiStatus(
  input: MergeRequestStatusInput,
): MergeRequestUiStatus {
  if (input.proposal.status === "merged") return "merged";
  if (input.pending) return "checking";
  if (
    input.sourceHeadRevisionId !== input.proposal.sourceRevisionId ||
    input.targetHeadRevisionId !== input.proposal.targetRevisionId
  ) {
    return "out-of-date";
  }
  if (input.analysis === null) return "draft";
  if (input.analysis.conflicts.length > 0) return "conflicts";
  if (input.analysis.validation.some((entry) => !entry.ok)) {
    return "invalid-proposed-schema";
  }
  return "ready";
}
