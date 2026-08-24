import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "./App";

test("introduces the merge-review journey", () => {
  render(<App />);
  expect(
    screen.getByRole("heading", { name: "Review schema changes with proof" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Load demo project" }),
  ).toBeEnabled();
});
