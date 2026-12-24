import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { App } from "../App";
import { releaseDraft } from "../share/draft";
import { DRAFT_STORAGE_KEY } from "../share/types";
import { CHROME_IDLE_MS, setKeepChromeVisible } from "./presentChrome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The idle cursor (decision 210) in the assembled app: a pointer left on the
 * slide covers a word for the whole talk, and a presenter who picks up the
 * mouse needs to see it at once. A test browser draws no cursor, so these
 * tests read the computed `cursor` of the elements under it. Time is real:
 * fake timers would stop the deck's own rendering.
 */

const DOC =
  "# Cursor checks\n\n[A link](https://example.com)\n\n```ts\nconst answer = 42;\n```\n\n## Second point\n\n```mermaid\nflowchart LR\n  a --> b\n```\n";
const IDLE = CHROME_IDLE_MS + 1_500;

let root: Root | null = null;
const startUrl = location.href;

beforeEach(async () => {
  await page.viewport(1280, 800);
  localStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ markdown: DOC, source: { kind: "paste" } }),
  );
  vi.spyOn(Element.prototype, "requestFullscreen").mockRejectedValue(new TypeError("refused"));
});

afterEach(() => {
  act(() => {
    setKeepChromeVisible(false);
    root?.unmount();
  });
  root = null;
  vi.restoreAllMocks();
  history.replaceState(null, "", startUrl);
  document.body.replaceChildren();
  localStorage.clear();
  releaseDraft();
});

async function mountApp() {
  const container = document.createElement("div");
  container.style.height = "800px";
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(App)));
  await expect
    .poll(() => container.querySelector(".docwalk-statusbar")?.textContent, { timeout: 30_000 })
    .toMatch(/2 slides/);
  return container;
}

async function presenting() {
  const el = await mountApp();
  await userEvent.click(el.querySelector<HTMLElement>(".docwalk-present")!);
  return el;
}

const cursor = (selector: string) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return getComputedStyle(el).cursor;
};
const LINK = ".reveal section.present a[href^='https']";
const CODE = ".reveal section.present pre";
const STAGE = ".reveal";
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** A pointer event anywhere on the slide, as the browser sends it. */
const pointer = (type: string, x: number, y: number, pointerType = "mouse") =>
  act(() => {
    document
      .querySelector(".reveal")!
      .dispatchEvent(
        new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerType }),
      );
  });
const move = (pointerType = "mouse") => {
  // A real move sends many events; the first says where the pointer was.
  pointer("pointermove", 400, 400, pointerType);
  pointer("pointermove", 420, 410, pointerType);
};
const hidden = (selector = STAGE) =>
  expect.poll(() => cursor(selector), { timeout: IDLE }).toBe("none");

describe("while presenting slides", () => {
  test("an idle cursor goes, over a link and a code block too, and a move brings it back", async () => {
    await presenting();
    move();
    expect(cursor(LINK)).toBe("pointer");
    await hidden();
    // These set a cursor of their own, and a deck is mostly these.
    expect(cursor(LINK)).toBe("none");
    expect(cursor(CODE)).toBe("none");
    move();
    expect(cursor(STAGE)).not.toBe("none");
    expect(cursor(LINK)).toBe("pointer");
    expect(cursor(CODE)).toBe("zoom-in");
  });

  test("a clicker's keys leave it hidden; a press of the mouse shows it", async () => {
    await presenting();
    await hidden();
    await userEvent.keyboard("{PageDown}");
    await userEvent.keyboard("{PageUp}");
    expect(cursor(STAGE)).toBe("none");
    pointer("pointerdown", 400, 400);
    expect(cursor(STAGE)).not.toBe("none");
  });

  test("the slide growing under a still mouse is no move", async () => {
    await presenting();
    move();
    await hidden();
    // Chromium sends a move with the old coordinates when the page shifts under the pointer.
    pointer("pointermove", 420, 410);
    expect(cursor(STAGE)).toBe("none");
  });

  test("a drawing tool keeps its cursor", async () => {
    await presenting();
    await userEvent.keyboard("p");
    move();
    await pause(IDLE);
    expect(cursor(STAGE)).not.toBe("none");
    expect(cursor('.docwalk-annotate-draw[data-active="true"]')).toBe("crosshair");
  });

  test("a focus view opened over a hidden cursor has one", async () => {
    await presenting();
    await hidden();
    act(() => document.querySelector<HTMLElement>(CODE)!.click());
    await expect.poll(() => document.querySelector(".docwalk-focus")).not.toBeNull();
    await pause(IDLE);
    for (const el of document.querySelectorAll(".docwalk-focus, .docwalk-focus *"))
      expect(getComputedStyle(el).cursor).not.toBe("none");
    // The one behind is still away.
    expect(cursor(STAGE)).toBe("none");
  });

  test("Always show presenting controls keeps the bar's cursor and hides the slide's", async () => {
    setKeepChromeVisible(true);
    await presenting();
    await hidden();
    expect(cursor(".docwalk-preview-head button")).toBe("pointer");
  });
});

test("the edit preview keeps its cursor: nobody is presenting", async () => {
  await mountApp();
  move();
  // reveal.js hides it after 5 s by itself unless told not to, on a mousemove.
  document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  await pause(5_500);
  expect(cursor(STAGE)).not.toBe("none");
});

test("the presented map hides it as the slides do, and the map in the window does not", async () => {
  const el = await mountApp();
  const map = [...el.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (r) => r.textContent === "Map",
  )!;
  await userEvent.click(map);
  await expect.poll(() => document.querySelector(".docwalk-map-frame")).not.toBeNull();
  await pause(IDLE);
  expect(cursor(".docwalk-map-pane")).not.toBe("none");
  await userEvent.click(document.querySelector<HTMLElement>(".docwalk-map-present")!);
  await expect.poll(() => cursor(".docwalk-map-pane"), { timeout: IDLE }).toBe("none");
  expect(cursor(".docwalk-map-pane pre")).toBe("none");
  expect(cursor(".docwalk-map-bar button")).toBe("pointer");
  await userEvent.keyboard("{Escape}");
  expect(cursor(".docwalk-map-pane")).not.toBe("none");
});
