import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, replaceSource } from "./helpers";

/**
 * Advance on a timer (decision 251) in the built app: the link, the two places that set it,
 * the Pause button and what holds the count. `src/shell/autoAdvance.browser.test.ts` covers
 * the count itself. The page's clock is Playwright's, so a minute on a slide costs no time;
 * it also runs on by itself, so each check leaves ten seconds to spare.
 */

const DOC =
  "# Lobby\n\n```mermaid\nflowchart LR\n  a[Client] --> b[Gateway]\n```\n\n## Middle\n\nText.\n\n## Last\n\nBye.\n";

const counter = (page: Page) => page.locator(".docwalk-preview-count strong");
const param = (page: Page) => new URL(page.url()).searchParams.get("advance");
const pause = (page: Page) => page.getByRole("button", { name: "Pause advancing" });
const resume = (page: Page) => page.getByRole("button", { name: "Resume advancing" });
/** Moves the page's clock, firing every timer on the way. */
const wait = (page: Page, seconds: number) => page.clock.runFor(seconds * 1000);
/** The idle bar takes no pointer; a mouse move brings it back. */
async function showBar(page: Page) {
  await page.mouse.move(5, 200);
  await page.mouse.move(8, 202);
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-chrome", "shown");
}

async function open(page: Page, query = "") {
  await page.clock.install();
  await ready(page, `/${query}${docLink(DOC).slice(1)}`);
}

async function present(page: Page) {
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.locator(".docwalk-deck-pane .reveal")).toBeFocused();
}

test("the link's time turns the slides while presenting, not in the preview, and ends on the last slide", async ({
  page,
}) => {
  await open(page, "?advance=60");
  await expect(counter(page)).toHaveText("1 / 3");
  await wait(page, 130);
  await expect(counter(page)).toHaveText("1 / 3");

  await present(page);
  await wait(page, 50);
  await expect(counter(page)).toHaveText("1 / 3");
  await wait(page, 11);
  await expect(counter(page)).toHaveText("2 / 3");
  await wait(page, 61);
  await expect(counter(page)).toHaveText("3 / 3");
  await wait(page, 130);
  await expect(counter(page)).toHaveText("3 / 3");

  // A step back by hand counts again from the full minute.
  await page.keyboard.press("PageUp");
  await expect(counter(page)).toHaveText("2 / 3");
  await wait(page, 50);
  await expect(counter(page)).toHaveText("2 / 3");
  await wait(page, 11);
  await expect(counter(page)).toHaveText("3 / 3");
});

test("Pause holds the slides until Resume, a step by hand included, from the keyboard too", async ({
  page,
}) => {
  await open(page, "?advance=60");
  await present(page);
  const box = await pause(page).boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44 - 0.01);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44 - 0.01);
  // The bar steps aside; Tab from the slide lands on its first control, this one.
  await wait(page, 10);
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-chrome", "hidden");
  await page.locator(".docwalk-deck-pane .reveal").focus();
  await page.keyboard.press("Tab");
  await expect(pause(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(resume(page)).toBeFocused();

  await page.locator(".docwalk-deck-pane .reveal").focus();
  await wait(page, 130);
  await expect(counter(page)).toHaveText("1 / 3");
  await page.keyboard.press("PageDown");
  await wait(page, 130);
  await expect(counter(page)).toHaveText("2 / 3");

  await showBar(page);
  await resume(page).click();
  await page.locator(".docwalk-deck-pane .reveal").focus();
  await wait(page, 61);
  await expect(counter(page)).toHaveText("3 / 3");
});

test("the count waits behind a black screen, the overview, the whiteboard and a diagram's view", async ({
  page,
}) => {
  await open(page, "?advance=60");
  await present(page);
  const held = async (begin: () => Promise<void>, end: () => Promise<void>) => {
    await begin();
    await wait(page, 130);
    await expect(counter(page)).toHaveText("1 / 3");
    await end();
  };
  const key = (name: string) => () => page.keyboard.press(name);
  const black = page.locator(".reveal.paused");

  await held(
    async () => {
      await page.keyboard.press("b");
      await expect(black).toBeVisible();
    },
    async () => {
      await page.keyboard.press("b");
      await expect(black).toHaveCount(0);
    },
  );
  const overview = page.getByRole("dialog", { name: "Slide overview" });
  await held(async () => {
    await page.keyboard.press("o");
    await expect(overview).toBeVisible();
  }, key("Escape"));
  await expect(overview).toBeHidden();
  const board = page.locator(".docwalk-annotate[data-board]");
  await held(async () => {
    await page.keyboard.press("w");
    await expect(board).toHaveCount(1);
  }, key("w"));
  await expect(board).toHaveCount(0);
  // The board took up the pen, which would draw on the diagram rather than open it. Escape
  // puts it down.
  await page.keyboard.press("Escape");
  const view = page.locator(".docwalk-focus");
  await held(
    async () => {
      await page.locator(".reveal .slides > section.present .docwalk-diagram").click();
      await expect(view.locator("svg g.node")).toHaveCount(2);
      await page.keyboard.press("t");
      await expect(view.locator(".docwalk-tour-status")).toContainText("Client");
    },
    () => page.getByRole("button", { name: "Close" }).click(),
  );
  await expect(view).toHaveCount(0);

  // With all of it gone the slide has its minute again.
  await wait(page, 50);
  await expect(counter(page)).toHaveText("1 / 3");
  await wait(page, 11);
  await expect(counter(page)).toHaveText("2 / 3");
});

test("More actions and the palette set the time, the link keeps it, and another document too", async ({
  page,
}) => {
  // Without a #doc= fragment the document can be replaced by typing over it.
  await page.addInitScript((markdown) => {
    localStorage.setItem("docwalk.draft", JSON.stringify({ markdown, source: { kind: "paste" } }));
  }, DOC);
  await ready(page);
  expect(param(page)).toBeNull();
  const menu = async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    return page.getByRole("group", { name: "Advance slides" });
  };
  // A checked item's name ends in its mark.
  const choice = (name: string) =>
    page.getByRole("menuitemradio", { name: new RegExp(`^${name}( ✓)?$`) });

  const group = await menu();
  await expect(group.getByRole("menuitemradio")).toHaveText([
    "Off",
    "Every 10 s",
    "Every 20 s",
    "Every 30 s",
    "Every 60 s",
  ]);
  await expect(choice("Off")).toHaveAttribute("aria-checked", "true");
  await choice("Every 20 s").click();
  await page.keyboard.press("Escape");
  await expect.poll(() => param(page)).toBe("20");

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("searchbox").fill("advance");
  await page.getByRole("menuitem", { name: "Advance slides every 60 s" }).click();
  await expect.poll(() => param(page)).toBe("60");

  await replaceSource(page, "# Other\n\nText.\n");
  await expect.poll(() => param(page)).toBe("60");
  await page.reload();
  await ready(page, page.url());
  await menu();
  await expect(choice("Every 60 s")).toHaveAttribute("aria-checked", "true");
  await choice("Off").click();
  await page.keyboard.press("Escape");
  await expect.poll(() => param(page)).toBeNull();

  // With no time there is nothing to pause.
  await present(page);
  await expect(pause(page)).toHaveCount(0);
  await expect(resume(page)).toHaveCount(0);
});

test("a time the menu does not offer is shown as the one in use", async ({ page }) => {
  await open(page, "?advance=45");
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitemradio", { name: /^Every 45 s/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
