declare const objectIdBrand: unique symbol;
declare const revisionIdBrand: unique symbol;
declare const branchIdBrand: unique symbol;
declare const projectIdBrand: unique symbol;
declare const proposalIdBrand: unique symbol;
declare const conflictIdBrand: unique symbol;

export type ObjectId = string & { readonly [objectIdBrand]: "ObjectId" };
export type RevisionId = string & { readonly [revisionIdBrand]: "RevisionId" };
export type BranchId = string & { readonly [branchIdBrand]: "BranchId" };
export type ProjectId = string & { readonly [projectIdBrand]: "ProjectId" };
export type ProposalId = string & { readonly [proposalIdBrand]: "ProposalId" };
export type ConflictId = string & { readonly [conflictIdBrand]: "ConflictId" };

function id<T extends string>(value: string): T {
  if (value.trim().length === 0) {
    throw new Error("ID must not be empty or whitespace-only");
  }

  return value as T;
}

export function objectId(value: string): ObjectId {
  return id<ObjectId>(value);
}

export function revisionId(value: string): RevisionId {
  return id<RevisionId>(value);
}

export function branchId(value: string): BranchId {
  return id<BranchId>(value);
}

export function projectId(value: string): ProjectId {
  return id<ProjectId>(value);
}

export function proposalId(value: string): ProposalId {
  return id<ProposalId>(value);
}

export function conflictId(value: string): ConflictId {
  return id<ConflictId>(value);
}
