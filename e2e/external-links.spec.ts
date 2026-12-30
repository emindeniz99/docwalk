import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * A link to another site opens in a new tab (decision 245). In the same tab a
 * click in front of an audience replaced the talk and ended its full screen.
 */

const SITE = "https://site.example/";
const DOC = `# Talk\n\n## One\n\nSee [the guide](${SITE}guide) today.\n\n## Table\n\n| Where |\n| - |\n| [the table guide](${SITE}table) |\n\n## Two\n\nBeta.\n`;

test.beforeEach(async ({ context }) => {
  await context.route(`${SITE}**`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Elsewhere</title><p>Elsewhere" }),
  );
});

/** Clicks the link and returns the tab it opened, which must know nothing of this page. */
async function follow(page: Page, link: Locator, path: string) {
  const [opened] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
  await expect(opened).toHaveURL(`${SITE}${path}`);
  expect(await opened.evaluate(() => window.opener)).toBeNull();
  await opened.close();
}

const counter = (page: Page) => page.locator(".docwalk-preview-count strong");
const present = (page: Page) => page.locator(".reveal .slides > section.present");

test("a click on a slide's link opens a new tab and the talk stays where it was", async ({
  page,
}) => {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("2 / 4");
  const at = page.url();
  await follow(page, present(page).getByRole("link", { name: "the guide" }), "guide");
  await expect(counter(page)).toHaveText("2 / 4");
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
  expect(page.url()).toBe(at);
  // The clicker still turns the slide.
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("3 / 4");
});

test("the full screen a new tab takes does not end the talk", async ({ page }) => {
  // The browser leaves full screen as it switches to the new tab, and docwalk took that for the
  // presenter leaving: back in the talk's tab there was the editor. Firefox and WebKit leave it
  // here too; headless Chromium keeps it, so the test leaves it there.
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await page.keyboard.press("PageDown");
  const full = () => page.evaluate(() => document.fullscreenElement !== null);
  await expect.poll(full).toBe(true);
  await follow(page, present(page).getByRole("link", { name: "the guide" }), "guide");
  if (test.info().project.name === "chromium") await page.evaluate(() => document.exitFullscreen());
  await expect.poll(full).toBe(false);
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
  await expect(counter(page)).toHaveText("2 / 4");
  // After any other act, leaving full screen leaves the talk, as before.
  await page.keyboard.press("Escape");
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "edit");
});

test("a click that only loads a linked picture does not keep the talk when full screen ends", async ({
  page,
}) => {
  // The first click on a blocked badge loads it and opens no tab, yet it counted as one that did.
  await page.route("https://img.example/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="20"/>',
    }),
  );
  await ready(page, docLink(`## One\n\n[![build](https://img.example/b.svg)](${SITE}ci)\n`));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const full = () => page.evaluate(() => document.fullscreenElement !== null);
  await expect.poll(full).toBe(true);
  const badge = present(page).locator("img");
  await badge.click();
  await expect.poll(() => badge.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(90);
  expect(page.context().pages()).toHaveLength(1);
  // The browser keeps Escape for leaving full screen, so the page hears of the exit alone.
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "edit");
});

test("a link in a table opens from the slide and from the table's focus view", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.locator(".docwalk-outline-item").nth(2).click();
  const link = present(page).getByRole("link", { name: "the table guide" });
  await follow(page, link, "table");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await present(page).getByRole("columnheader", { name: "Where" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await follow(page, dialog.getByRole("link", { name: "the table guide" }), "table");
  await expect(dialog).toBeVisible();
});

test("the document view and the map open it in a new tab", async ({ page }) => {
  await ready(page, docLink(DOC));
  for (const [view, pane] of [
    ["Document", ".docwalk-document-pane"],
    ["Map", ".docwalk-map-pane"],
  ] as const) {
    await page.getByRole("radio", { name: view }).click();
    const link = page.locator(pane).getByRole("link", { name: "the guide" });
    await expect(link).toHaveAccessibleDescription("Opens in a new tab");
    await follow(page, link, "guide");
  }
});

test("a follow screen opens it in a new tab and stays with its presenter", async ({ context }) => {
  await fakeRelay(context);
  const presenter = await context.newPage();
  await ready(presenter, docLink(DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  await presenter.locator(".docwalk-outline-item").nth(1).click();

  const follower = await context.newPage();
  await ready(follower, followUrl);
  const guide = present(follower).getByRole("link", { name: "the guide" });
  await follow(follower, guide, "guide");
  await expect(guide).toBeVisible();
});

test("a slide with links has no accessibility violations", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.locator(".docwalk-outline-item").nth(1).click();
  await expect(present(page).getByRole("link", { name: "the guide" })).toHaveAccessibleDescription(
    "Opens in a new tab",
  );
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
});
