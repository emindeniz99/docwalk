import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, SHORT_DOC } from "./helpers";

/**
 * Exports and the diagram tour on a connection that stalls (decision 221).
 * Each waited for a font with no end, so the export stood at "Preparing…" for
 * good. The deck itself goes on after 5 s, and so must they. An export says
 * what it left out, because the file goes to people who never saw the deck.
 */

const NOTE = "Some fonts or images did not arrive and were left out. Export again to retry.";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Every request for `url` stays open until the test ends. */
const hold = (page: Page, url: RegExp) => page.route(url, () => new Promise<void>(() => undefined));

const status = (page: Page) => page.locator(".docwalk-export-status");

async function exportAs(page: Page, item: string) {
  const trigger = page.getByRole("button", { name: "Export" });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

const countPrints = () => {
  window.print = () => {
    const top = window.top as Window & { docwalkPrintCalls?: number };
    top.docwalkPrintCalls = (top.docwalkPrintCalls ?? 0) + 1;
  };
};
const prints = (page: Page) =>
  page.evaluate(() => (window as Window & { docwalkPrintCalls?: number }).docwalkPrintCalls);

for (const item of ["Download HTML", "Download PNG images", "Download PowerPoint"]) {
  test(`${item}: a font that never arrives does not hold the file, and the reader is told`, async ({
    page,
  }) => {
    await hold(page, /\.woff2$/);
    await ready(page, docLink(SHORT_DOC));
    const download = page.waitForEvent("download", { timeout: 20_000 });
    await exportAs(page, item);
    await download;
    await expect(status(page)).toContainText(/^Downloaded /, { timeout: 15_000 });
    await expect(status(page)).toContainText(NOTE);
  });
}

test("print: a font that never arrives does not hold the dialog, and the reader is told", async ({
  page,
}) => {
  await page.addInitScript(countPrints);
  await hold(page, /\.woff2$/);
  await ready(page, docLink(SHORT_DOC));
  await exportAs(page, "Print or save as PDF");
  await expect.poll(() => prints(page), { timeout: 15_000 }).toBe(1);
  await expect(status(page)).toHaveText(NOTE);
});

test("print: an image that never arrives leaves its alt text, and the reader is told", async ({
  page,
}) => {
  await page.addInitScript(countPrints);
  // The deck has the image; the print frame asks for it again and gets no answer.
  let asked = 0;
  await page.route("**/chart.png", async (route) => {
    if (++asked > 1) await new Promise<void>(() => undefined);
    await route.fulfill({
      contentType: "image/png",
      headers: { "cache-control": "no-store" },
      body: PIXEL,
    });
  });
  await ready(page, docLink("## Chart\n\n![Queue length by hour](/chart.png)\n"));
  await exportAs(page, "Print or save as PDF");
  await expect.poll(() => prints(page), { timeout: 15_000 }).toBe(1);
  expect(asked).toBeGreaterThan(1);
  await expect(status(page)).toHaveText(NOTE);
  const image = page
    .frameLocator("iframe[data-docwalk-print]")
    .getByAltText("Queue length by hour");
  await expect(image).toHaveClass(/docwalk-blocked-image/);
});

test("an export with everything in says nothing about fonts or images", async ({ page }) => {
  await page.addInitScript(countPrints);
  await ready(page, docLink(SHORT_DOC));
  await exportAs(page, "Print or save as PDF");
  await expect.poll(() => prints(page)).toBe(1);
  await expect(status(page)).toBeEmpty();
  const download = page.waitForEvent("download");
  await exportAs(page, "Download HTML");
  await download;
  await expect(status(page)).toHaveText(/^Downloaded \S+\.html\.$/);
});

test("the diagram tour marks its first node although a font never arrives", async ({ page }) => {
  await hold(page, /\.woff2$/);
  await ready(
    page,
    docLink("## Flow\n\n```mermaid\nflowchart LR\n  a[Client] --> b[Service]\n```\n"),
  );
  await page.locator(".reveal section.present .docwalk-diagram").click();
  const view = page.locator(".docwalk-focus");
  await expect(view).toBeVisible();
  await page.keyboard.press("t");
  // The deck's wait for the same fonts has run out, so the tour adds none of its own.
  await expect(view.locator(".docwalk-tour-ring")).toHaveCount(1, { timeout: 3000 });
});
