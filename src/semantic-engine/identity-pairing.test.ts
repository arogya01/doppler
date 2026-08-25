import { expect, test } from "vitest";
import { objectKindRegistry } from "../object-kinds/registry";
import { commerceIds, commerceValidatedSnapshot } from "../fixtures/commerce-project";
import { objectId } from "./ids";
import { pairObjectIdentity } from "./identity-pairing";

test("remaps identity plus handler-owned ownership and references", () => {
  const candidate = objectId("candidate_customer_id");
  const snapshot = {
    ...commerceValidatedSnapshot,
    objects: {
      ...commerceValidatedSnapshot.objects,
      [candidate]: {
        ...commerceValidatedSnapshot.objects[commerceIds.customerId]!,
        id: candidate,
      },
    },
  };
  delete (snapshot.objects as Record<string, unknown>)[commerceIds.customerId];

  const paired = pairObjectIdentity(objectKindRegistry, {
    snapshot,
    candidateObjectId: candidate,
    establishedObjectId: commerceIds.customerId,
  });

  expect(paired.ok).toBe(true);
  if (!paired.ok) return;
  expect(paired.value.objects[commerceIds.customerId]?.id).toBe(
    commerceIds.customerId,
  );
  expect(paired.value.objects[commerceIds.customers]).toMatchObject({
    columnIds: expect.arrayContaining([commerceIds.customerId]),
  });
  expect(paired.value.objects[commerceIds.ordersCustomerFk]).toMatchObject({
    referencedColumnIds: [commerceIds.customerId],
  });
});
