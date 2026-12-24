import { expect, test, type Page } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * A clicker sends Page Down and Page Up, and the person holding it is away from
 * the keyboard: a key that does nothing stops the talk. reveal.js hears keys only
 * while focus is inside the deck, so each test leaves focus where a presenter
 * leaves it and presses the clicker more than once.
 */

const DOC =
  "# Talk\n\n## One\n\n```mermaid\nflowchart LR\n  A[a] --> B[b]\n```\n\n## Two\n\nBeta.\n\n## Three\n\n```js\nconst a = 1;\n```\n\n## Four\n\nDelta.\n\n## Five\n\nEpsilon.\n";

const counter = (page: Page) => page.locator(".docwalk-preview-count strong");
const shown = (page: Page) => page.locator(".reveal .slides > section.present");

async function presentFrom(page: Page, slide: number) {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  for (let n = 2; n <= slide; n++) await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText(`${slide} / 6`);
}

test("the clicker goes on after a diagram or a code block was shown full screen", async ({
  page,
}) => {
  await presentFrom(page, 2);
  await shown(page).locator(".docwalk-diagram").click();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  // Focus is back on the diagram, which leaves the page with its slide on the first press.
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("3 / 6");
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("4 / 6");

  await shown(page).locator("pre").click();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("5 / 6");
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("6 / 6");
  await page.keyboard.press("PageUp");
  await expect(counter(page)).toHaveText("5 / 6");
});

test("the clicker goes on after the presenter clicked a tool on the bar", async ({ page }) => {
  await presentFrom(page, 1);
  await page.getByRole("radio", { name: "Pen" }).click();
  await expect(page.getByRole("radio", { name: "Pen" })).toBeChecked();
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("2 / 6");
  await page.getByRole("button", { name: "Undo mark" }).click();
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("3 / 6");
});

test("the clicker goes on over a whiteboard opened from the bar", async ({ page }) => {
  await presentFrom(page, 2);
  await page.getByRole("button", { name: "Whiteboard" }).click();
  await expect(page.locator("[data-board]")).toHaveCount(1);
  // As with the deck focused: the next slide closes the board.
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("3 / 6");
  await expect(page.locator("[data-board]")).toHaveCount(0);
});

test("Space on a tool the presenter clicked presses the tool, and the browser keeps its own keys", async ({
  page,
}) => {
  await presentFrom(page, 2);
  const board = page.getByRole("button", { name: "Whiteboard" });
  await board.click();
  await expect(page.locator("[data-board]")).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(page.locator("[data-board]")).toHaveCount(0);
  await expect(counter(page)).toHaveText("2 / 6");
  // Ctrl+Page Down is the browser's next tab.
  await page.keyboard.press("Control+PageDown");
  await expect(board).toBeFocused();
  await expect(counter(page)).toHaveText("2 / 6");
});

test("the clicker's keys stay with an open dialog", async ({ page }) => {
  await presentFrom(page, 2);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("PageDown");
  await page.keyboard.type("b.");
  await expect(palette.locator("input")).toHaveValue("b.");
  await expect(counter(page)).toHaveText("2 / 6");
  // Escape in a filled box empties it; in an empty one it closes the palette.
  await page.keyboard.press("Escape");
  await expect(palette.locator("input")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("3 / 6");
});

test("a key typed into a field outside a dialog stays in the field", async ({ page }) => {
  // The presenting page has no such field today; a comment box or a notes box would be one.
  await presentFrom(page, 2);
  await page.evaluate(() => {
    const fields = document.createElement("div");
    fields.innerHTML =
      '<textarea id="t"></textarea><div id="e" contenteditable="true">x</div>' +
      '<select id="s"><option>Alpha</option><option>Beta</option></select>';
    fields.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:9";
    document.querySelector(".docwalk-app")!.append(fields);
  });
  for (const id of ["t", "e", "s"]) {
    await page.locator(`#${id}`).focus();
    await page.keyboard.press("b");
    await page.keyboard.press(".");
    await page.keyboard.press("PageDown");
    await expect(page.locator(`#${id}`)).toBeFocused();
  }
  await expect(page.locator("#t")).toHaveValue("b.");
  await expect(page.locator("#e")).toContainText("b.");
  await expect(counter(page)).toHaveText("2 / 6");
});
