import { expect, test } from "vitest";
import { commerceProjectDocument, commerceProjectIds } from "../fixtures/commerce-project";
import { InMemoryProjectRepository } from "./in-memory";

test("deep-clones project documents across save and load boundaries", async () => {
  const repository = new InMemoryProjectRepository();
  const input = structuredClone(commerceProjectDocument);
  await repository.save(input);
  (input as any).name = "mutated input";

  const first = await repository.load(commerceProjectIds.project);
  expect(first?.name).toBe(commerceProjectDocument.name);
  (first as any).name = "mutated output";
  expect((await repository.load(commerceProjectIds.project))?.name).toBe(
    commerceProjectDocument.name,
  );
});

test("injects a deterministic failure before an atomic replacement", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
    failures: [{ operation: "save", call: 1 }],
  });
  const changed = { ...commerceProjectDocument, name: "changed" };
  await expect(repository.save(changed)).rejects.toMatchObject({
    operation: "save",
    reason: "injected-failure",
  });
  expect(await repository.load(commerceProjectIds.project)).toEqual(
    commerceProjectDocument,
  );
});
