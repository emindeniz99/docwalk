import { expect, test, type Locator } from "@playwright/test";
import { docLink, ready } from "./helpers";

/** Pictures as people's documents hold them: screenshots wider than the page, drawings with no size. */

const width = (images: Locator) => () =>
  images.first().evaluate((el) => (el as HTMLElement).offsetWidth);

const svg = (attributes: string) => ({
  contentType: "image/svg+xml",
  body: `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="100%" height="100%" fill="teal"/></svg>`,
});

test("text below an SVG that has no size of its own stays on a slide", async ({ page }) => {
  // It fills the slide's width and was measured at 300 by 150: "Omega" lay below the edge, unsaid.
  await page.route("**/flow.svg", (route) => route.fulfill(svg('viewBox="0 0 200 100"')));
  await ready(page, docLink("# T\n\n## Flow\n\nAlpha.\n\n![Flow](/flow.svg)\n\nBeta.\n\nOmega.\n"));
  const pages = page.locator('.reveal .slides > section[data-docwalk-id="flow"]');
  await expect(pages).toHaveCount(3);
  await expect(pages.last()).toContainText("Omega.");
  await page.locator(".docwalk-outline-item").nth(1).click();
  await page.locator(".reveal").focus();
  for (let n = 1; n <= 3; n++) {
    const shown = page.locator(".reveal .slides > section.present");
    await expect(shown).toHaveAttribute("data-page", String(n));
    const body = shown.locator(".docwalk-slide-body");
    const over = await body.evaluate((el) => el.scrollHeight - el.clientHeight > 4);
    await expect(shown.locator(".docwalk-overflow")).toBeVisible({ visible: over });
    await page.keyboard.press("ArrowRight");
  }
});

test("an SVG with neither a size nor a shape shows at 300 by 150, with no note", async ({
  page,
}) => {
  await page.route("**/dot.svg", (route) => route.fulfill(svg("")));
  await ready(page, docLink("# T\n\n## Dot\n\nAlpha.\n\n![Dot](/dot.svg)\n\nBeta.\n"));
  const pages = page.locator('.reveal .slides > section[data-docwalk-id="dot"]');
  await expect(pages).toHaveCount(1);
  await expect(pages.locator(".docwalk-overflow")).toHaveAttribute("hidden", "");
});

test("a picture that the reader loads says when it pushes text off the slide", async ({ page }) => {
  // The pages were cut around its small placeholder: "Omega" went below the edge without a word.
  await page.route("https://pictures.example/**", (route) =>
    route.fulfill(svg('width="300" height="900" viewBox="0 0 300 900"')),
  );
  await ready(
    page,
    docLink("# T\n\n## Chart\n\n![Chart](https://pictures.example/chart.svg)\n\nOmega.\n"),
  );
  await page.locator(".docwalk-outline-item").nth(1).click();
  const slide = page.locator(".reveal .slides > section.present");
  await expect(slide.locator(".docwalk-overflow")).toBeHidden();
  await slide.getByRole("button", { name: /Load image "Chart"/ }).focus();
  await page.keyboard.press("Enter");
  await expect(slide.locator(".docwalk-overflow")).toBeVisible();
  await expect(slide.locator(".docwalk-overflow")).toContainText(/\d{3} px too tall/);
  // The keyboard's place stays on the picture, which now opens full screen.
  await expect(slide.getByRole("button", { name: /Chart/ })).toBeFocused();
  // The page's own size is the picture's again, with no trace of the measuring.
  await expect(slide.locator("img")).not.toHaveAttribute("width", /./);
});

test("a picture that can never load offers no button that does nothing", async ({ page }) => {
  // The page may load pictures over https alone, so a click on one from http did nothing.
  await ready(page, docLink("# T\n\n## Old\n\n![Old chart](http://pictures.example/a.png)\n"));
  await page.locator(".docwalk-outline-item").nth(1).click();
  const slide = page.locator(".reveal .slides > section.present");
  await expect(slide.getByRole("img", { name: "Old chart" })).toBeVisible();
  await expect(slide.getByRole("button")).toHaveCount(0);
});

test("a picture wider than the document view's column is scaled to it, as on GitHub", async ({
  page,
}) => {
  await page.route("**/{wide,cell}.svg", (route) =>
    route.fulfill(svg('width="3000" height="600" viewBox="0 0 3000 600"')),
  );
  await ready(page, docLink("# T\n\n![Wide](/wide.svg)\n\n| A |\n| - |\n| ![Cell](/cell.svg) |\n"));
  await page.getByRole("radio", { name: "Document" }).click();
  const pane = page.locator(".docwalk-document-pane");
  const wide = pane.getByRole("button", { name: /Wide/ });
  await expect(wide).toBeVisible();
  const box = (await wide.boundingBox())!;
  const column = (await pane.locator("h1").boundingBox())!;
  expect(box.width).toBeCloseTo(column.width, 0);
  expect(box.width / box.height).toBeCloseTo(5, 1);
  expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  // In a table it follows the width of its cell (decision 246).
  const cell = (await pane.getByRole("button", { name: /Cell/ }).boundingBox())!;
  expect(cell.width).toBeLessThan(column.width);
  expect(cell.width / cell.height).toBeCloseTo(5, 1);
});

test("a screenshot wider than the slide is scaled to it, on the slide and on the map", async ({
  page,
}) => {
  // It said "1728 px too wide", and a print showed its left part.
  await page.route("**/shot.svg", (route) =>
    route.fulfill(svg('width="2880" height="1200" viewBox="0 0 2880 1200"')),
  );
  await ready(page, docLink("# T\n\n## Shot\n\n![Shot](/shot.svg)\n\nAfter.\n"));
  await page.locator(".docwalk-outline-item").nth(1).click();
  const slide = page.locator(".reveal .slides > section.present");
  const body = slide.locator(".docwalk-slide-body");
  await expect.poll(width(body.locator("img"))).toBe(1152);
  await expect(slide.locator(".docwalk-overflow")).toBeHidden();
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.getByRole("radio", { name: "Map" }).click();
  const frame = page.locator('[data-map-frame="shot"] img');
  await expect.poll(() => frame.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(1152);
  expect(await frame.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(480);
});

test("the overview, the presenter window and the print view show it at the same width", async ({
  page,
  context,
}) => {
  await context.route("**/shot.svg", (route) =>
    route.fulfill(svg('width="2880" height="1200" viewBox="0 0 2880 1200"')),
  );
  await context.addInitScript(() => {
    // The print view asks for the dialog at once; here it only has to lay itself out.
    window.print = () => undefined;
  });
  await ready(page, docLink("# T\n\n## Shot\n\n![Shot](/shot.svg)\n\nAfter.\n"));
  await page.locator(".docwalk-outline-item").nth(1).click();

  await page.getByRole("button", { name: "Slide overview" }).click();
  await expect.poll(width(page.locator(".docwalk-overview-canvas img"))).toBe(1152);
  await page.keyboard.press("Escape");

  const popup = context.waitForEvent("page");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  await expect(presenter.getByText("Now", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect.poll(width(presenter.locator(".docwalk-presenter-canvas img"))).toBe(1152);
  await presenter.close();

  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Print or save as PDF" }).click();
  const printed = page
    .frameLocator("iframe[data-docwalk-print]")
    .locator(".docwalk-export-page img");
  await expect.poll(width(printed)).toBe(1152);
});

test("a picture that stands alone fills its slide, and as large in the presenter window and print", async ({
  page,
  context,
}) => {
  await context.route("**/chart.svg", (route) =>
    route.fulfill(svg('width="400" height="200" viewBox="0 0 400 200"')),
  );
  await context.addInitScript(() => {
    window.print = () => undefined;
  });
  await ready(page, docLink("# T\n\n## Chart\n\n![Chart](/chart.svg)\n"));
  await page.locator(".docwalk-outline-item").nth(1).click();
  const slide = page.locator(".reveal .slides > section.present");
  await expect.poll(width(slide.locator("img"))).toBe(800);
  await expect(slide.locator(".docwalk-overflow")).toBeHidden();

  const popup = context.waitForEvent("page");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  await expect(presenter.getByText("Now", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect.poll(width(presenter.locator(".docwalk-presenter-canvas img"))).toBe(800);
  await presenter.close();

  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Print or save as PDF" }).click();
  const printed = page
    .frameLocator("iframe[data-docwalk-print]")
    .locator(".docwalk-export-page img");
  await expect.poll(width(printed)).toBe(800);
});
