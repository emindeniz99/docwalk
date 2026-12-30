import { expect, test } from "@playwright/test";
import { docLink, ready, SHORT_DOC } from "./helpers";

// Temporary: is every arrow slow on WebKit while arranging, or the first one? Always fails, to print.
const LONG = `# Long\n\n${"## Part\n\nWords and more words.\n\n- a\n- b\n\n".repeat(60)}`;
for (const [size, doc] of [["short", SHORT_DOC], ["long", LONG]] as const)
  for (const css of ["ours", "selectable"] as const)
    for (let n = 0; n < 3; n++)
      test(`probe ${size} ${css} ${n}`, async ({ page }) => {
        await ready(page, `/?view=map${docLink(doc).slice(1)}`);
        const first = page.locator(".docwalk-map-frame").first();
        await expect(first).toBeVisible({ timeout: 30_000 });
        if (css === "selectable")
          await page.addStyleTag({
            content:
              ".docwalk-map-pane,.docwalk-map-pane *{-webkit-user-select:text!important;user-select:text!important}",
          });
        await page.evaluate(() => {
          const w = window as unknown as { times: number[] };
          w.times = [];
          let at = 0;
          window.addEventListener("keydown", () => (at = performance.now()), true);
          new MutationObserver(() => {
            if (at) w.times.push(Math.round(performance.now() - at));
            at = 0;
          }).observe(document.querySelector(".docwalk-map-layer")!, {
            attributes: true,
            attributeFilter: ["style"],
            subtree: true,
          });
        });
        await page.getByRole("button", { name: "Arrange frames" }).click();
        await expect(page.locator("section.docwalk-map-pane")).toHaveAttribute("data-arrange");
        for (let i = 0; i < 10; i++) {
          await page.keyboard.press("ArrowRight");
          await page.waitForTimeout(400);
        }
        const times = await page.evaluate(() => (window as unknown as { times: number[] }).times);
        throw new Error(`PROBE ${size} ${css} ${times.join(" ")}`);
      });
