import { expect, test, type Page } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * A writer copies from another tab and a presenter shows a demo in one. Coming
 * back, focus has to be where it was: reveal.js moved it to <body> on every
 * return, so typing went nowhere (single letters are shortcuts there) and the
 * clicker did nothing.
 */

const DOC = "# Talk\n\n## One\n\nAlpha.\n\n## Two\n\nBeta.\n";

/** What the browser fires on a return to the tab. Playwright keeps every page visible, so its tabs never do. */
const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test("the editor keeps its caret when the writer comes back to the tab", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.locator(".cm-line", { hasText: "Beta." }).click();
  await page.keyboard.press("End");
  await comeBack(page);
  await page.keyboard.type(" More.");
  await expect(page.locator(".cm-content")).toContainText("Beta. More.");
});

test("the deck keeps focus when the presenter comes back to the tab", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await comeBack(page);
  await expect(page.locator(".reveal")).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(page.locator(".docwalk-preview-count strong")).toHaveText("2 / 3");
});
