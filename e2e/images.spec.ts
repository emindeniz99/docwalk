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
