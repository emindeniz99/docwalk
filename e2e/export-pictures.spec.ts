import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { countBuilds, docLink, ready } from "./helpers";

/**
 * The exported files carry the pictures the deck shows (decision 248), and say when one is not
 * there (243): the alt text stands in its place, and a reader who is not told forwards a file they
 * take to be whole. A remote picture is read a second time for the file, which its host may refuse,
 * and one the reader never loaded is never asked for. Only here does the app's own
 * Content-Security-Policy stand between the export and that read.
 */

const LEFT_OUT =
  "Pictures on the slides were left out of the download. Their descriptions, if any, stand in their place.";
const LATE = "Some fonts or images did not arrive and were left out. Export again to retry.";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const picture = { contentType: "image/png", body: PIXEL };
const DATA_URL = `data:image/png;base64,${PIXEL.toString("base64")}`;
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
  const saved = await file;
  await expect(status(page)).toContainText(/^Downloaded /, { timeout: 15_000 });
  return saved;
}

/** The whole status of a file export that left nothing out. */
const PLAIN = /^Downloaded [^.]+(\.(html|pptx))?\.$/;

const shown = (page: Page) =>
  expect
    .poll(() =>
      onSlide(page)
        .getByAltText(ALT)
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    )
    .toBe(true);

/**
 * The reader loads the remote picture with a click, and the deck shows it, built again around it
 * (decision 268): that build may ask for the picture a second time. A host that is not
 * `readable` lets an `<img>` show its picture and no page read it.
 */
async function loadRemote(page: Page, { readable = true } = {}) {
  await page.route("https://pictures.example/**", (route) =>
    route.fulfill(
      readable
        ? picture
        : { ...picture, headers: { "access-control-allow-origin": "https://elsewhere.example" } },
    ),
  );
  await ready(page, docLink(REMOTE));
  const builds = await countBuilds(page);
  await onSlide(page)
    .getByRole("button", { name: /^Load image/ })
    .click();
  await expect.poll(builds).toBe(1);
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

test("the HTML file carries docwalk's own picture, so nothing is said", async ({ page }) => {
  await page.route("**/chart.png", (route) => route.fulfill(picture));
  await ready(page, docLink(OWN));
  await shown(page);
  const file = await download(page, "Download HTML");
  expect(await readFile(await file.path(), "utf8")).toContain(`src="${DATA_URL}"`);
  await expect(status(page)).toHaveText(PLAIN);
});

for (const item of FILES) {
  test(`${item}: a remote picture the reader loaded goes into the file, read without a referrer`, async ({
    page,
  }) => {
    await loadRemote(page);
    const reads: (string | undefined)[] = [];
    page.on("request", (request) => {
      if (request.url().startsWith("https://pictures.example/"))
        reads.push(request.headers()["referer"]);
    });
    const file = await download(page, item);
    await expect(status(page)).toHaveText(PLAIN);
    // One read of the picture's bytes, and the host is not told the page.
    expect(reads).toEqual([undefined]);
    if (item !== "Download HTML") return;
    const html = await readFile(await file.path(), "utf8");
    expect(html).toContain(`src="${DATA_URL}"`);
    // The host's name stays in the label of the frame round a loaded picture; no address does.
    expect(html).not.toContain("//pictures.example");
  });

  test(`${item}: a remote picture whose host does not let it be read is left out, and the menu says so`, async ({
    page,
  }) => {
    await loadRemote(page, { readable: false });
    await download(page, item);
    await expect(status(page)).toContainText(LEFT_OUT);
    await expect(status(page)).not.toContainText(LATE);
  });

  test(`${item}: a picture the deck does not show is neither asked for nor missed`, async ({
    page,
  }) => {
    // One blocked and never loaded, one that is broken: the deck shows neither.
    await page.route("**/gone.png", (route) => route.fulfill({ status: 404, body: "" }));
    let asked = 0;
    await page.route("https://pictures.example/**", (route) => {
      asked++;
      return route.fulfill(picture);
    });
    await ready(
      page,
      docLink("## Chart\n\n![Blocked](https://pictures.example/a.png)\n\n![Gone](/gone.png)\n"),
    );
    await download(page, item);
    await expect(status(page)).toHaveText(PLAIN);
    // Rules 5 and 8: an export asks a host for nothing the reader has not.
    expect(asked).toBe(0);
  });
}

for (const item of ["Download PNG images", "Download PowerPoint"]) {
  test(`${item}: docwalk's own picture is in the file, so nothing is said`, async ({ page }) => {
    await page.route("**/chart.png", (route) => route.fulfill(picture));
    await ready(page, docLink(OWN));
    await shown(page);
    await download(page, item);
    await expect(status(page)).toHaveText(PLAIN);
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
  await loadRemote(page, { readable: false });
  await download(page, "Download HTML");
  await expect(status(page)).toContainText(LEFT_OUT);
  await expect(status(page)).toContainText(LATE);
});
