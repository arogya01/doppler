import type { ObjectId } from "./ids";
import type { DatabaseObject } from "./model";

export interface IdentityPairRef {
  readonly establishedObjectId: ObjectId;
  readonly establishedAddress: readonly string[];
  readonly candidateAddress: readonly string[];
  readonly objectKind: DatabaseObject["kind"];
}

export type IdentityDecision =
  | ({ readonly kind: "keep-delete-and-add" } & IdentityPairRef)
  | ({ readonly kind: "pair-as-rename" } & IdentityPairRef);
