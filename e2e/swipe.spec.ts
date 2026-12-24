import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * Swiping through a talk on a phone. The touches go in through Chromium's own
 * input pipeline: synthetic PointerEvents skip `touch-action`, and so said that
 * swipes worked while the browser cancelled every one that began on the slide.
 */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
test.skip(({ browserName }) => browserName !== "chromium", "Touch input needs Chromium's CDP");

const LONG = "x".repeat(140);
const DOC = [
  "# Talk\n\nIntro text.",
  "## Diagram\n\n```mermaid\nflowchart LR\n  A[a] --> B[b] --> C[c] --> D[d]\n```",
  "## Short code\n\n```js\nconst answer = 42;\n```",
  `## Long code\n\nText above it.\n\n\`\`\`js\nconst s = "${LONG}";\n\`\`\``,
  `## Wide table\n\n| Key | Value |\n|---|---|\n| a | \`${LONG}\` |`,
  "## Last\n\nOmega.",
].join("\n\n");

const counter = (page: Page) => page.locator(".docwalk-preview-count strong");
const slide = (page: Page) => page.locator(".reveal .slides > section.present");

/** Drags one finger from `from` by (`dx`, `dy`). */
async function drag(cdp: CDPSession, from: { x: number; y: number }, dx: number, dy: number) {
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
  await touch("touchStart", from);
  for (let i = 1; i <= 10; i++)
    await touch("touchMove", { x: from.x + (dx * i) / 10, y: from.y + (dy * i) / 10 });
  await touch("touchEnd");
}

/** A swipe to the left at the height of the middle of `target`. */
async function swipeOver(cdp: CDPSession, target: Locator) {
  const box = (await target.boundingBox())!;
  await drag(cdp, { x: 330, y: box.y + box.height / 2 }, -270, 0);
}

async function presentFrom(page: Page, n: number) {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  for (let i = 2; i <= n; i++) await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText(`${n} / 6`);
  return page.context().newCDPSession(page);
}

test("a swipe over a slide's text, diagram or code turns the slide", async ({ page }) => {
  const cdp = await presentFrom(page, 1);
  await swipeOver(cdp, slide(page).locator(".docwalk-slide-body"));
  await expect(counter(page)).toHaveText("2 / 6");
  await swipeOver(cdp, slide(page).locator(".docwalk-diagram"));
  await expect(counter(page)).toHaveText("3 / 6");
  await swipeOver(cdp, slide(page).locator("pre"));
  await expect(counter(page)).toHaveText("4 / 6");
  // The text beside a line too long for the slide turns it too.
  await swipeOver(cdp, slide(page).getByText("Text above it."));
  await expect(counter(page)).toHaveText("5 / 6");
  // A swipe is no tap: nothing opened full screen on the way.
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a swipe over what is too wide for the slide scrolls it instead", async ({ page }) => {
  // The note under such a slide says "Scroll inside the slide", and a phone has no other way.
  const cdp = await presentFrom(page, 4);
  const code = slide(page).locator("pre");
  await swipeOver(cdp, code);
  await expect.poll(() => code.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(counter(page)).toHaveText("4 / 6");

  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("5 / 6");
  const body = slide(page).locator(".docwalk-slide-body");
  await swipeOver(cdp, slide(page).locator("tbody"));
  await expect.poll(() => body.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(counter(page)).toHaveText("5 / 6");
  // The stage beside the slide still turns it.
  await drag(cdp, { x: 330, y: 780 }, -270, 0);
  await expect(counter(page)).toHaveText("6 / 6");
});

test("a swipe that starts on the slide's arrow turns one slide", async ({ page }) => {
  // The arrow took the touch for a press and the swipe counted as well: a thumb at the corner
  // skipped a slide.
  const cdp = await presentFrom(page, 1);
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-chrome", "shown");
  const arrow = (await page.locator(".reveal .controls .navigate-right").boundingBox())!;
  await drag(cdp, { x: arrow.x + arrow.width / 2, y: arrow.y + arrow.height / 2 }, -200, 0);
  await page.waitForTimeout(300);
  await expect(counter(page)).toHaveText("2 / 6");
});

test("with the pen, the highlighter or the laser a finger draws and turns nothing", async ({
  page,
}) => {
  const cdp = await presentFrom(page, 1);
  await expect(page.getByRole("radio", { name: "Pen" })).toBeEnabled();
  for (const [key, tool] of [
    ["p", "pen"],
    ["h", "highlighter"],
    ["l", "laser"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(".docwalk-annotate")).toHaveAttribute("data-mode", tool);
    await swipeOver(cdp, slide(page).locator(".docwalk-slide-body"));
    await expect(counter(page)).toHaveText("1 / 6");
  }
  // The pen and the highlighter left a stroke each.
  await expect(page.locator('.docwalk-annotate-draw[data-active="true"] path')).toHaveCount(2);
});

test("the full-screen view and the map keep their own gestures", async ({ page }) => {
  // The view's sheet of code wears the slide's class, and the map's frames hold slide bodies.
  const cdp = await presentFrom(page, 4);
  await slide(page).locator("pre").tap();
  const stage = page.locator(".docwalk-focus-stage");
  await expect(stage).toBeVisible();
  await swipeOver(cdp, stage);
  await expect.poll(() => stage.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("radio", { name: "Map" }).tap();
  const inFrames = page.locator(
    ".docwalk-map-pane :is(.docwalk-slide-body, .docwalk-diagram, pre)",
  );
  await expect(page.locator(".docwalk-map-pane .docwalk-diagram svg").first()).toBeAttached();
  const actions = await inFrames.evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).touchAction),
  );
  expect(new Set(actions)).toEqual(new Set(["none"]));
});

test("a swipe leaves a follower on the presenter's slide", async ({ context }) => {
  // A follow screen has no navigation of its own (decisions 113 and 233).
  await fakeRelay(context);
  const presenter = await context.newPage();
  await ready(presenter, docLink("# Talk\n\nIntro.\n\n## One\n\nAlpha.\n\n## Two\n\nBeta.\n"));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();

  const follower = await context.newPage();
  await ready(follower, followUrl);
  await expect(counter(follower)).toHaveText("1 / 3");
  const cdp = await context.newCDPSession(follower);
  await swipeOver(cdp, slide(follower).locator(".docwalk-slide-body"));
  await follower.waitForTimeout(300);
  await expect(counter(follower)).toHaveText("1 / 3");
  // Nor beside the slide, which on an upright phone is most of the screen.
  await drag(cdp, { x: 330, y: 780 }, -270, 0);
  await follower.waitForTimeout(300);
  await expect(counter(follower)).toHaveText("1 / 3");
});

test("with the loop on, a swipe on the last slide shows the first, and one back from there does nothing (decision 241)", async ({
  page,
}) => {
  await ready(page, `/?loop=on${docLink(DOC).slice(1)}`);
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await page.keyboard.press("End");
  await expect(counter(page)).toHaveText("6 / 6");
  const cdp = await page.context().newCDPSession(page);
  await swipeOver(cdp, slide(page).locator(".docwalk-slide-body"));
  await expect(counter(page)).toHaveText("1 / 6");
  const box = (await slide(page).locator(".docwalk-slide-body").boundingBox())!;
  await drag(cdp, { x: 60, y: box.y + box.height / 2 }, 270, 0);
  await swipeOver(cdp, slide(page).locator(".docwalk-slide-body"));
  await expect(counter(page)).toHaveText("2 / 6");
});
