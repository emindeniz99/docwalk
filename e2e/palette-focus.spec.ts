import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, SHORT_DOC } from "./helpers";

/**
 * "Show map" and "Show document" from the command palette leave the reader on the keyboard, with
 * no header button under the focus: the view's pane takes it, so the arrow keys work at once. The
 * map's code is a lazy part, so the pane may come long after the palette has closed, and by then
 * the reader may be doing something else.
 */

const MAP_CHUNK = /\/assets\/MapView-[^/]+\.js$/;
/** Longer than the window, so a focused document pane has somewhere to scroll. */
const LONG_DOC = `# Long\n\n${"## Part\n\nWords and more words.\n\n".repeat(30)}`;

const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });
const mapRegion = (page: Page) => page.getByRole("region", { name: "Map", exact: true });
const mapStatus = (page: Page) => page.locator(".docwalk-map-status");
const documentPane = (page: Page) => page.getByRole("region", { name: "Document", exact: true });

/** Runs a command from the keyboard, as a reader who has no mouse would. */
async function run(page: Page, command: string) {
  await expect(palette(page)).toBeVisible();
  await palette(page).getByRole("searchbox").fill(command);
  await expect(palette(page).getByRole("menuitem", { name: command })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
}

async function choose(page: Page, command: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await run(page, command);
}

/** Holds the map's code back until the returned function is called. */
async function holdMapCode(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let asked = false;
  await page.route(MAP_CHUNK, async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  return async () => {
    await expect.poll(() => asked, { message: "the map's code was asked for" }).toBe(true);
    release();
  };
}

test("after Show map, the arrow keys walk the map", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  await choose(page, "Show map");
  await expect(mapRegion(page)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(mapStatus(page)).toContainText("2 of 3");
});

test("after Show document, the arrow keys scroll the document", async ({ page }) => {
  await ready(page, docLink(LONG_DOC));
  await choose(page, "Show document");
  const pane = documentPane(page);
  await expect(pane).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test("the pane takes the focus from the palette's button too", async ({ page }) => {
  // The palette gives focus back to the button that opened it, and the map takes it from there.
  await ready(page, docLink(SHORT_DOC));
  await page.locator(".docwalk-palette-trigger").focus();
  await page.keyboard.press("Enter");
  await run(page, "Show map");
  await expect(mapRegion(page)).toBeFocused();
});

test("a map whose code comes late still takes the focus", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  const release = await holdMapCode(page);
  await choose(page, "Show map");
  await release();
  await expect(mapRegion(page)).toBeFocused();
});

test("a map whose code comes late leaves the focus where the reader has put it", async ({
  page,
}) => {
  await ready(page, docLink(SHORT_DOC));
  const release = await holdMapCode(page);
  await choose(page, "Show map");
  const theme = page.locator(".docwalk-toolbar-actions button[aria-label*='theme' i]");
  await theme.focus();
  await release();
  await expect(mapRegion(page).locator("[data-map-frame]")).toHaveCount(3);
  await expect(theme).toBeFocused();
});

test("focus moved before the palette has given its own back stays where the reader put it", async ({
  page,
}) => {
  // The map waits two frames for the palette. On a busy machine that is long enough for the
  // reader to move on, and the map took the place they had moved to for the palette's own.
  await ready(page, docLink(SHORT_DOC));
  const release = await holdMapCode(page);
  await page.evaluate(() => {
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (run) =>
      window.setTimeout(() => request(run), 400) as unknown as number;
  });
  await choose(page, "Show map");
  const theme = page.locator(".docwalk-toolbar-actions button[aria-label*='theme' i]");
  await theme.focus();
  await page.waitForTimeout(1_200);
  await release();
  await expect(mapRegion(page).locator("[data-map-frame]")).toHaveCount(3);
  await expect(theme).toBeFocused();
});

test("a map whose code comes late does not take the focus from an open dialog", async ({
  page,
}) => {
  await ready(page, docLink(SHORT_DOC));
  const release = await holdMapCode(page);
  await choose(page, "Show map");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("searchbox")).toBeFocused();
  await release();
  // The page behind the dialog is hidden from the accessibility tree, so frames are found by CSS.
  await expect(page.locator("[data-map-frame]")).toHaveCount(3);
  await expect(palette(page).getByRole("searchbox")).toBeFocused();
});

test("a click on a view tab leaves the focus off the pane", async ({ page }) => {
  // The reader is on the header and may go on to another button there (WebKit focuses none).
  await ready(page, docLink(SHORT_DOC));
  await page.getByRole("radio", { name: "Map" }).click();
  await expect(mapRegion(page).locator("[data-map-frame]")).toHaveCount(3);
  await expect(mapRegion(page)).not.toBeFocused();
  await page.getByRole("radio", { name: "Document" }).click();
  await expect(page.locator(".docwalk-document h2")).toHaveCount(2);
  await expect(documentPane(page)).not.toBeFocused();
});
