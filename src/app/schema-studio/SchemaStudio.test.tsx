import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import {
  commerceIds,
  commerceProjectDocument,
  commerceValidatedSnapshot,
} from "../../fixtures/commerce-project";
import { InMemoryProjectRepository } from "../../persistence/in-memory";
import { createProjectWorkspace } from "../../project-workspace/workspace";
import { objectId } from "../../semantic-engine";
import { App } from "../App";
import { SchemaStudio, type SchemaStudioProps } from "./SchemaStudio";

const addedIndex = commerceValidatedSnapshot.objects[commerceIds.customersNameIndex]!;

test("Schema Studio props reject mixed workbench and merge-review snapshots", () => {
  const workbench = {
    mode: "workbench",
    head: commerceValidatedSnapshot,
    candidate: null,
    changes: [],
  } satisfies SchemaStudioProps;
  const mergeReview = {
    mode: "merge-review",
    base: commerceValidatedSnapshot,
    target: commerceValidatedSnapshot,
    source: commerceValidatedSnapshot,
    result: commerceValidatedSnapshot,
    changes: [],
  } satisfies SchemaStudioProps;

  // @ts-expect-error Workbench mode cannot carry merge-review snapshots.
  const mixed: SchemaStudioProps = {
    ...workbench,
    target: commerceValidatedSnapshot,
  };
  const predeclaredMixed = {
    ...workbench,
    target: commerceValidatedSnapshot,
  };
  // @ts-expect-error Predeclared values cannot mix opposite-mode snapshots either.
  const rejectedPredeclared: SchemaStudioProps = predeclaredMixed;
  expect([workbench.mode, mergeReview.mode, mixed.mode]).toEqual([
    "workbench",
    "merge-review",
    "workbench",
  ]);
  expect(rejectedPredeclared.mode).toBe("workbench");
});

function studioGraph() {
  return screen.getByLabelText("Schema Studio");
}

function renderWorkbenchStudio() {
  return render(
    <SchemaStudio
      mode="workbench"
      head={commerceValidatedSnapshot}
      candidate={commerceValidatedSnapshot}
      changes={[
        {
          kind: "added",
          objectId: commerceIds.customersNameIndex,
          objectKind: "index",
          address: ["public", "customers", "customers_name_idx"],
          target: addedIndex,
        },
      ]}
    />,
  );
}

test("Schema Studio objects can be selected from the keyboard", async () => {
  const user = userEvent.setup();
  const onSelectObject = vi.fn();
  render(
    <SchemaStudio
      mode="workbench"
      head={commerceValidatedSnapshot}
      candidate={commerceValidatedSnapshot}
      changes={[]}
      onSelectObject={onSelectObject}
    />,
  );

  const orders = screen.getByRole("button", { name: "public.orders" });
  orders.focus();
  await user.keyboard("{Enter}");
  expect(onSelectObject).toHaveBeenLastCalledWith(commerceIds.orders);

  const status = screen.getByRole("button", { name: "status" });
  status.focus();
  await user.keyboard(" ");
  expect(onSelectObject).toHaveBeenLastCalledWith(commerceIds.orderStatus);
});

function renderMergeStudio() {
  return render(
    <SchemaStudio
      mode="merge-review"
      base={commerceValidatedSnapshot}
      target={commerceValidatedSnapshot}
      source={commerceValidatedSnapshot}
      result={commerceValidatedSnapshot}
      changes={[]}
    />,
  );
}

test("Schema Studio renders table nodes, foreign-key edges, and added labels", () => {
  renderWorkbenchStudio();
  const studio = studioGraph();
  expect(studio.querySelector("svg")).not.toBeNull();
  expect(studio.querySelector('[data-table="customers"]')).not.toBeNull();
  expect(studio.querySelector('[data-table="orders"]')).not.toBeNull();
  expect(studio.querySelector('[data-table="payments"]')).not.toBeNull();
  expect(studio.querySelector('[data-edge="orders_customer_fkey"]')).not.toBeNull();
  expect(within(studio).getByText("public.customers")).toBeVisible();
  const added = studio.querySelector('[data-change="added"]');
  expect(added).not.toBeNull();
  expect(added).toHaveTextContent("Added");
  expect(within(studio).getByText("Added")).toBeVisible();
});

test("Focus dependencies of orders hides unrelated tables", async () => {
  const user = userEvent.setup();
  renderWorkbenchStudio();
  const studio = studioGraph();
  expect(studio.querySelector('[data-table="payments"]')).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "Focus dependencies of orders" }));
  expect(studio.querySelector('[data-table="orders"]')).not.toBeNull();
  expect(studio.querySelector('[data-table="customers"]')).not.toBeNull();
  expect(studio.querySelector('[data-table="payments"]')).toBeNull();
});

test("zoom and pan stay in local camera state", async () => {
  const user = userEvent.setup();
  renderWorkbenchStudio();
  const studio = studioGraph();
  expect(studio).toHaveAttribute("data-zoom", "1");
  expect(studio).toHaveAttribute("data-pan-x", "0");
  expect(studio).toHaveAttribute("data-pan-y", "0");
  expect(studio).toHaveAttribute("tabIndex", "0");

  await user.click(screen.getByRole("button", { name: "Zoom in" }));
  await user.click(screen.getByRole("button", { name: "Zoom in" }));
  expect(studio).toHaveAttribute("data-zoom", "1.44");
  await user.click(screen.getByRole("button", { name: "Reset zoom" }));
  expect(studio).toHaveAttribute("data-zoom", "1");

  studio.focus();
  await user.keyboard("+");
  expect(studio).toHaveAttribute("data-zoom", "1.2");
  await user.keyboard("-");
  expect(studio).toHaveAttribute("data-zoom", "1");
  await user.keyboard("+");
  await user.keyboard("0");
  expect(studio).toHaveAttribute("data-zoom", "1");

  fireEvent.wheel(studio, { ctrlKey: true, deltaY: -120 });
  expect(studio).toHaveAttribute("data-zoom", "1.2");

  fireEvent.pointerDown(studio, { clientX: 10, clientY: 12, pointerId: 1, buttons: 1 });
  fireEvent.pointerMove(studio, { clientX: 40, clientY: 27, pointerId: 1, buttons: 1 });
  fireEvent.pointerUp(studio, { clientX: 40, clientY: 27, pointerId: 1 });
  expect(studio).toHaveAttribute("data-pan-x", "30");
  expect(studio).toHaveAttribute("data-pan-y", "15");
});

test("pointer cancellation clears the drag without applying later movement", () => {
  renderWorkbenchStudio();
  const studio = studioGraph();
  const setPointerCapture = vi.fn();
  const releasePointerCapture = vi.fn();
  Object.defineProperties(studio, {
    setPointerCapture: { configurable: true, value: setPointerCapture },
    releasePointerCapture: { configurable: true, value: releasePointerCapture },
  });

  fireEvent.pointerDown(studio, {
    clientX: 10,
    clientY: 12,
    pointerId: 7,
    buttons: 1,
  });
  fireEvent.pointerCancel(studio, { pointerId: 7 });
  fireEvent.pointerMove(studio, {
    clientX: 50,
    clientY: 42,
    pointerId: 7,
    buttons: 1,
  });

  expect(setPointerCapture).toHaveBeenCalledWith(7);
  expect(releasePointerCapture).toHaveBeenCalledWith(7);
  expect(studio).toHaveAttribute("data-pan-x", "0");
  expect(studio).toHaveAttribute("data-pan-y", "0");
});

test("an unrelated pointer ending does not cancel the active drag", () => {
  renderWorkbenchStudio();
  const studio = studioGraph();
  const setPointerCapture = vi.fn();
  const releasePointerCapture = vi.fn();
  Object.defineProperties(studio, {
    setPointerCapture: { configurable: true, value: setPointerCapture },
    releasePointerCapture: { configurable: true, value: releasePointerCapture },
  });

  fireEvent.pointerDown(studio, {
    clientX: 10,
    clientY: 12,
    pointerId: 7,
    buttons: 1,
  });
  fireEvent.pointerUp(studio, { pointerId: 8 });
  fireEvent.pointerMove(studio, {
    clientX: 50,
    clientY: 42,
    pointerId: 7,
    buttons: 1,
  });
  fireEvent.pointerUp(studio, { pointerId: 7 });

  expect(setPointerCapture).toHaveBeenCalledWith(7);
  expect(releasePointerCapture).toHaveBeenCalledTimes(1);
  expect(releasePointerCapture).toHaveBeenCalledWith(7);
  expect(studio).toHaveAttribute("data-pan-x", "40");
  expect(studio).toHaveAttribute("data-pan-y", "30");
});

test("pointer capture retargeting still selects the originally pressed object", () => {
  const onSelectObject = vi.fn();
  render(
    <SchemaStudio
      mode="workbench"
      head={commerceValidatedSnapshot}
      candidate={commerceValidatedSnapshot}
      changes={[]}
      onSelectObject={onSelectObject}
    />,
  );
  const studio = studioGraph();
  Object.defineProperties(studio, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  const orders = screen.getByRole("button", { name: "public.orders" });

  fireEvent.pointerDown(orders, {
    clientX: 20,
    clientY: 20,
    pointerId: 11,
    buttons: 1,
  });
  fireEvent.pointerUp(studio, {
    clientX: 20,
    clientY: 20,
    pointerId: 11,
  });

  expect(onSelectObject).toHaveBeenCalledWith(commerceIds.orders);
});

test("merge-request Schema Studio defaults to proposed vs target and can show each snapshot", async () => {
  const user = userEvent.setup();
  renderMergeStudio();
  const studio = studioGraph();
  expect(studio).toHaveAttribute("data-mode", "proposed-vs-target");
  expect(screen.getByRole("button", { name: "Zoom in" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Zoom out" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Reset zoom" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Ancestor" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Target" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Source" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Proposed" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Ancestor" }));
  expect(studio).toHaveAttribute("data-mode", "ancestor");
  await user.click(screen.getByRole("button", { name: "Target" }));
  expect(studio).toHaveAttribute("data-mode", "target");
  await user.click(screen.getByRole("button", { name: "Source" }));
  expect(studio).toHaveAttribute("data-mode", "source");
  await user.click(screen.getByRole("button", { name: "Proposed" }));
  expect(studio).toHaveAttribute("data-mode", "proposed");
});

function demoWorkspace() {
  return createProjectWorkspace({
    repository: new InMemoryProjectRepository(),
    demoProject: commerceProjectDocument,
    nextObjectId: (() => {
      let n = 0;
      return () => objectId(`studio_${++n}`);
    })(),
  });
}

async function openCheckoutWorkbench(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Load demo project" }));
  const checkoutRow = screen.getByRole("listitem", {
    name: /checkout: Remove orders.status/,
  });
  await user.click(within(checkoutRow).getByRole("button", { name: "Open workbench" }));
  expect(
    await screen.findByRole("banner", { name: "Workbench header" }),
  ).toBeVisible();
}

function schemaEditor() {
  return screen.getByRole("textbox", { name: "schema.sql" });
}

function schemaEditorView() {
  const editor = (schemaEditor().closest(".cm-editor") ?? schemaEditor()) as HTMLElement;
  const view = EditorView.findFromDOM(editor);
  if (!view) throw new Error("Expected a CodeMirror editor view");
  return view;
}

async function setSchemaSql(sql: string) {
  await act(async () => {
    const view = schemaEditorView();
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: sql },
    });
  });
}

test("generated migration SQL is read-only and omitted when generation is unsafe", async () => {
  const user = userEvent.setup();
  const inner = demoWorkspace();
  const execute = vi.fn(inner.execute.bind(inner));
  render(<App workspace={{ execute }} />);
  await openCheckoutWorkbench(user);

  const original = schemaEditorView().state.doc.toString();
  await setSchemaSql(
    `${original}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`,
  );
  await user.click(screen.getByRole("tab", { name: "Generated migration" }));
  const migration = await screen.findByLabelText("Generated migration", {}, { timeout: 8000 });
  expect(migration).toHaveAttribute("aria-readonly", "true");
  expect(migration).toHaveTextContent(/CREATE INDEX/);
  const savesBefore = execute.mock.calls.filter(
    ([command]) => command.kind === "save-working-buffer",
  ).length;
  await user.click(migration);
  await user.keyboard("DROP TABLE public.orders;");
  expect(migration).toHaveTextContent(/CREATE INDEX/);
  expect(
    execute.mock.calls.filter(([command]) => command.kind === "save-working-buffer"),
  ).toHaveLength(savesBefore);

  await setSchemaSql("CREATE TABLE public.broken (;");
  const inspector = screen.getByRole("complementary", { name: "Inspector" });
  expect(
    await within(inspector).findByText("SQL parsing failed.", {}, { timeout: 8000 }),
  ).toBeVisible();
  expect(within(inspector).queryByLabelText("Generated migration")).not.toBeInTheDocument();
  expect(within(inspector).getByRole("tabpanel")).not.toHaveTextContent(/CREATE/);
}, 20000);

test("workbench Schema Studio is a derived graph and dragging does not edit SQL", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const original = schemaEditorView().state.doc.toString();
  await setSchemaSql(
    `${original}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`,
  );
  await user.click(screen.getByRole("tab", { name: "Schema Studio" }));
  const studio = await screen.findByLabelText("Schema Studio", {}, { timeout: 8000 });
  expect(studio.querySelector("svg")).not.toBeNull();
  expect(studio.querySelector('[data-table="customers"]')).not.toBeNull();
  expect(studio.querySelector('[data-table="orders"]')).not.toBeNull();
  expect(studio.querySelector('[data-table="payments"]')).not.toBeNull();
  expect(studio.querySelector('[data-edge="orders_customer_fkey"]')).not.toBeNull();
  expect(screen.getByRole("button", { name: "Zoom in" })).toBeVisible();
  expect(studio).toHaveAttribute("data-zoom", "1");

  const node = studio.querySelector('[data-table="orders"]');
  expect(node).not.toBeNull();
  fireEvent.pointerDown(node as Element, { clientX: 20, clientY: 20, pointerId: 1, buttons: 1 });
  fireEvent.pointerMove(studio, { clientX: 50, clientY: 40, pointerId: 1, buttons: 1 });
  fireEvent.pointerUp(studio, { clientX: 50, clientY: 40, pointerId: 1 });
  expect(schemaEditorView().state.doc.toString()).toBe(
    `${original}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`,
  );
}, 20000);

test("selecting a change links the Studio object and migration statement", async () => {
  const user = userEvent.setup();
  render(<App workspace={demoWorkspace()} />);
  await openCheckoutWorkbench(user);
  const original = schemaEditorView().state.doc.toString();
  await setSchemaSql(
    `${original}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`,
  );
  const explorer = screen.getByRole("navigation", { name: "Schema explorer" });
  await user.click(
    await within(explorer).findByRole("button", { name: /orders_checkout_idx/i }, { timeout: 8000 }),
  );
  await user.click(screen.getByRole("tab", { name: "Schema Studio" }));
  const studio = screen.getByLabelText("Schema Studio");
  const selectedNode = studio.querySelector('[data-selected="true"]');
  expect(selectedNode).not.toBeNull();
  expect(selectedNode).toHaveTextContent(/orders_checkout_idx/);
  await user.click(screen.getByRole("tab", { name: "Generated migration" }));
  const selectedStatement = screen
    .getByLabelText("Generated migration")
    .querySelector('[data-selected="true"]');
  expect(selectedStatement).not.toBeNull();
  expect(selectedStatement).toHaveTextContent("CREATE INDEX");
  expect(selectedStatement).toHaveTextContent("orders_checkout_idx");
}, 20000);
