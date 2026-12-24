import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready, SHORT_DOC } from "./helpers";

/**
 * The slide tone (decision 209) in the built app, with each engine's own Web
 * Audio nodes: the pitches, and which pages play. Two things are stood in for.
 * Every context reports itself running, because Firefox never starts one on a
 * machine without a sound card, such as a CI runner. And a page's right to
 * play (`navigator.userActivation`) comes from the clicks and keys the test
 * sends, because Playwright's own `evaluate` counts as a click. So these tests
 * do not show that anyone heard a tone. What a tone looks like as samples, and
 * when the app stays silent, is in src/shell/slideTone.browser.test.ts.
 */

const TONE_KEY = "docwalk.slideTone";
const current = (page: Page) => page.locator(".reveal .slides > section.present");
const slideId = (page: Page, id: string) =>
  expect(current(page)).toHaveAttribute("data-docwalk-id", id);

/** Turns the switch on in this browser and records the pitch of every tone, on every page. */
async function recordTones(context: BrowserContext) {
  await context.addInitScript((key) => {
    localStorage.setItem(key, "true");
    const heard: number[] = [];
    Object.assign(window, { heard });
    Object.defineProperty(BaseAudioContext.prototype, "state", { get: () => "running" });
    let hasBeenActive = false;
    for (const type of ["pointerdown", "keydown"])
      addEventListener(type, () => (hasBeenActive = true), true);
    Object.defineProperty(Navigator.prototype, "userActivation", {
      get: () => ({ hasBeenActive, isActive: hasBeenActive }),
    });
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, ...args) {
      heard.push(Math.round(this.frequency.value));
      start.apply(this, args);
    };
  }, TONE_KEY);
}

const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: number[] }).heard);

test("each slide change while presenting sounds, higher towards the end", async ({
  context,
  page,
}) => {
  await recordTones(context);
  await ready(page, docLink(SHORT_DOC));
  await page.getByRole("button", { name: "Present" }).click();
  await page.keyboard.press("ArrowRight");
  await slideId(page, "first-point");
  await expect.poll(() => heard(page)).toEqual([523]);
  await page.keyboard.press("PageDown");
  await slideId(page, "second-point");
  await expect.poll(() => heard(page)).toEqual([523, 1047]);
  await page.keyboard.press("Home");
  await expect.poll(() => heard(page)).toEqual([523, 1047, 262]);
});

test("a follow screen is silent until somebody touches it, and for the map", async ({
  context,
}) => {
  await recordTones(context);
  await fakeRelay(context);
  const presenter = await context.newPage();
  await ready(presenter, docLink(SHORT_DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const url = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  const follower = await context.newPage();
  await ready(follower, url);

  const outline = (name: string) =>
    presenter.locator(".docwalk-outline-item").filter({ hasText: name }).click();
  await outline("First point");
  await slideId(follower, "first-point");
  expect(await heard(follower)).toEqual([]);

  // A browser plays nothing on a page nobody touched; after a click it may.
  await follower.mouse.click(400, 300);
  await outline("Second point");
  await slideId(follower, "second-point");
  await expect.poll(() => heard(follower)).toEqual([1047]);

  // The presenter's map: the hidden deck follows along, with no slide change to report.
  await presenter.getByRole("radio", { name: "Map" }).click();
  await expect(follower.locator(".docwalk-follow-map")).toBeVisible();
  await outline("First point");
  await slideId(follower, "first-point");
  expect(await heard(follower)).toHaveLength(1);
  // The presenter's own page never presented slides, so it made no sound at all.
  expect(await heard(presenter)).toEqual([]);
});
