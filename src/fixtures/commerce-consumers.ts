import {
  consumerId,
  type ConsumerEvidence,
} from "../consumer-impact/model";
import { commerceIds, commerceProjectIds } from "./commerce-project";

export const commerceConsumerInventory = {
  kind: "declared",
  coverage: "incomplete",
  consumers: [
    {
      id: consumerId("consumer_checkout_api"),
      projectId: commerceProjectIds.project,
      displayName: "Checkout API",
      targetObjectIds: [commerceIds.orderStatus],
      source: {
        kind: "service-manifest",
        label: "checkout-api/schema-manifest.yml",
      },
      lastVerifiedAt: "2026-08-26T00:00:00.000Z",
    },
    {
      id: consumerId("consumer_reporting_worker"),
      projectId: commerceProjectIds.project,
      displayName: "Reporting worker",
      targetObjectIds: [commerceIds.orderStatus],
      source: {
        kind: "owner-declaration",
        label: "Reporting platform",
      },
      lastVerifiedAt: "2026-08-10T00:00:00.000Z",
    },
  ],
} satisfies ConsumerEvidence;
