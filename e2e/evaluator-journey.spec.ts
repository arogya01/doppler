import { expect, test, type Page } from "@playwright/test";

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => {
    const clientWidth = document.documentElement.clientWidth;
    const offenders = [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter((element) => element.getBoundingClientRect().right > clientWidth + 1)
      .slice(0, 8)
      .map((element) => ({
        className: element.className,
        right: Math.round(element.getBoundingClientRect().right),
        tagName: element.tagName,
      }));
    return {
      clientWidth,
      offenders,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
  expect(
    dimensions.scrollWidth,
    JSON.stringify(dimensions.offenders),
  ).toBeLessThanOrEqual(dimensions.clientWidth);
}

test("desktop evaluator completes the proof-based demo journey @desktop", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Load demo project" }).click();

  await expect(
    page.getByRole("heading", { name: "Doppler Commerce Demo" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Compare branches" }).click();
  await expect(
    page.getByRole("heading", { name: "Base → checkout" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Base → reporting" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Review merge" }).click();

  await expect(
    page.getByText("One branch drops an identity required by a new dependency."),
  ).toBeVisible();
  await expect(page.getByText("Coverage is incomplete.")).toBeVisible();
  await expect(page.getByText("Checkout API")).toBeVisible();
  await expect(page.getByText("Reporting worker")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Declared consumers that need review" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Merge schema" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Use reporting branch" }).click();
  await expect(
    page.getByRole("button", { name: "Merge schema" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Merge schema" }).click();
  await page.getByLabel("Revision message").fill("Merge reporting into checkout");
  await page.getByRole("dialog", { name: "Merge schema" }).getByRole("button", { name: "Merge schema" }).click();

  await expect(
    page.getByRole("heading", { name: "Export commerce-merged" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Canonical schema SQL" }),
  ).toHaveValue(/CREATE TABLE "public"\."customers"/);
});

test("mobile review keeps proof controls readable without horizontal overflow @mobile", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Load demo project" }).click();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Compare branches" }).click();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Review merge" }).click();

  await expect(
    page.getByText("One branch drops an identity required by a new dependency."),
  ).toBeVisible();
  await expect(page.getByText("Coverage is incomplete.")).toBeVisible();
  const proofToggle = page.getByRole("button", { name: "Why is this blocked?" });
  await expect(proofToggle).toBeVisible();
  await proofToggle.click();
  await expect(page.getByRole("heading", { name: "Base facts" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Hide proof details" }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("production PostgreSQL 17 WASM imports a supported table @desktop", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Project name").fill("WASM import smoke");
  await page
    .getByLabel("PostgreSQL schema SQL")
    .fill(
      "CREATE TABLE public.widgets (id uuid PRIMARY KEY, label text NOT NULL);",
    );
  await page.getByRole("button", { name: "Import schema" }).click();

  await expect(
    page.getByRole("heading", { name: "WASM import smoke" }),
  ).toBeVisible();
  await expect(page.getByText("Create your first branch")).toBeVisible();
  await page.getByLabel("New branch name").fill("feature-widgets");
  await page.getByRole("button", { name: "Create branch" }).click();
  await expect(
    page.getByRole("heading", { name: "Apply a guided change" }),
  ).toBeVisible();
});

test("unsupported SQL leaves the local project list empty @desktop", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("PostgreSQL schema SQL")
    .fill("CREATE VIEW public.active_widgets AS SELECT 1;");
  await page.getByRole("button", { name: "Import schema" }).click();

  await expect(page.getByText(/ViewStmt is not supported/)).toBeVisible();
  await page.getByRole("button", { name: "Open saved projects" }).click();
  await expect(
    page.getByText("No projects are saved in this browser yet."),
  ).toBeVisible();
});

test("portable project JSON restores the same identities and history @desktop", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Load demo project" }).click();
  await page.getByRole("button", { name: "Export project backup" }).click();
  const original = await page.getByRole("textbox", { name: "Project JSON" }).inputValue();
  const originalProject = JSON.parse(original) as {
    formatVersion: number;
    branches: Record<string, unknown>;
    revisions: Record<string, unknown>;
  };
  expect(originalProject.formatVersion).toBe(1);
  expect(Object.keys(originalProject.branches)).toHaveLength(3);
  expect(Object.keys(originalProject.revisions)).toHaveLength(3);

  await page.reload();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase("doppler-v1");
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("IndexedDB deletion was blocked"));
      }),
  );
  await page.reload();
  await page.getByLabel("Project JSON").fill(original);
  await page.getByRole("button", { name: "Restore project" }).click();
  await expect(
    page.getByRole("heading", { name: "Doppler Commerce Demo" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Export project backup" }).click();
  const restored = await page.getByRole("textbox", { name: "Project JSON" }).inputValue();
  expect(JSON.parse(restored)).toEqual(originalProject);
});
