import { expect, test, type Locator, type Page } from "@playwright/test";

async function expectInside(container: Locator, element: Locator) {
  await expect
    .poll(async () => {
      const [containerBox, elementBox] = await Promise.all([
        container.boundingBox(),
        element.boundingBox(),
      ]);
      if (!containerBox || !elementBox) return false;
      const tolerance = 1;
      return (
        elementBox.x >= containerBox.x - tolerance &&
        elementBox.y >= containerBox.y - tolerance &&
        elementBox.x + elementBox.width <=
          containerBox.x + containerBox.width + tolerance &&
        elementBox.y + elementBox.height <=
          containerBox.y + containerBox.height + tolerance
      );
    }, { message: "expected element bounds to settle inside its container" })
    .toBe(true);
}

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => {
    const clientWidth = document.documentElement.clientWidth;
    const allowedOverflow = (element: HTMLElement) =>
      Boolean(
        element.closest(
          ".cm-scroller, .cm-editor, .workbench-sql-host, [aria-label='Schema diff'], textarea, pre",
        ),
      );
    const offenders = [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter((element) => element.getBoundingClientRect().right > clientWidth + 1)
      .filter((element) => !allowedOverflow(element))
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

async function goHome(page: Page) {
  await page
    .getByRole("banner", { name: "Product header" })
    .getByRole("button", { name: "Doppler Commerce Demo" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Doppler Commerce Demo" }),
  ).toBeVisible();
}

async function openReportingWorkbench(page: Page) {
  const reportingRow = page.getByRole("listitem", { name: /reporting:/ });
  await reportingRow.getByRole("button", { name: "Open workbench" }).click();
  await expect(
    page.getByRole("banner", { name: "Workbench header" }),
  ).toBeVisible();
}

async function expectDialogCentered(page: Page, name: string) {
  const dialog = page.getByRole("dialog", { name });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize();
  expect(box, "dialog should have a bounding box").toBeTruthy();
  expect(viewport, "page should have a viewport").toBeTruthy();
  if (!box || !viewport) return;
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const minEdge = viewport.width < 500 ? 12 : 24;
  expect(box.x, "dialog should not pin to the left edge").toBeGreaterThan(minEdge);
  expect(centerX).toBeGreaterThan(viewport.width * 0.3);
  expect(centerX).toBeLessThan(viewport.width * 0.7);
  expect(centerY).toBeGreaterThan(viewport.height * 0.2);
  expect(centerY).toBeLessThan(viewport.height * 0.8);
}

async function openReportingIntoCheckout(page: Page) {
  await openReportingWorkbench(page);
  await page.getByRole("button", { name: "Open merge request" }).click();
  await expectDialogCentered(page, "Open merge request");
  const dialog = page.getByRole("dialog", { name: "Open merge request" });
  await dialog.getByLabel("Target branch").selectOption({ label: "checkout" });
  await dialog.getByRole("button", { name: "Open merge request" }).click();
  await expect(
    page.getByRole("heading", { name: "reporting -> checkout" }),
  ).toBeVisible();
}

test("desktop evaluator completes the editor-first schema journey @desktop", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Load demo project" }).click();

  await expect(
    page.getByRole("heading", { name: "Doppler Commerce Demo" }),
  ).toBeVisible();
  await expect(page.getByRole("banner").getByText("main")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Continue working on reporting" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Continue working on reporting" })
      .getByRole("button", { name: "Open workbench" }),
  ).toBeVisible();
  await expect(page.getByText("commerce-merged")).toHaveCount(0);

  await openReportingWorkbench(page);
  await expect(
    page.getByRole("banner", { name: "Workbench header" }),
  ).toContainText("Doppler Commerce Demo / reporting");
  await expect(page.getByRole("textbox", { name: "schema.sql" })).toContainText(
    "orders_status_idx",
  );

  await goHome(page);

  await openReportingIntoCheckout(page);
  await expect(
    page.getByText(/One branch drops an identity required by a new dependency/).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Declared consumers that need review" }),
  ).toBeVisible();
  await expect(page.getByText("Checkout API")).toBeVisible();
  await expect(page.getByText("Reporting worker")).toBeVisible();
  await expect(page.getByRole("button", { name: "Merge schema" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Deploy$/i })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^Deploy$/i })).toHaveCount(0);

  await page.getByRole("button", { name: "Use reporting branch" }).click();
  await expect(page.getByRole("button", { name: "Merge schema" })).toBeEnabled();
  await page.getByRole("button", { name: "Merge schema" }).click();

  const dialog = page.getByRole("dialog", { name: "Merge schema" });
  await expectDialogCentered(page, "Merge schema");
  await expect(dialog.getByText(/advance checkout/i)).toBeVisible();
  await expect(dialog.getByText(/leave reporting unchanged/i)).toBeVisible();
  await dialog.getByLabel("Revision message").fill("Merge reporting into checkout");
  await dialog.getByRole("button", { name: "Merge schema" }).click();

  await expect(page.getByText("Merged")).toBeVisible();
  await expect(page.getByText("commerce-merged")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create result branch" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: /^Deploy$/i })).toHaveCount(0);

  await page.getByRole("button", { name: "Export schema" }).click();
  await expect(
    page.getByRole("textbox", { name: "Canonical schema SQL" }),
  ).toHaveValue(/CREATE TABLE "public"\."customers"/);

  await page.getByRole("button", { name: "Back to project" }).click();
  await expect(
    page.getByRole("heading", { name: "Doppler Commerce Demo" }),
  ).toBeVisible();
  await expect(
    page.getByRole("listitem", { name: /checkout: Merge reporting into checkout/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("listitem", { name: /reporting: Add orders_status_idx/ }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("listitem", { name: "Merge reporting into checkout" })
      .getByLabel("Revision graph"),
  ).toHaveAttribute("data-parent-count", "2");
  await expect(page.getByText("commerce-merged")).toHaveCount(0);
});

test("wrapped tablet header keeps workbench sheets inside the viewport @desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 680, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "Load demo project" }).click();
  await openReportingWorkbench(page);

  const shell = page.locator(".product-shell-workbench");
  const productHeader = page.getByRole("banner", { name: "Product header" });
  const frame = page.locator(".workbench-frame");
  const shellBox = await shell.boundingBox();
  const headerBox = await productHeader.boundingBox();
  const frameBox = await frame.boundingBox();
  if (!shellBox || !headerBox || !frameBox) {
    throw new Error("Expected visible shell, product header, and workbench frame");
  }

  expect(headerBox.height).toBeGreaterThan(52);
  expect(shellBox.y).toBeGreaterThanOrEqual(-1);
  expect(shellBox.y + shellBox.height).toBeLessThanOrEqual(801);
  expect(frameBox.y).toBeGreaterThanOrEqual(
    headerBox.y + headerBox.height - 1,
  );
  await expectInside(shell, frame);

  await page.getByRole("button", { name: "Open inspector" }).click();
  const inspector = page.locator(".workbench-inspector");
  const handle = page.getByRole("separator", { name: "Resize inspector" });
  await expect(inspector).toBeVisible();
  await expect(handle).toBeVisible();
  await expectInside(frame, inspector);
  await expectInside(frame, handle);

  const initialWidth = await inspector.evaluate((element) =>
    element.getBoundingClientRect().width,
  );
  await handle.focus();
  await handle.press("ArrowLeft");
  const resizedWidth = await inspector.evaluate((element) =>
    element.getBoundingClientRect().width,
  );
  expect(resizedWidth).toBeGreaterThan(initialWidth);
  await expectInside(frame, inspector);
  await expectInside(frame, handle);
});

test("mobile review keeps proof controls readable without horizontal overflow @mobile", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Load demo project" }).click();
  await expectNoHorizontalOverflow(page);

  await openReportingWorkbench(page);
  const tabs = page.getByRole("tablist", { name: "Workbench panes" });
  await expect(tabs.getByRole("tab", { name: "Explorer" })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Editor" })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Inspector" })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Editor" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expectNoHorizontalOverflow(page);

  await goHome(page);
  await expectNoHorizontalOverflow(page);

  await openReportingIntoCheckout(page);
  await expect(
    page.getByText(/One branch drops an identity required by a new dependency/).first(),
  ).toBeVisible();
  await expect(page.getByText("Coverage is incomplete.")).toBeVisible();
  const proofToggle = page.getByRole("button", { name: "Why is this blocked?" });
  await expect(proofToggle).toBeVisible();
  await proofToggle.click();
  await expect(page.getByRole("heading", { name: "Base facts" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Hide proof details" }),
  ).toBeVisible();
  await expect(page.getByText("Checkout API")).toBeVisible();
  await expect(page.getByText("Reporting worker")).toBeVisible();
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
  await page.getByRole("button", { name: "Import PostgreSQL schema" }).click();

  await expect(
    page.getByRole("heading", { name: "WASM import smoke" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Continue working on main" }),
  ).toBeVisible();
  await expect(page.getByText("Create your first branch")).toHaveCount(0);
  await expect(page.getByText("Apply a guided change")).toHaveCount(0);
});

test("unsupported SQL leaves the local project list empty @desktop", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("PostgreSQL schema SQL")
    .fill("CREATE VIEW public.active_widgets AS SELECT 1;");
  await page.getByRole("button", { name: "Import PostgreSQL schema" }).click();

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
