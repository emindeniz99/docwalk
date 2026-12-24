import latin from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url";
import latinExt from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-ext-wght-normal.woff2?url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import fixture from "../../fixtures/ledger-redesign.md?raw";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { FONT_TIMEOUT_MS, settled, SLIDE_TYPE } from "./measure";
import { buildSlides } from "./slides";

/**
 * Pages are cut on measured heights, so the slides' fonts must be in before
 * anything is measured (rule 4, decision 211). reveal.js hides slides until it
 * starts, and a browser fetches a font only for text it lays out:
 * `document.fonts.ready` resolved with the fonts never asked for, and every
 * follower cut its pages in the fallback font.
 */

const TOKEN = "--dw-type-mono-family";
const html = document.documentElement;
let style: HTMLStyleElement;
// A family of its own per test: a face stays loaded for the life of the page.
let family = "";
let count = 0;

beforeEach(() => {
  family = `Slide Test ${++count}`;
  style = document.createElement("style");
  style.textContent = `
    @font-face { font-family: "${family}"; src: url("${latin}"); unicode-range: U+0-FF; }
    @font-face { font-family: "${family}"; src: url("${latinExt}"); unicode-range: U+100-17F; }`;
  document.head.append(style);
  html.style.setProperty(TOKEN, `"${family}", monospace`);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  html.style.removeProperty(TOKEN);
  style.remove();
  document.body.replaceChildren();
});

/** Slides as they stand while the deck builds: in the page and not laid out. */
function hiddenSlides(text: string): HTMLElement {
  const slides = document.createElement("div");
  slides.style.display = "none";
  slides.textContent = text;
  document.body.append(slides);
  return slides;
}

/** The status of the test family's Latin and Latin Extended files. */
const files = () =>
  [...document.fonts]
    .filter((face) => face.family.replaceAll('"', "") === family)
    .map((face) => face.status);

test("the fonts of slides that are not laid out yet are loaded when the wait ends", async () => {
  await settled(hiddenSlides("const base = 200;"));
  expect(files()).toEqual(["loaded", "unloaded"]);
});

test("a slide outside the page, as the presenter window builds them, gets its fonts too", async () => {
  const slide = document.createElement("section");
  slide.textContent = "const base = 200;";
  await settled(slide);
  expect(files()).toEqual(["loaded", "unloaded"]);
});

test("the text picks the files: Turkish letters bring Latin Extended", async () => {
  await settled(hiddenSlides("ölçüm değeri düşük"));
  expect(files()).toEqual(["loaded", "loaded"]);
});

test("a font that hangs holds the slides back once, and reports when it arrives", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const load = FontFaceSet.prototype.load;
  let answer = () => undefined as void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  vi.spyOn(document.fonts, "load").mockImplementation(async (font, text) => {
    if (font.includes(family)) await held;
    return load.call(document.fonts, font, text);
  });
  const late = vi.fn<() => void>();
  const again = vi.fn<() => void>();
  let done = false;
  const first = settled(hiddenSlides("one"), late).then(() => (done = true));
  await vi.advanceTimersByTimeAsync(FONT_TIMEOUT_MS - 1);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await first;

  // The presenter window waits slide by slide: the second does not cost another timeout.
  await settled(hiddenSlides("two"), again);
  expect(late).not.toHaveBeenCalled();

  answer();
  await expect.poll(() => late.mock.calls.length).toBe(1);
  expect(files()[0]).toBe("loaded");
});

test("a font that fails leaves the fallback and asks for no rebuild", async () => {
  style.textContent = `@font-face { font-family: "${family}"; src: url("data:font/woff2,none"); }`;
  const late = vi.fn<() => void>();
  await settled(hiddenSlides("one"), late);
  expect(files()).toEqual(["error"]);
  expect(late).not.toHaveBeenCalled();
});

test("the levels it loads name every font family that a slide's text is set in", () => {
  // A type level given a font of its own in DESIGN.md must be loaded too.
  const slides = hiddenSlides("");
  slides.append(...buildSlides(sectionize(parseMarkdown(fixture))));
  html.style.removeProperty(TOKEN);
  const type = getComputedStyle(html);
  const first = (stack: string) => stack.split(",")[0]!.trim().replaceAll('"', "");
  const loads = SLIDE_TYPE.map((level) =>
    first(type.getPropertyValue(`--dw-type-${level}-family`)),
  );
  const used = new Set(
    [...slides.querySelectorAll(".docwalk-slide *")]
      .filter((el) => [...el.childNodes].some((node) => node instanceof Text && node.data.trim()))
      .map((el) => first(getComputedStyle(el).fontFamily)),
  );
  expect([...used].toSorted()).toEqual(loads.toSorted());
});
