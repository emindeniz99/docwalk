import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { ModShortcut } from "./ModShortcut";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A button that ends in the hint, as the palette's trigger does, on the given platform. */
function show(platform: string) {
  vi.spyOn(
    navigator as Navigator & { userAgentData: { platform: string } },
    "userAgentData",
    "get",
  ).mockReturnValue({ platform });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(h("button", null, "Jump ", h("kbd", null, h(ModShortcut, { keyName: "K" })))),
  );
  return container;
}

describe("a shortcut hint's accessible name", () => {
  // The command glyph is an icon: without a word for it a screen reader on a Mac heard "K" alone.
  test("says Command on Apple devices, and shows the icon alone", async () => {
    const el = show("macOS");
    await expect.element(page.getByRole("button", { name: "Jump Command K" })).toBeVisible();
    const word = [...el.querySelectorAll("kbd *")].find((n) => n.textContent === "Command ")!;
    expect(word.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(el.querySelector("kbd svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  test("reads Ctrl+K elsewhere, as before", async () => {
    show("Linux");
    await expect.element(page.getByRole("button", { name: "Jump Ctrl+K" })).toBeVisible();
  });
});
