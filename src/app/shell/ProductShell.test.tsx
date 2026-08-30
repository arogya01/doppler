import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import styles from "../styles.css?raw";
import { ProductShell } from "./ProductShell";

function renderWorkbenchShell() {
  return render(
    <ProductShell
      projectName="Checkout schema"
      defaultTargetBranchName="main"
      saveState="saved"
      surface="workbench"
      announcement=""
    >
      <div>Workbench content</div>
    </ProductShell>,
  );
}

test("workbench shell owns the viewport and sizes its main row from the real header", () => {
  renderWorkbenchShell();

  const main = screen.getByRole("main");
  expect(main).toHaveClass("workbench-main");
  expect(main).not.toHaveClass("min-h-dvh");
  expect(main.parentElement).toHaveClass("product-shell-workbench");

  expect(styles).toMatch(
    /\.product-shell-workbench\s*{[^}]*height:\s*100dvh;[^}]*display:\s*grid;[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\);/s,
  );
  expect(styles).not.toMatch(
    /\.workbench-main\s*{[^}]*height:\s*calc\(100dvh[^}]*}/s,
  );
});

test("tablet workbench sheets are anchored to the workbench instead of the viewport", () => {
  expect(styles).toMatch(
    /\.workbench-frame\s*{[^}]*position:\s*relative;/s,
  );
  expect(styles).toMatch(
    /\.workbench-explorer,\s*\.workbench-inspector\s*{[^}]*position:\s*absolute;/s,
  );
  expect(styles).not.toMatch(
    /\.workbench-explorer,\s*\.workbench-inspector\s*{[^}]*position:\s*fixed;/s,
  );
});
