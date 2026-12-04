import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { App } from "../App";
import { releaseDraft } from "../share/draft";
import { DRAFT_STORAGE_KEY } from "../share/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A presenter's first key after Present. The view switches at once, but a
 * browser can take its time to answer the full-screen request (an enter
 * animation, a busy machine, a permission prompt) or refuse it late. The deck
 * took keyboard focus only once full screen had answered, so an arrow pressed
 * in between reached no handler and reveal.js dropped it: the talk started on
 * the cover with the presenter's first click lost. Here full screen answers
 * only when the test says so, after the key.
 */

const DOC =
  "# Focus checks\n\n## First point\n\nAlpha paragraph.\n\n## Second point\n\nBeta paragraph.\n\n## Third point\n\nGamma paragraph.\n";

let root: Root | null = null;
const startUrl = location.href;

beforeEach(async () => {
  await page.viewport(1280, 800);
  localStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ markdown: DOC, source: { kind: "paste" } }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fullscreenElement");
  history.replaceState(null, "", startUrl);
  document.body.replaceChildren();
  localStorage.clear();
  releaseDraft();
});

const fire = () => document.dispatchEvent(new Event("fullscreenchange"));

/**
 * A full screen that answers only when the test grants or refuses it. Granting does what a
 * browser does to the page: the page root becomes the full-screen element and
 * `fullscreenchange` fires.
 */
function holdFullscreen() {
  let element: Element | null = null;
  let answer: ((granted: boolean) => void) | null = null;
  vi.spyOn(Element.prototype, "requestFullscreen").mockImplementation(
    () =>
      new Promise<void>((resolve, reject) => {
        answer = (granted) => {
          if (!granted) return reject(new TypeError("Fullscreen is refused here"));
          element = document.documentElement;
          fire();
          resolve();
        };
      }),
  );
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => element,
  });
  vi.spyOn(document, "exitFullscreen").mockImplementation(async () => {
    element = null;
    fire();
  });
  const settle = async (granted: boolean) => {
    expect(answer, "full screen was asked for").not.toBeNull();
    await act(async () => answer!(granted));
  };
  return { grant: () => settle(true), refuse: () => settle(false) };
}

async function mountApp() {
  const container = document.createElement("div");
  container.style.height = "800px";
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(App)));
  await expect
    .poll(() => container.querySelector(".docwalk-statusbar")?.textContent, { timeout: 30_000 })
    .toMatch(/\d+ slides/);
  return container;
}

const app = (el: HTMLElement) => el.querySelector<HTMLElement>(".docwalk-app")!;
const presentButton = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === "Present")!;
/** The slide number in the bar above the deck, "2" in "2 / 4". */
const slideNumber = (el: HTMLElement) =>
  el.querySelector(".docwalk-preview-count strong")?.textContent?.split(" / ")[0];
const deckFocused = () => document.activeElement?.classList.contains("reveal") ?? false;

describe("presenting the slides", () => {
  test("an arrow pressed before full screen answers moves the slide", async () => {
    const fullscreen = holdFullscreen();
    const el = await mountApp();
    expect(slideNumber(el)).toBe("1");
    await userEvent.click(presentButton(el));
    expect(app(el).getAttribute("data-view")).toBe("present");

    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => slideNumber(el)).toBe("2");

    // Full screen answering later changes nothing for the keys.
    await fullscreen.grant();
    expect(deckFocused()).toBe(true);
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => slideNumber(el)).toBe("3");
  });

  test("a refusal that comes late leaves the presenting and the keys as they were", async () => {
    // A permission prompt the presenter declines, or an iframe without `allowfullscreen`.
    const fullscreen = holdFullscreen();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => slideNumber(el)).toBe("2");

    await fullscreen.refuse();
    expect(app(el).getAttribute("data-view"), "still presenting, windowed").toBe("present");
    expect(deckFocused()).toBe(true);
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => slideNumber(el)).toBe("3");
  });

  test("Present from the command palette gives the keys to the deck too", async () => {
    holdFullscreen();
    const el = await mountApp();
    await userEvent.keyboard("{Control>}k{/Control}");
    await expect.poll(() => document.activeElement?.getAttribute("type")).toBe("search");
    await userEvent.keyboard("Present");
    await expect
      .poll(() =>
        [...document.querySelectorAll('[role="menuitem"]')].some(
          (i) => i.textContent?.trim() === "Present",
        ),
      )
      .toBe(true);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => app(el).getAttribute("data-view")).toBe("present");

    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => slideNumber(el)).toBe("2");
  });

  test("a control reached with Tab keeps focus when full screen answers", async () => {
    // Focus handed to the deck when full screen answered pulled the presenter back off the
    // control they had tabbed to, and the next Tab or Shift+Tab started from the slide (the
    // bar's first or last control, decision 75) instead of from that control.
    const fullscreen = holdFullscreen();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    // Focused by hand, so this test holds the late hand-over alone; the tests above hold
    // the deck's focus at Present.
    act(() => el.querySelector<HTMLElement>(".reveal")!.focus());
    await userEvent.keyboard("{Tab}");
    const control = document.activeElement;
    expect(control?.tagName).toBe("BUTTON");

    await fullscreen.grant();
    expect(document.activeElement).toBe(control);
  });
});

describe("leaving before full screen answers (decision 178)", () => {
  // With the keys live at once, a presenter can leave before full screen has answered. Exit
  // then found no full screen to leave, and when it came it held the editor full screen with
  // no Exit on screen.
  test("Exit on the slides: full screen arriving later is left at once", async () => {
    const fullscreen = holdFullscreen();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await userEvent.click(el.querySelector<HTMLElement>(".docwalk-exit")!);
    expect(app(el).getAttribute("data-view")).toBe("edit");

    await fullscreen.grant();
    await expect.poll(() => document.fullscreenElement).toBeNull();
    expect(app(el).getAttribute("data-view")).toBe("edit");
  });
});

describe("presenting the map (decision 154)", () => {
  const pane = () => document.querySelector<HTMLElement>(".docwalk-map-pane");
  const currentFrame = () =>
    document
      .querySelector<HTMLElement>('.docwalk-map-pane [data-map-frame][aria-current="true"]')
      ?.getAttribute("data-map-frame");
  const presentMapButton = () =>
    [...document.querySelectorAll<HTMLElement>(".docwalk-map-view button")].find(
      (b) => b.textContent === "Present the map",
    )!;

  async function openMap(el: HTMLElement) {
    await userEvent.click(
      [...el.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Map")!,
    );
    await expect
      .poll(() => pane()?.querySelector(".docwalk-map-layer")?.hasAttribute("data-placed"), {
        timeout: 20_000,
      })
      .toBe(true);
  }

  test("an arrow pressed before full screen answers walks the route", async () => {
    const fullscreen = holdFullscreen();
    const el = await mountApp();
    await openMap(el);
    const first = currentFrame();
    await userEvent.click(presentMapButton());

    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(currentFrame).not.toBe(first);

    await fullscreen.grant();
    expect(document.activeElement).toBe(pane());
  });

  test("Exit before full screen answers: full screen arriving later is left at once", async () => {
    const fullscreen = holdFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(presentMapButton());
    await userEvent.click(
      [...document.querySelectorAll<HTMLElement>(".docwalk-map-view button")].find(
        (b) => b.textContent === "Exit",
      )!,
    );
    await expect.poll(presentMapButton).toBeDefined();

    await fullscreen.grant();
    await expect.poll(() => document.fullscreenElement).toBeNull();
    expect(app(el).getAttribute("data-view")).toBe("map");
    expect(presentMapButton(), "windowed again").toBeDefined();
  });
});
