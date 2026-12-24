import { expect, test } from "@playwright/test";
import { docLink, ready } from "./helpers";

/** Pictures as people's documents hold them: screenshots wider than the page, drawings with no size. */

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
  // A table scrolls by itself, so a picture in it keeps its size.
  expect((await pane.getByRole("button", { name: /Cell/ }).boundingBox())!.width).toBe(3000);
});
