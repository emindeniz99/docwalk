import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { App } from "../App";
import { chooseLocale } from "../i18n/locale";
import { releaseDraft } from "../share/draft";
import { DRAFT_STORAGE_KEY } from "../share/types";
import { setSlideFade } from "./presentChrome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The fade between slides (decision 274). reveal.js changes the slide at once,
 * as before; the new slide then appears from a blank of its own colour. So
 * nothing that reads the deck waits for it, and the tests read what was
 * animated: which element, and for how long.
 */

const DOC =
  "# Fade checks\n\n## First point\n\nAlpha paragraph.\n\n## Second point\n\nBeta paragraph.\n\n## Third point\n\nGamma paragraph.\n";

let root: Root | null = null;
let animate: MockInstance<Element["animate"]>;
const startUrl = location.href;

beforeEach(async () => {
  await page.viewport(1280, 800);
  localStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ markdown: DOC, source: { kind: "paste" } }),
  );
  vi.spyOn(Element.prototype, "requestFullscreen").mockRejectedValue(new TypeError("refused"));
  animate = vi.spyOn(Element.prototype, "animate");
});

afterEach(() => {
  act(() => {
    chooseLocale("en");
    setSlideFade(false);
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
  await deckReady(container);
  return container;
}

const deckReady = (el: HTMLElement) =>
  expect
    .poll(() => el.querySelector(".docwalk-statusbar")?.textContent, { timeout: 30_000 })
    .toMatch(/4 (slides|slayt)/);
const slideNumber = (el: HTMLElement) =>
  el.querySelector(".docwalk-preview-count strong")?.textContent?.split(" / ")[0];
const presentButton = (el: HTMLElement) => el.querySelector<HTMLElement>(".docwalk-present")!;
const shown = (el: HTMLElement) =>
  el.querySelector(".reveal .slides > section.present .docwalk-slide");

async function press(el: HTMLElement, key: string, lands: string) {
  await userEvent.keyboard(`{${key}}`);
  await expect.poll(() => slideNumber(el)).toBe(lands);
}

/** The slides that faded in, in order, by their section. */
const faded = () =>
  animate.mock.contexts
    .filter((target) => (target as Element).matches(".docwalk-slide"))
    .map((target) => (target as Element).closest("section")?.getAttribute("data-docwalk-id"));

async function presentWithFade() {
  setSlideFade(true);
  const el = await mountApp();
  await userEvent.click(presentButton(el));
  return el;
}

/** The switch in More actions, which this opens. */
async function item(el: HTMLElement) {
  await userEvent.click(el.querySelector<HTMLElement>('[aria-label="More actions"]')!);
  return [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find(
    (i) => i.textContent === "Fade between slides when presenting",
  )!;
}

describe("the switch", () => {
  test("is in More actions, off, and this browser keeps it", async () => {
    const el = await mountApp();
    const before = location.href;
    const off = await item(el);
    expect(off.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(off);
    expect(localStorage.getItem("docwalk.slideFade")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect((await item(el)).getAttribute("aria-checked")).toBe("true");
    expect(location.href).toBe(before);
  });

  test("is in the palette, which works while presenting", async () => {
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await press(el, "ArrowRight", "2");
    expect(faded()).toEqual([]);
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Slide fade: on{Enter}");
    await expect.poll(() => localStorage.getItem("docwalk.slideFade")).toBe("true");
    await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull();
    await press(el, "ArrowRight", "3");
    expect(faded()).toEqual(["second-point"]);
  });
});

describe("while presenting", () => {
  test("off by default", async () => {
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await press(el, "ArrowRight", "2");
    expect(faded()).toEqual([]);
  });

  test("the new slide appears from a blank of its own colour in 200 ms", async () => {
    const el = await presentWithFade();
    // The presenter pressed Present; the slide has not moved.
    expect(faded()).toEqual([]);
    await press(el, "ArrowRight", "2");
    expect(faded()).toEqual(["first-point"]);
    const [keyframes, options] = animate.mock.calls.at(animate.mock.contexts.indexOf(shown(el)!))!;
    expect(keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(options).toMatchObject({ duration: 200, pseudoElement: "::before" });
    // Held at its start, the blank covers the slide; when it ends there is none.
    const animation = shown(el)!.animate(keyframes, options);
    animation.pause();
    animation.currentTime = 0;
    const veil = () => getComputedStyle(shown(el)!, "::before");
    expect(veil().opacity).toBe("1");
    expect(veil().backgroundColor).toBe("rgb(255, 255, 255)");
    expect(veil().position).toBe("absolute");
    for (const running of shown(el)!.getAnimations({ subtree: true })) running.finish();
    expect(veil().opacity).toBe("0");
  });

  test("a second press does not wait for the first fade, and no step is lost", async () => {
    const el = await presentWithFade();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await expect.poll(() => slideNumber(el)).toBe("3");
    expect(faded()).toEqual(["first-point", "second-point"]);
    await press(el, "ArrowLeft", "2");
    expect(faded()).toEqual(["first-point", "second-point", "first-point"]);
  });

  test("a rebuild that returns to the same slide does not fade", async () => {
    const el = await presentWithFade();
    await press(el, "ArrowRight", "2");
    await press(el, "ArrowRight", "3");
    const before = el.querySelector(".reveal");
    act(() => chooseLocale("tr"));
    await expect.poll(() => el.querySelector(".reveal")).not.toBe(before);
    await deckReady(el);
    await expect.poll(() => slideNumber(el)).toBe("3");
    expect(faded()).toEqual(["first-point", "second-point"]);
    await press(el, "ArrowRight", "4");
    expect(faded()).toEqual(["first-point", "second-point", "third-point"]);
  });

  test("the editor preview does not fade", async () => {
    setSlideFade(true);
    const el = await mountApp();
    el.querySelector<HTMLElement>(".reveal")!.focus();
    await press(el, "ArrowRight", "2");
    expect(faded()).toEqual([]);
  });

  test("with reduced motion the slide changes at once", async () => {
    const match = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((query) =>
      query === "(prefers-reduced-motion: reduce)"
        ? ({ ...match(query), matches: true } as MediaQueryList)
        : match(query),
    );
    const el = await presentWithFade();
    await press(el, "ArrowRight", "2");
    expect(faded()).toEqual([]);
  });

  test("pen marks arrive with their slide, not ahead of it", async () => {
    const el = await presentWithFade();
    await press(el, "ArrowRight", "2");
    const layers = animate.mock.contexts.filter((target) =>
      (target as Element).matches(".docwalk-annotate"),
    );
    expect(layers).toHaveLength(1);
  });
});
