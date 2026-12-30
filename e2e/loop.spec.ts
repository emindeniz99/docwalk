import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * Loop the deck (decision 241) in the built app. `src/deck/loop.browser.test.ts` covers
 * reveal.js itself; these cover what stands around the deck: the switch and the link, the
 * counter and the address, the windows and phones that drive or follow a talk, and the views
 * that keep their keys on the last slide.
 */

const DOC =
  "# Lobby\n\nHello.\n\n## Middle\n\nText.\n\n## Last\n\n```mermaid\nflowchart LR\n  a[Client] --> b[Gateway]\n```\n";

const counter = (page: Page) => page.locator(".docwalk-preview-count strong");
const loopItem = (page: Page) => page.getByRole("menuitemcheckbox", { name: /^Loop the deck/ });
const loopParam = (page: Page) => new URL(page.url()).searchParams.get("loop");

const open = (page: Page, query = "") => ready(page, `/${query}${docLink(DOC).slice(1)}`);

async function toggleLoop(page: Page) {
  await page.getByRole("button", { name: "More actions" }).click();
  await loopItem(page).click();
  await page.keyboard.press("Escape");
}

/** Presents and goes to the last slide. */
async function presentLast(page: Page) {
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.locator(".docwalk-deck-pane .reveal")).toBeFocused();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("3 / 3");
}

async function openRoom(context: BrowserContext, page: Page) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = page.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const remoteUrl = await dialog.getByRole("textbox", { name: "Phone remote link" }).inputValue();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  const follower = await context.newPage();
  await ready(follower, followUrl);
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(remoteUrl);
  await expect(phone.getByRole("status").getByText("Connected")).toBeVisible();
  return { follower, phone };
}

test("a talk ends on its last slide until the loop is switched on, and the link keeps the switch", async ({
  page,
}) => {
  // Without a #doc= fragment the hash can hold the slide's address.
  await page.addInitScript((markdown) => {
    localStorage.setItem("docwalk.draft", JSON.stringify({ markdown, source: { kind: "paste" } }));
  }, DOC);
  await ready(page);
  await presentLast(page);
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("3 / 3");
  expect(loopParam(page)).toBeNull();
  await page.getByRole("button", { name: /^Exit/ }).click();

  await toggleLoop(page);
  expect(loopParam(page)).toBe("on");
  // The lobby's computer opens the copied address.
  await page.reload();
  await ready(page, page.url());
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(loopItem(page)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("option", { name: /^Lobby/ }).click();
  await presentLast(page);
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("1 / 3");
  await expect(page.locator(".docwalk-preview-address")).toHaveText("lobby/1");
  await expect.poll(() => new URL(page.url()).hash).toBe("#lobby/1");
  // Back from the first slide stays there.
  await page.keyboard.press("PageUp");
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("2 / 3");

  // The slide overview opens on the slide the talk is on after a wrap.
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("1 / 3");
  await page.keyboard.press("o");
  const overview = page.getByRole("dialog", { name: "Slide overview" });
  await expect(overview.locator("[data-current]")).toHaveCount(1);
  await expect(overview.locator("[data-current]")).toContainText("Lobby");
});

test("the palette switches the loop during the talk, on the last slide too", async ({ page }) => {
  await open(page);
  await presentLast(page);
  for (const [command, next] of [
    ["Loop the deck: on", "1 / 3"],
    ["Loop the deck: off", "3 / 3"],
  ] as const) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("searchbox").fill("loop");
    await page.getByRole("menuitem", { name: command }).click();
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeHidden();
    await page.keyboard.press("PageDown");
    await expect(counter(page)).toHaveText(next);
    if (next !== "1 / 3") continue;
    await page.keyboard.press("PageDown");
    await page.keyboard.press("PageDown");
    await expect(counter(page)).toHaveText("3 / 3");
  }
  expect(loopParam(page)).toBeNull();
});

test("a diagram's view and its tour keep their keys on the last slide, so the deck does not start over behind them", async ({
  page,
}) => {
  await open(page, "?loop=on");
  await presentLast(page);
  await page.locator(".reveal .slides > section.present .docwalk-diagram").click();
  const view = page.locator(".docwalk-focus");
  await expect(view.locator("svg g.node")).toHaveCount(2);
  await page.keyboard.press("t");
  await expect(view.locator(".docwalk-tour-status")).toContainText("Client");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(view.locator(".docwalk-tour-status")).toContainText("Gateway");
  await expect(counter(page)).toHaveText("3 / 3");
  await page.getByRole("button", { name: "Close" }).click();
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("1 / 3");
});

test("a phone takes the talk round, the follower goes with it, and a black screen stays black", async ({
  context,
  page,
}) => {
  test.setTimeout(90_000);
  await fakeRelay(context);
  await open(page, "?loop=on");
  const { follower, phone } = await openRoom(context, page);
  await presentLast(page);
  await expect(counter(follower)).toHaveText("3 / 3");
  await page.keyboard.press("b");
  const black = page.locator(".reveal.paused");
  await expect(black).toHaveCount(1);

  await phone.getByRole("button", { name: "Next" }).click();
  await expect(counter(page)).toHaveText("1 / 3");
  await expect(counter(follower)).toHaveText("1 / 3");
  await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Lobby");
  await expect(phone.getByText("1 / 3")).toBeVisible();
  await expect(black).toHaveCount(1);

  // Back from the first slide moves nobody; the next step says that the answer has come.
  await phone.getByRole("button", { name: "Previous" }).click();
  await phone.getByRole("button", { name: "Next" }).click();
  await expect(counter(page)).toHaveText("2 / 3");
  await expect(counter(follower)).toHaveText("2 / 3");
});

test("the presenter window offers the first slide after the last once the loop is on", async ({
  context,
  page,
}) => {
  test.setTimeout(90_000);
  await open(page);
  await page.getByRole("option", { name: /^Last/ }).click();
  await expect(counter(page)).toHaveText("3 / 3");
  const popup = context.waitForEvent("page");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("searchbox").fill("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  const next = presenter.getByRole("button", { name: "Next slide" });
  const upNext = presenter.locator(".docwalk-presenter-next .docwalk-presenter-title");
  await expect(upNext).toHaveText("End of the deck", { timeout: 30_000 });
  await expect(next).toBeDisabled();

  await toggleLoop(page);
  await expect(upNext).toHaveText("Lobby");
  await next.click();
  await expect(counter(page)).toHaveText("1 / 3");
  await expect(presenter.getByLabel("Slide position")).toHaveText("1 / 3");
  await expect(presenter.getByRole("button", { name: "Previous slide" })).toBeDisabled();
});
