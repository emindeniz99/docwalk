import { expect, type Page } from "@playwright/test";
import { opfsTest as test, ready } from "./helpers";

/**
 * Decision 229: a write to the browser workspace that a closing page starts is
 * lost in every engine, so what was typed in the last half second before a
 * reload was gone while the banner had said "Saved in this browser".
 */

const editor = (page: Page) => page.locator(".cm-content");

async function newFile(page: Page, name: string) {
  await page.getByRole("button", { name: "New file" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New file" });
  await dialog.getByRole("textbox").fill(name);
  await dialog.getByRole("button", { name: "Create file" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".docwalk-ws-banner")).toContainText(name);
}

async function typeAtEnd(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(text);
}

test("what was typed just before a reload or a closed tab is in the file", async ({
  page,
  context,
}) => {
  await ready(page);
  await newFile(page, "last.md");
  // 0 ms: autosave has not begun. 450 ms: it is about to. 520 ms: its write is under way.
  for (const wait of [0, 200, 450, 520]) {
    await typeAtEnd(page, `\n\nAfter ${wait} ms.`);
    await expect(editor(page)).toContainText(`After ${wait} ms.`);
    await page.waitForTimeout(wait);
    await page.reload();
    await expect(editor(page)).toContainText(`After ${wait} ms.`);
  }
  await typeAtEnd(page, "\n\nBefore the tab closed.");
  await expect(editor(page)).toContainText("Before the tab closed.");
  const next = await context.newPage();
  await page.close();
  await next.goto("/");
  await expect(editor(next)).toContainText("Before the tab closed.");
  // The file has it too, and nothing of the text stays behind in the other storage.
  await expect
    .poll(() =>
      next.evaluate(() =>
        Object.keys(localStorage).filter((key) => key.startsWith("docwalk.workspace.last-edits")),
      ),
    )
    .toEqual([]);
});

test("where the browser has no room to keep them, it asks before the page goes", async ({
  page,
}) => {
  await ready(page);
  await newFile(page, "full.md");
  await page.evaluate(() => {
    for (let size = 4_000_000, n = 0; size >= 1;) {
      try {
        localStorage.setItem(`filler${n}`, "x".repeat(size));
        n++;
      } catch {
        size = Math.floor(size / 2);
      }
    }
  });
  await typeAtEnd(page, "\n\nNo room for this.");
  await expect(editor(page)).toContainText("No room for this.");
  const asked = page.waitForEvent("dialog");
  // Not awaited: Chromium and Firefox never settle a reload the user declined.
  void page.reload().catch(() => undefined);
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await expect(page.locator(".docwalk-ws-banner")).toContainText("Saved in this browser");
});
