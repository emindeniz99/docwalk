import { expect, test, type Page } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * An export whose file lacks a picture the deck shows says so (decision 221's idea). The HTML
 * file carries none of the deck's pictures, and PowerPoint and the PNG images none from another
 * host. The alt text stands there, and the menu said "Downloaded" with no word about it, so the
 * reader forwarded a file they took to be whole.
 */

const LEFT_OUT =
  "Pictures on the slides were left out of the download. Their descriptions, if any, stand in their place.";
const LATE = "Some fonts or images did not arrive and were left out. Export again to retry.";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const picture = { contentType: "image/png", body: PIXEL };
const ALT = "Queue length by hour";
const OWN = `## Chart\n\n![${ALT}](/chart.png)\n`;
const REMOTE = `## Chart\n\n![${ALT}](https://pictures.example/chart.png)\n`;

const FILES = ["Download HTML", "Download PNG images", "Download PowerPoint"];

const status = (page: Page) => page.locator(".docwalk-export-status");
const onSlide = (page: Page) => page.locator(".reveal .slides > section.present");

async function exportAs(page: Page, item: string) {
  const trigger = page.getByRole("button", { name: "Export" });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Runs a file export and waits for what the menu says once it is done. */
async function download(page: Page, item: string) {
  const file = page.waitForEvent("download", { timeout: 20_000 });
  await exportAs(page, item);
  await file;
  await expect(status(page)).toContainText(/^Downloaded /, { timeout: 15_000 });
}

const shown = (page: Page) =>
  expect
    .poll(() =>
      onSlide(page)
        .getByAltText(ALT)
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    )
    .toBe(true);

/** The reader loads the remote picture with a click, and the deck shows it. */
async function loadRemote(page: Page) {
  await page.route("https://pictures.example/**", (route) => route.fulfill(picture));
  await ready(page, docLink(REMOTE));
  await onSlide(page)
    .getByRole("button", { name: /^Load image/ })
    .click();
  await shown(page);
}

const countPrints = () => {
  window.print = () => {
    const top = window.top as Window & { docwalkPrintCalls?: number };
    top.docwalkPrintCalls = (top.docwalkPrintCalls ?? 0) + 1;
  };
};
const printed = (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(() => (window as Window & { docwalkPrintCalls?: number }).docwalkPrintCalls),
      { timeout: 15_000 },
    )
    .toBe(1);

test("the HTML file leaves out docwalk's own picture, and the menu says so", async ({ page }) => {
  await page.route("**/chart.png", (route) => route.fulfill(picture));
  await ready(page, docLink(OWN));
  await shown(page);
  await download(page, "Download HTML");
  await expect(status(page)).toContainText(LEFT_OUT);
  // Exporting again would not bring the picture, so it does not ask for that.
  await expect(status(page)).not.toContainText(LATE);
});

for (const item of FILES) {
  test(`${item}: a remote picture the reader loaded is left out, and the menu says so`, async ({
    page,
  }) => {
    await loadRemote(page);
    await download(page, item);
    await expect(status(page)).toContainText(LEFT_OUT);
    await expect(status(page)).not.toContainText(LATE);
  });

  test(`${item}: a picture the deck does not show is not missed`, async ({ page }) => {
    // One blocked and never loaded, one that is broken: the deck shows neither.
    await page.route("**/gone.png", (route) => route.fulfill({ status: 404, body: "" }));
    await ready(
      page,
      docLink("## Chart\n\n![Blocked](https://pictures.example/a.png)\n\n![Gone](/gone.png)\n"),
    );
    await download(page, item);
    await expect(status(page)).toHaveText(/^Downloaded [^.]+(\.(html|pptx))?\.$/);
  });
}

for (const item of ["Download PNG images", "Download PowerPoint"]) {
  test(`${item}: docwalk's own picture is in the file, so nothing is said`, async ({ page }) => {
    await page.route("**/chart.png", (route) => route.fulfill(picture));
    await ready(page, docLink(OWN));
    await shown(page);
    await download(page, item);
    await expect(status(page)).toHaveText(/^Downloaded [^.]+(\.pptx)?\.$/);
  });
}

test("print keeps a remote picture the reader loaded, so nothing is said", async ({ page }) => {
  await page.addInitScript(countPrints);
  await loadRemote(page);
  await exportAs(page, "Print or save as PDF");
  await printed(page);
  await expect(status(page)).toBeEmpty();
});

test("print: a picture the deck shows that cannot be fetched again is reported", async ({
  page,
}) => {
  await page.addInitScript(countPrints);
  // The deck gets it. The print frame asks again and the request fails at once.
  let asked = 0;
  await page.route("**/chart.png", (route) =>
    ++asked > 1
      ? route.abort()
      : route.fulfill({ ...picture, headers: { "cache-control": "no-store" } }),
  );
  await ready(page, docLink(OWN));
  await shown(page);
  await exportAs(page, "Print or save as PDF");
  await printed(page);
  expect(asked).toBeGreaterThan(1);
  await expect(status(page)).toHaveText(LATE);
});

test("PNG: a picture that cannot be fetched into the image is reported", async ({ page }) => {
  // The capture fetches each picture's bytes. Its failure left a blank in the PNG without a word.
  await page.route("**/chart.png", (route) =>
    route.request().resourceType() === "image" ? route.fulfill(picture) : route.abort(),
  );
  await ready(page, docLink(OWN));
  await shown(page);
  await download(page, "Download PNG images");
  await expect(status(page)).toContainText(LATE);
});

test("a late font and a picture the file cannot carry are both said", async ({ page }) => {
  await page.route(/\.woff2$/, () => new Promise<void>(() => undefined));
  await page.route("**/chart.png", (route) => route.fulfill(picture));
  await ready(page, docLink(OWN));
  await shown(page);
  await download(page, "Download HTML");
  await expect(status(page)).toContainText(LEFT_OUT);
  await expect(status(page)).toContainText(LATE);
});
