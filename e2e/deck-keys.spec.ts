import { expect, test, type Page } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * reveal.js brings keys of its own. A presenter presses them by reveal.js habit
 * or by accident (on a Turkish keyboard Shift+Ö is its `?`), and none may take
 * the talk away from docwalk's controls.
 */

const DOC = "# Talk\n\n## One\n\nAlpha.\n\n## Two\n\nBeta.\n\n## Three\n\nGamma.\n";
const counter = (page: Page) => page.locator(".docwalk-preview-count strong");

test.beforeEach(async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(counter(page)).toHaveText("1 / 4");
});

/** What is in full screen; whatever stands outside that element is not drawn at all. */
const fullScreen = (page: Page) =>
  page.evaluate(() => {
    const full = document.fullscreenElement;
    return full === document.documentElement ? "page" : (full?.className ?? "none");
  });

test("F brings back the full screen that Present started, with the palette in it", async ({
  page,
}) => {
  await expect.poll(() => fullScreen(page)).toBe("page");
  // Leaving full screen with a whiteboard open keeps the talk, in the window (decision 110).
  await page.keyboard.press("w");
  await expect(page.locator("[data-board]")).toHaveCount(1);
  // The app reads the exit from `fullscreenchange`, which WebKit fires after the element is gone:
  // a board closed in between would make that exit the end of the talk.
  await page.evaluate(
    () =>
      new Promise((left) => {
        document.addEventListener("fullscreenchange", left, { once: true });
        void document.exitFullscreen();
      }),
  );
  expect(await fullScreen(page)).toBe("none");
  await page.keyboard.press("w");
  await expect(page.locator("[data-board]")).toHaveCount(0);
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");

  await page.keyboard.press("f");
  await expect.poll(() => fullScreen(page)).toBe("page");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Three");
  await page.keyboard.press("Enter");
  await expect(counter(page)).toHaveText("4 / 4");
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
});

for (const key of ["Shift+?", "F1", "g"]) {
  test(`${key} opens nothing of reveal.js's own over the talk`, async ({ page }) => {
    await page.keyboard.press(key);
    await expect(page.locator(".r-overlay, .jump-to-slide")).toHaveCount(0);
    await page.keyboard.press("PageDown");
    await expect(counter(page)).toHaveText("2 / 4");
  });
}

test("F in the edit view's preview shows the page, editor and all; elsewhere it is a letter", async ({
  page,
}) => {
  await page.getByRole("button", { name: /^Exit/ }).click();
  await expect.poll(() => fullScreen(page)).toBe("none");
  await page.locator(".cm-line", { hasText: "Alpha." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("f?g");
  await expect(page.locator(".cm-content")).toContainText("Alpha.f?g");
  await page.getByRole("radio", { name: "Document" }).click();
  await page.keyboard.press("f");
  expect(await fullScreen(page)).toBe("none");

  await page.getByRole("radio", { name: "Edit" }).click();
  await page.locator(".reveal").focus();
  await page.keyboard.press("f");
  await expect.poll(() => fullScreen(page)).toBe("page");
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "edit");
  await expect(page.locator(".cm-content")).toBeVisible();
});
