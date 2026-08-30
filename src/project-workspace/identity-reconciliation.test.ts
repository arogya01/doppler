import { expect, test } from "vitest";
import { objectId } from "../semantic-engine";
import { postgresSchema } from "../postgres-schema";
import { commerceIds, commerceValidatedSnapshot } from "../fixtures/commerce-project";
import { reconcileCandidateSnapshot } from "./identity-reconciliation";

function nextId() {
  let n = 0;
  return () => objectId(`fresh_${++n}`);
}

test("address-stable objects keep established identities", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const imported = await postgresSchema.importSql({ sql: rendered.value, nextId: nextId() });
  expect(imported.ok).toBe(true);
  if (!imported.ok) return;
  const reconciled = reconcileCandidateSnapshot({
    base: commerceValidatedSnapshot,
    candidate: imported.value.snapshot,
    decisions: [],
  });
  expect(reconciled.ok).toBe(true);
  if (!reconciled.ok) return;
  expect(reconciled.value.questions).toEqual([]);
  expect(reconciled.value.snapshot.objects[commerceIds.customers]?.name).toBe("customers");
  expect(reconciled.value.snapshot.objects[commerceIds.customerEmail]?.id).toBe(
    commerceIds.customerEmail,
  );
});

test("eligible free-form rename stays a question until the user pairs or keeps delete-and-add", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  if (!rendered.ok) return;
  const renamedSql = rendered.value.replaceAll('"customers"', '"clients"');
  const imported = await postgresSchema.importSql({ sql: renamedSql, nextId: nextId() });
  if (!imported.ok) return;
  const open = reconcileCandidateSnapshot({
    base: commerceValidatedSnapshot,
    candidate: imported.value.snapshot,
    decisions: [],
  });
  expect(open.ok).toBe(true);
  if (!open.ok) return;
  expect(open.value.snapshot.objects[commerceIds.customers]).toBeUndefined();
  expect(open.value.questions).toEqual([
    expect.objectContaining({
      establishedObjectId: commerceIds.customers,
      candidateAddress: ["public", "clients"],
      objectKind: "table",
    }),
  ]);

  const paired = reconcileCandidateSnapshot({
    base: commerceValidatedSnapshot,
    candidate: imported.value.snapshot,
    decisions: [
      {
        kind: "pair-as-rename",
        establishedObjectId: commerceIds.customers,
        establishedAddress: ["public", "customers"],
        candidateAddress: ["public", "clients"],
        objectKind: "table",
      },
    ],
  });
  expect(paired.ok).toBe(true);
  if (!paired.ok) return;
  expect(paired.value.questions).toEqual([]);
  expect(paired.value.snapshot.objects[commerceIds.customers]).toMatchObject({
    id: commerceIds.customers,
    name: "clients",
  });
  expect(paired.value.snapshot.objects[commerceIds.customerEmail]?.id).toBe(
    commerceIds.customerEmail,
  );

  const kept = reconcileCandidateSnapshot({
    base: commerceValidatedSnapshot,
    candidate: imported.value.snapshot,
    decisions: [
      {
        kind: "keep-delete-and-add",
        establishedObjectId: commerceIds.customers,
        establishedAddress: ["public", "customers"],
        candidateAddress: ["public", "clients"],
        objectKind: "table",
      },
    ],
  });
  expect(kept.ok).toBe(true);
  if (!kept.ok) return;
  expect(kept.value.questions).toEqual([]);
  expect(kept.value.snapshot.objects[commerceIds.customers]).toBeUndefined();
  expect(
    Object.values(kept.value.snapshot.objects).some(
      (object) => object.kind === "table" && object.name === "clients",
    ),
  ).toBe(true);
});

test("an ineligible add is a plain add with a new object id", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const sql = `${rendered.value}
CREATE TABLE "public"."payments_audit" (
  "id" BIGINT NOT NULL,
  CONSTRAINT "payments_audit_pkey" PRIMARY KEY ("id")
);
`;
  const imported = await postgresSchema.importSql({ sql, nextId: nextId() });
  expect(imported.ok).toBe(true);
  if (!imported.ok) return;
  const reconciled = reconcileCandidateSnapshot({
    base: commerceValidatedSnapshot,
    candidate: imported.value.snapshot,
    decisions: [],
  });
  expect(reconciled.ok).toBe(true);
  if (!reconciled.ok) return;
  expect(reconciled.value.questions).toEqual([]);
  const added = Object.values(reconciled.value.snapshot.objects).find(
    (object) => object.kind === "table" && object.name === "payments_audit",
  );
  expect(added).toMatchObject({ kind: "table", name: "payments_audit" });
  expect(added?.id).not.toBe(commerceIds.payments);
  expect(reconciled.value.snapshot.objects[commerceIds.payments]?.name).toBe(
    "payments",
  );
});
