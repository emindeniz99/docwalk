import { expect, test } from "@playwright/test";
import { docLink, ready, SHORT_DOC } from "./helpers";

// Temporary: measures what WebKit does with the first arrow while arranging. Always fails, to print.
for (const why of ["idb", "digest", "none"] as const)
  for (const css of ["ours", "selectable"] as const)
    for (let n = 0; n < 3; n++)
      test(`probe ${why} ${css} ${n}`, async ({ page }) => {
        if (why === "idb")
          await page.addInitScript(() => {
            const open = IDBFactory.prototype.open;
            IDBFactory.prototype.open = function (name: string, version?: number) {
              if (name === "docwalk-map") throw new DOMException("refused", "SecurityError");
              return open.call(this, name, version);
            };
          });
        if (why === "digest")
          await page.addInitScript(() => {
            SubtleCrypto.prototype.digest = () => Promise.reject(new Error("no digest"));
          });
        await ready(page, `/?view=map${docLink(SHORT_DOC).slice(1)}`);
        const pane = page.locator("section.docwalk-map-pane");
        const first = page.locator(".docwalk-map-frame").first();
        await expect(first).toBeVisible({ timeout: 30_000 });
        if (css === "selectable")
          await page.addStyleTag({
            content:
              ".docwalk-map-pane,.docwalk-map-pane *{-webkit-user-select:text!important;user-select:text!important}",
          });
        await page.evaluate(() => {
          const w = window as unknown as { log: string[] };
          w.log = [];
          const say = (text: string) => {
            const a = document.activeElement;
            const cur = document.querySelector("[data-map-frame][aria-current]");
            w.log.push(
              `${Math.round(performance.now())} ${text} active=${a?.tagName}.${a?.className.toString().slice(0, 28)} cur=${cur?.getAttribute("data-map-frame")}`,
            );
          };
          for (const t of ["keydown", "keyup", "focusin", "focusout", "pointerdown", "pointerup", "click"]) {
            window.addEventListener(t, (e) => say(`${t}>${(e.target as Element).tagName}`), true);
            window.addEventListener(t, (e) => say(`${t}< prevented=${e.defaultPrevented}`));
          }
          const watch = (el: Element, name: string) =>
            new MutationObserver(() => say(`${name}=${el.getAttribute(name)}`)).observe(el, {
              attributes: true,
              attributeFilter: [name],
            });
          watch(document.querySelector(".docwalk-map-frame")!, "style");
          watch(document.querySelector("section.docwalk-map-pane")!, "data-arrange");
          say("start");
        });
        await page.getByRole("button", { name: "Arrange frames" }).click();
        await expect(pane).toHaveAttribute("data-arrange");
        await page.keyboard.press("ArrowRight");
        const left = () => first.evaluate((el) => (el as HTMLElement).style.left);
        const now = await left();
        await page.waitForTimeout(700);
        const later = await left();
        const log = await page.evaluate(() => (window as unknown as { log: string[] }).log);
        throw new Error(`PROBE ${why} ${css} now=${now} later=${later}\n${log.join("\n")}`);
      });
