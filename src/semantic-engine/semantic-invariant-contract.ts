import type { ObjectId } from "./ids";
import type { InvalidSchemaInvariantProblem } from "./result";

export type SemanticInvariantClaim =
  | {
      readonly kind: "primary-key-owner";
      readonly ownerId: ObjectId;
    }
  | {
      readonly kind: "unique-column-tuple";
      readonly tableId: ObjectId;
      readonly columnIds: readonly ObjectId[];
    }
  | {
      readonly kind: "foreign-key-target";
      readonly tableId: ObjectId;
      readonly columnIds: readonly ObjectId[];
    }
  | {
      readonly kind: "foreign-key-endpoints";
      readonly localColumnIds: readonly ObjectId[];
      readonly referencedColumnIds: readonly ObjectId[];
    }
  | {
      readonly kind: "violation";
      readonly problem: InvalidSchemaInvariantProblem;
    };
