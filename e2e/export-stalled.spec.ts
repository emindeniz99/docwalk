import { expect, test, type Page, type Route } from "@playwright/test";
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

for (const [whose, source] of [
  ["docwalk's own", "/chart.png"],
  ["another host's", "https://pictures.example/chart.png"],
] as const) {
  test(`HTML: ${whose} picture that stops answering leaves its alt text, and another export is offered`, async ({
    page,
  }) => {
    // The deck's <img> gets the picture; the export's own read of it gets no answer.
    await page.route("**/chart.png", async (route) => {
      if (route.request().resourceType() !== "image") return new Promise<void>(() => undefined);
      await route.fulfill({ contentType: "image/png", body: PIXEL });
    });
    await ready(page, docLink(`## Chart\n\n![Queue length by hour](${source})\n`));
    const slide = page.locator(".reveal .slides > section.present");
    const load = slide.getByRole("button", { name: /^Load image/ });
    if (source.startsWith("https:")) await load.click();
    await expect
      .poll(() =>
        slide
          .getByAltText("Queue length by hour")
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(1);
    const download = page.waitForEvent("download", { timeout: 20_000 });
    await exportAs(page, "Download HTML");
    await download;
    await expect(status(page)).toContainText(/^Downloaded /, { timeout: 15_000 });
    await expect(status(page)).toContainText(NOTE);
  });
}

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

/**
 * The exporter's own code, fetched when an item is first picked. That wait had no end either:
 * on a stalled connection the menu stayed busy for good.
 */
const LOST = "Part of docwalk could not load. Reload the page to try again.";

/** Past the 30 s an exporter's code has to arrive. */
const PAST_THE_LIMIT = 31_000;

/** Keeps the code of the exporter `name` on the way until the test lets it through. */
async function holdCode(page: Page, name: string) {
  const held: Route[] = [];
  let open = false;
  await page.route(new RegExp(`/assets/${name}-[^/]+\\.js$`), (route) => {
    if (open) return route.continue();
    held.push(route);
    return undefined;
  });
  return {
    asked: () => expect.poll(() => held.length).toBeGreaterThan(0),
    async arrive() {
      open = true;
      const loaded = page.waitForEvent("requestfinished", (r) => r.url().includes(`/${name}-`));
      await Promise.all(held.splice(0).map((route) => route.continue()));
      await loaded;
    },
  };
}

/** Counts what an export hands to the reader: a saved file, or the print dialog. */
async function counting(page: Page) {
  await page.addInitScript(countPrints);
  let files = 0;
  page.on("download", () => files++);
  return async () => files + ((await prints(page)) ?? 0);
}

for (const [item, chunk] of [
  ["Print or save as PDF", "print"],
  ["Download HTML", "html"],
  ["Download PowerPoint", "pptx"],
  ["Download PNG images", "png"],
] as const) {
  test(`${item}: code that never arrives ends the wait, and nothing comes later by surprise`, async ({
    page,
  }) => {
    const handedOver = await counting(page);
    const code = await holdCode(page, chunk);
    await page.clock.install();
    await ready(page, docLink("## One\n\nAlpha.\n"));
    await exportAs(page, item);
    await code.asked();
    await page.clock.fastForward(PAST_THE_LIMIT);

    const notice = page.locator(".docwalk-notice");
    await expect(notice).toContainText(LOST);
    await expect(notice.getByRole("button", { name: "Reload the page" })).toBeVisible();
    await expect(status(page)).toBeEmpty();
    await expect(page.getByRole("button", { name: "Export" })).not.toHaveAttribute("data-pending");

    // The code comes after all. The reader was told it failed, so it must start nothing: the next
    // pick hands over one thing, its own.
    await code.arrive();
    await exportAs(page, item);
    await expect.poll(handedOver).toBe(1);
    await expect(status(page)).not.toContainText("Preparing");
    expect(await handedOver()).toBe(1);
  });
}

test("code that is slow to arrive, past the fonts' 5 s, still makes the file", async ({ page }) => {
  const code = await holdCode(page, "html");
  await page.clock.install();
  await ready(page, docLink("## One\n\nAlpha.\n"));
  const download = page.waitForEvent("download");
  await exportAs(page, "Download HTML");
  await code.asked();
  await page.clock.fastForward(20_000);
  await code.arrive();
  await download;
  await expect(status(page)).toContainText(/^Downloaded /);
  await expect(page.locator(".docwalk-notice")).toHaveCount(0);
});

test("code that fails to load is reported the same way", async ({ page }) => {
  await page.route(/\/assets\/html-[^/]+\.js$/, (route) => route.abort());
  await ready(page, docLink("## One\n\nAlpha.\n"));
  await exportAs(page, "Download HTML");
  await expect(page.locator(".docwalk-notice")).toContainText(LOST);
  await expect(status(page)).toBeEmpty();
});
