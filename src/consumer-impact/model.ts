import type { ObjectId, ProjectId } from "../semantic-engine";

declare const consumerIdBrand: unique symbol;

export type ConsumerId = string & {
  readonly [consumerIdBrand]: "ConsumerId";
};

export function consumerId(value: string): ConsumerId {
  if (value.trim().length === 0) {
    throw new Error("Consumer ID must not be empty or whitespace-only");
  }
  return value as ConsumerId;
}

export type ConsumerSource =
  | { readonly kind: "service-manifest"; readonly label: string }
  | { readonly kind: "owner-declaration"; readonly label: string };

export interface DeclaredConsumer {
  readonly id: ConsumerId;
  readonly projectId: ProjectId;
  readonly displayName: string;
  readonly targetObjectIds: readonly ObjectId[];
  readonly source: ConsumerSource;
  readonly lastVerifiedAt: string;
}

export type ConsumerEvidence =
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "declared";
      readonly coverage: "incomplete";
      readonly consumers: readonly DeclaredConsumer[];
    };
