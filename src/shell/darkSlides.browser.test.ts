import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { App } from "../App";
import { chooseLocale } from "../i18n/locale";
import { releaseDraft } from "../share/draft";
import { DRAFT_STORAGE_KEY } from "../share/types";
import { setDarkSlides } from "./presentChrome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Dark slides (decision 273): a presenter in a dim room switches the slides
 * to light text on black. The white slide stays the only design, so the
 * switch must reach what the room sees and nothing the author works in. What
 * the pixels look like, and a follow screen, are in e2e/stage.spec.ts.
 */

const DOC =
  "# Dim room\n\n## First point\n\n![Photo](/icons/icon-192.png)\n\n## Second point\n\n```js\nconst lights = false;\n```\n";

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
    chooseLocale("en");
    setDarkSlides(false);
    root?.unmount();
  });
  root = null;
  vi.restoreAllMocks();
  history.replaceState(null, "", startUrl);
  document.body.replaceChildren();
  localStorage.clear();
  releaseDraft();
});

async function mountApp(query = "") {
  if (query) history.replaceState(null, "", query);
  const container = document.createElement("div");
  container.style.height = "800px";
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(App)));
  await expect
    .poll(() => container.querySelector(".docwalk-statusbar")?.textContent, { timeout: 30_000 })
    .toMatch(/3 slides/);
  return container;
}

/** The filter over the first slide, "none" where there is none. */
const filterOver = (element: Element | null) =>
  element ? getComputedStyle(element, "::after").backdropFilter : "no element";
const deckSlide = (el: HTMLElement) => el.querySelector(".docwalk-deck-host .docwalk-slide");
const DARK = "invert(1) hue-rotate(180deg)";

async function present(el: HTMLElement) {
  await userEvent.click(el.querySelector<HTMLElement>(".docwalk-present")!);
  await expect.poll(() => el.querySelector(".docwalk-app[data-view=present]")).not.toBeNull();
}

/** The switch in More actions, which this opens. */
async function item(el: HTMLElement) {
  await userEvent.click(el.querySelector<HTMLElement>('[aria-label="More actions"]')!);
  return [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find(
    (i) => i.textContent === "Dark slides when presenting",
  )!;
}

describe("the switch", () => {
  test("is in More actions, off, and this browser keeps it", async () => {
    const el = await mountApp();
    const before = location.href;
    const off = await item(el);
    expect(off.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(off);
    expect(localStorage.getItem("docwalk.darkSlides")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect((await item(el)).getAttribute("aria-checked")).toBe("true");
    // Never in the link: it is this browser's, not the document's (rule 1).
    expect(location.href).toBe(before);
  });

  test("is in the palette, which works while presenting", async () => {
    const el = await mountApp();
    await present(el);
    expect(filterOver(deckSlide(el))).toBe("none");
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Dark slides: on{Enter}");
    await expect.poll(() => localStorage.getItem("docwalk.darkSlides")).toBe("true");
    await expect.poll(() => filterOver(deckSlide(el))).toBe(DARK);
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Dark slides: off{Enter}");
    await expect.poll(() => filterOver(deckSlide(el))).toBe("none");
  });
});

describe("what goes dark", () => {
  beforeEach(() => setDarkSlides(true));

  test("presented slides, and not the preview the author works in", async () => {
    const el = await mountApp();
    expect(filterOver(deckSlide(el))).toBe("none");
    await present(el);
    expect(filterOver(deckSlide(el))).toBe(DARK);
    // The picture lies above the filter, so its colours are its own, on the ground it has on a
    // white slide: a drawing with a clear ground keeps its black lines.
    const picture = el.querySelector(".docwalk-deck-host .docwalk-slide img")!;
    expect(getComputedStyle(picture).zIndex).toBe("2");
    expect(getComputedStyle(picture).backgroundColor).toBe("rgb(255, 255, 255)");
    // The pen's layer is filtered with the slide: ink would not show on black.
    const marks = el.querySelector(".docwalk-deck-host .docwalk-annotate")!;
    expect(getComputedStyle(marks).filter).toBe(DARK);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => filterOver(deckSlide(el))).toBe("none");
    expect(getComputedStyle(marks).filter).toBe("none");
  });

  test("the bar stays as it is, and so does the deck: the switch rebuilds nothing", async () => {
    setDarkSlides(false);
    const el = await mountApp();
    await present(el);
    const slide = deckSlide(el)!;
    const bar = el.querySelector(".docwalk-preview-head")!;
    const barColour = getComputedStyle(bar).backgroundColor;
    const box = slide.querySelector(".docwalk-slide-body")!.getBoundingClientRect();
    act(() => setDarkSlides(true));
    await expect.poll(() => filterOver(slide)).toBe(DARK);
    expect(deckSlide(el)).toBe(slide);
    expect(slide.querySelector(".docwalk-slide-body")!.getBoundingClientRect()).toEqual(box);
    expect(getComputedStyle(bar).filter).toBe("none");
    expect(getComputedStyle(bar).backgroundColor).toBe(barColour);
  });

  test("the overview's thumbnails stay white", async () => {
    const el = await mountApp();
    await present(el);
    await userEvent.keyboard("o");
    await expect.poll(() => document.querySelector(".docwalk-overview-canvas")).not.toBeNull();
    expect(filterOver(document.querySelector(".docwalk-overview-canvas .docwalk-slide"))).toBe(
      "none",
    );
  });

  test("the presented map, and not the map someone reads", async () => {
    const el = await mountApp("?view=map");
    const frame = () => el.querySelector(".docwalk-map-frame");
    await expect.poll(frame).not.toBeNull();
    expect(filterOver(frame())).toBe("none");
    await userEvent.click(el.querySelector<HTMLElement>(".docwalk-map-present")!);
    await expect.poll(() => filterOver(frame())).toBe(DARK);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => filterOver(frame())).toBe("none");
  });

  test("a focus view opened while presenting, but not one opened from the preview", async () => {
    const el = await mountApp();
    await present(el);
    await userEvent.keyboard("{End}");
    const code = () => el.querySelector<HTMLElement>(".reveal section.present pre");
    await expect.poll(code).not.toBeNull();
    await userEvent.click(code()!);
    await expect.poll(() => document.querySelector(".docwalk-focus")).not.toBeNull();
    expect(filterOver(document.querySelector(".docwalk-focus"))).toBe(DARK);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector(".docwalk-focus")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => filterOver(deckSlide(el))).toBe("none");
    await userEvent.click(code()!);
    await expect.poll(() => document.querySelector(".docwalk-focus")).not.toBeNull();
    expect(filterOver(document.querySelector(".docwalk-focus"))).toBe("none");
  });
});
