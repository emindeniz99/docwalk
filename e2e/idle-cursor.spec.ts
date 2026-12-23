import { expect, test, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready, SHORT_DOC } from "./helpers";

/**
 * The idle cursor (decision 210) with the built stylesheet and a real mouse,
 * on each engine: the rule has to win over the map's own styles, which load
 * later, and over the cursors of links and diagrams. The page cannot see the
 * drawn cursor, so the tests read what the element under the mouse asks for.
 * When it stays is in src/shell/idleCursor.browser.test.ts.
 */

const HIDE_TIMEOUT = 10_000;
const DOC = "# Cursor\n\n```mermaid\nflowchart LR\n  a --> b\n```\n\n## Second\n\nText.\n";

/** The cursor at a point of the page, from the element the mouse is over. */
const cursorAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      const el = document.elementFromPoint(px!, py!);
      return el ? getComputedStyle(el).cursor : null;
    },
    [x, y] as const,
  );

/** The middle of an element. */
async function middle(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The mouse rests on `selector`: its cursor goes after the idle time, and a move brings it back. */
async function goesAndComesBack(page: Page, selector: string, shown: string) {
  const { x, y } = await middle(page, selector);
  await page.mouse.move(x - 5, y);
  await page.mouse.move(x, y);
  expect(await cursorAt(page, x, y)).toBe(shown);
  await expect.poll(() => cursorAt(page, x, y), { timeout: HIDE_TIMEOUT }).toBe("none");
  await page.mouse.move(x + 5, y);
  await expect.poll(() => cursorAt(page, x + 5, y)).toBe(shown);
}

test("over a diagram on a presented slide, and on the presented map", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present" }).click();
  await goesAndComesBack(page, ".reveal section.present .docwalk-diagram svg", "zoom-in");
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "Map" }).click();
  await page.getByRole("button", { name: "Present the map" }).click();
  await goesAndComesBack(page, ".docwalk-map-pane .docwalk-diagram svg", "zoom-in");
});

test("on a follow screen, which nobody drives", async ({ context }) => {
  await fakeRelay(context);
  const presenter = await context.newPage();
  await ready(presenter, docLink(SHORT_DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const url = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  const follower = await context.newPage();
  await ready(follower, url);
  await goesAndComesBack(follower, ".reveal section.present .docwalk-slide", "auto");
});
