import {
  analyzeHistory,
  type RevisionId,
  type SchemaRevision,
} from "../semantic-engine";

export interface BranchRelation {
  readonly ahead: number;
  readonly behind: number;
}

function ancestorIds(
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
  startId: RevisionId,
): ReadonlySet<RevisionId> {
  const ancestors = new Set<RevisionId>();
  const pending = [startId];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (ancestors.has(id)) continue;
    ancestors.add(id);
    const revision = Object.prototype.hasOwnProperty.call(revisions, id)
      ? revisions[id]
      : undefined;
    if (revision) pending.push(...revision.parentIds);
  }
  return ancestors;
}

function countExclusive(
  included: ReadonlySet<RevisionId>,
  excluded: ReadonlySet<RevisionId>,
): number {
  let count = 0;
  for (const id of included) {
    if (!excluded.has(id)) count += 1;
  }
  return count;
}

export function branchRelation(
  sourceHeadRevisionId: RevisionId,
  targetHeadRevisionId: RevisionId,
  revisions: Readonly<Record<RevisionId, SchemaRevision>>,
): BranchRelation {
  const history = analyzeHistory(revisions, {});
  if (!history.ok) {
    return { ahead: 0, behind: 0 };
  }
  const sourceAncestors = ancestorIds(revisions, sourceHeadRevisionId);
  const targetAncestors = ancestorIds(revisions, targetHeadRevisionId);
  return {
    ahead: countExclusive(sourceAncestors, targetAncestors),
    behind: countExclusive(targetAncestors, sourceAncestors),
  };
}
