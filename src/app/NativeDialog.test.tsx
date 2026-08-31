import { render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { NativeDialog } from "./NativeDialog";
import styles from "./styles.css?raw";

const originalShowModal = HTMLDialogElement.prototype.showModal;

afterEach(() => {
  if (originalShowModal) {
    HTMLDialogElement.prototype.showModal = originalShowModal;
  } else {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  }
});

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <NativeDialog open={open} onClose={() => setOpen(false)} labelledBy="title">
      <h2 id="title">Open merge request</h2>
      <button type="button" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </NativeDialog>
  );
}

test("overlay dialogs restore UA centering that Tailwind preflight removes", () => {
  expect(styles).toMatch(
    /\.new-branch-dialog,\s*\.finalize-dialog\s*{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*margin:\s*auto;/s,
  );
});

test("opens with showModal when the browser supports it", () => {
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  });
  HTMLDialogElement.prototype.showModal = showModal;
  render(<Harness />);
  expect(showModal).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog", { name: "Open merge request" })).toBeVisible();
});

test("falls back to the open attribute when showModal is missing", () => {
  render(<Harness />);
  expect(screen.getByRole("dialog", { name: "Open merge request" })).toHaveAttribute(
    "open",
  );
});
