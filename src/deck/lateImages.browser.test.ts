import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { FONT_TIMEOUT_MS, imagesInTime, releaseImageSizes, settled } from "./measure";

/**
 * What a build does with an image that does not answer (decision 223). The
 * built app is tested in `e2e/image-wait.spec.ts`; here is what a second build
 * of the same text knows, which is what keeps a slow host from a loop.
 */

let count = 0;
let address = "";
/** Images whose `decode()` the test answers, in the order they asked. */
let asked: { img: HTMLImageElement; come: () => void; fail: () => void }[] = [];

/** The test server answers these addresses at once; the page must not hear it. */
const unheard = (event: Event) => {
  if (event.target instanceof HTMLImageElement) event.stopImmediatePropagation();
};

beforeEach(() => {
  for (const type of ["load", "error"]) window.addEventListener(type, unheard, true);
  address = `/held-${++count}.png`;
  asked = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    return new Promise<void>((come, reject) => {
      asked.push({ img: this, come, fail: () => reject(new Error("no image")) });
    });
  });
});

afterEach(() => {
  for (const type of ["load", "error"]) window.removeEventListener(type, unheard, true);
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function slide(html = `<p><img alt="Chart" src="${address}"></p>`): HTMLElement {
  const el = document.createElement("section");
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

/** Builds with the image held and lets its time run out. */
async function giveUp(el: HTMLElement, onLate: () => void) {
  let done = false;
  const wait = settled(el, onLate).then(() => (done = true));
  await vi.advanceTimersByTimeAsync(FONT_TIMEOUT_MS - 1);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await wait;
}

const framed = (el: HTMLElement) => el.querySelectorAll(".docwalk-loading-frame > img").length;

test("a second build waits no more, and has the size once the image has come", async () => {
  const late = vi.fn<() => void>();
  await giveUp(slide(), late);

  // An edit while the image is still away: no new five seconds, and the frame again.
  const edited = slide();
  await settled(edited, late);
  expect(framed(edited)).toBe(1);

  for (const { come } of asked) come();
  await expect.poll(() => late.mock.calls.length).toBe(2);

  // The build this asks for. Its own copy of the image has not answered yet either.
  const again = vi.fn<() => void>();
  const rebuilt = slide();
  await settled(rebuilt, again);
  const img = rebuilt.querySelector("img")!;
  expect(framed(rebuilt)).toBe(0);
  expect([img.getAttribute("width"), img.getAttribute("height")]).toEqual(["200", "400"]);
  releaseImageSizes([rebuilt]);
  expect(img.outerHTML).toBe(`<img alt="Chart" src="${address}">`);
  for (const { come } of asked) come();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(again, "that is one build for this image, not one after the other").not.toHaveBeenCalled();
});

test("an image that fails late asks for no build", async () => {
  const late = vi.fn<() => void>();
  await giveUp(slide(), late);
  for (const { fail } of asked) fail();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(late).not.toHaveBeenCalled();
});

test("images that were asked for early cost their time once, not slide by slide", async () => {
  const slides = [1, 2, 3].map((n) => slide(`<img alt="" src="/held-${count}-${n}.png">`));
  // As the presenter window does before its first slide.
  for (const el of slides) void imagesInTime(el);
  let done = 0;
  const all = (async () => {
    for (const el of slides) {
      await settled(el);
      done++;
    }
  })();
  await vi.advanceTimersByTimeAsync(FONT_TIMEOUT_MS + 100);
  await all;
  expect(done).toBe(3);
});

test("a <picture> goes into the frame whole, so its source still counts", async () => {
  const el = slide(`<picture><source srcset="${address}"><img alt="Chart" src="/x.png"></picture>`);
  await giveUp(el, () => undefined);
  expect(el.querySelector(".docwalk-loading-frame > picture > img")).not.toBeNull();
});
