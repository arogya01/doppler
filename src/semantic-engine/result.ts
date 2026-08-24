import type { ObjectId } from "./ids";

export interface MissingObjectProblem {
  readonly kind: "missing-object";
  readonly objectId: ObjectId;
}

export interface InvalidAddressProblem {
  readonly kind: "invalid-address";
  readonly objectId: ObjectId;
  readonly reason: string;
}

export interface InvalidReferenceProblem {
  readonly kind: "invalid-reference";
  readonly objectId: ObjectId;
  readonly referencedId: ObjectId;
}

export type SemanticProblem =
  | MissingObjectProblem
  | InvalidAddressProblem
  | InvalidReferenceProblem;

export type SemanticResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: SemanticProblem[] };
