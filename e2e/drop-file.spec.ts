import { expect, test, type Page } from "@playwright/test";
import { docLink, opfsTest, ready, replaceSource, SHORT_DOC } from "./helpers";

/**
 * A file dropped on the window opens. The editor under the pointer must not take it as well. One
 * file opens at a time, and what a drop leaves unopened is named: a reader who drops a whole
 * talk, a zip or a folder is told that the rest is not there, and where the menu takes it.
 */

interface Dropped {
  name: string;
  text?: string;
  /** Stands in for a folder, which a script cannot put into a drop. */
  folder?: boolean;
}

/** Drops files on the first line of the source editor, as the file manager does. */
const dropAllOnEditor = (page: Page, files: Dropped[]) =>
  page
    .locator(".cm-line")
    .first()
    .evaluate((line, dropped) => {
      const dataTransfer = new DataTransfer();
      for (const file of dropped) dataTransfer.items.add(new File([file.text ?? ""], file.name));
      const folders = dropped.filter((file) => file.folder).map((file) => file.name);
      const entry = DataTransferItem.prototype.webkitGetAsEntry;
      DataTransferItem.prototype.webkitGetAsEntry = function () {
        return folders.includes(this.getAsFile()?.name ?? "")
          ? ({ isDirectory: true } as FileSystemEntry)
          : entry.call(this);
      };
      const { left, top } = line.getBoundingClientRect();
      const at = { clientX: left + 1, clientY: top + 1 };
      for (const type of ["dragover", "drop"])
        line.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, ...at }),
        );
      DataTransferItem.prototype.webkitGetAsEntry = entry;
    }, files);

const dropOnEditor = (page: Page, name: string, text: string) =>
  dropAllOnEditor(page, [{ name, text }]);

const title = (page: Page) => page.locator(".docwalk-doc-title > strong");
const notice = (page: Page) => page.locator(".docwalk-notice");

/** A browser with no folder picker, as Firefox and Safari are. */
const noFolderPicker = (page: Page) =>
  page.addInitScript(() => Reflect.deleteProperty(window, "showDirectoryPicker"));

/** The items of the menu beside Files, which a notice may point to. */
async function filesMenu(page: Page) {
  await page.getByRole("button", { name: "Workspace actions" }).click();
  return page.getByRole("menu", { name: "Workspace actions" });
}

test("a file dropped on the editor opens, and none of its text lands in the one before", async ({
  page,
}) => {
  await ready(page, docLink(SHORT_DOC));
  await dropOnEditor(page, "other.md", "# Dropped\n\n## Theirs\n\nOther words.\n");
  await expect(page.locator(".docwalk-doc-title > strong")).toHaveText("Dropped");
  // The text on screen took the file's words first, which made it an edited draft, saved as such;
  // the file then opened with a notice that it cannot be saved, because of that draft.
  await page.waitForTimeout(700);
  await expect(page.locator(".docwalk-notice")).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  // Nobody edited it, so no draft holds it (WebKit saves the opened file as one).
  expect(stored).not.toContain("Round trip");
});

test("a dropped file that docwalk cannot open leaves the text alone", async ({ page }) => {
  await ready(page);
  await replaceSource(page, SHORT_DOC);
  await dropOnEditor(page, "chart.csv", "week,errors\n1,12\n");
  await expect(page.locator(".docwalk-notice")).toContainText("Choose a .md");
  await page.waitForTimeout(300);
  await expect(page.locator(".cm-line").first()).toHaveText("# Round trip");
  await expect(page.locator(".cm-content")).not.toContainText("week,errors");
});

test("of several files dropped, one opens and the notice says the others did not", async ({
  page,
}) => {
  await ready(page, docLink(SHORT_DOC));
  await dropAllOnEditor(page, [
    { name: "first.md", text: "# First\n" },
    { name: "second.md", text: "# Second\n" },
  ]);
  await expect(title(page)).toHaveText("First");
  await expect(notice(page)).toContainText(
    "Only first.md was opened. docwalk opens one file at a time.",
  );
});

test("of several files dropped, the first that docwalk reads opens", async ({ page }) => {
  // A file manager hands a selection over in an order of its own: a picture can come first.
  await ready(page, docLink(SHORT_DOC));
  await dropAllOnEditor(page, [{ name: "chart.png" }, { name: "talk.md", text: "# The talk\n" }]);
  await expect(title(page)).toHaveText("The talk");
  await expect(notice(page)).toContainText("Only talk.md was opened.");
});

test("a file that does not open says why, not that the others were left", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  await dropAllOnEditor(page, [{ name: "chart.csv" }, { name: "data.json" }]);
  await expect(notice(page)).toContainText("Choose a .md");
  await expect(notice(page)).not.toContainText("was opened");
  await expect(title(page)).toHaveText("Round trip");
});

opfsTest("a dropped zip file points to Import zip in the Files menu", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  await expect(page.getByRole("button", { name: "New file" })).toBeEnabled();
  await dropAllOnEditor(page, [{ name: "talk.zip" }]);
  await expect(notice(page)).toContainText("Use “Import zip…” in the Files menu.");
  await expect(title(page)).toHaveText("Round trip");
  await expect(
    (await filesMenu(page)).getByRole("menuitem", { name: "Import zip…" }),
  ).toBeVisible();
});

opfsTest("a dropped folder points to what the browser's Files menu has", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  await expect(page.getByRole("button", { name: "New file" })).toBeEnabled();
  // Chromium has a folder picker; Firefox and WebKit can only take the folder's files as a zip.
  const picker = await page.evaluate(() => "showDirectoryPicker" in window);
  const item = picker ? "Open local folder…" : "Import zip…";
  await dropAllOnEditor(page, [{ name: "talk", folder: true }]);
  await expect(notice(page)).toContainText(`Use “${item}” in the Files menu.`);
  await expect(title(page)).toHaveText("Round trip");
  await expect((await filesMenu(page)).getByRole("menuitem", { name: item })).toBeVisible();
});

opfsTest("without a folder picker, a dropped folder is to be zipped first", async ({ page }) => {
  await noFolderPicker(page);
  await ready(page, docLink(SHORT_DOC));
  await expect(page.getByRole("button", { name: "New file" })).toBeEnabled();
  await dropAllOnEditor(page, [{ name: "talk", folder: true }]);
  await expect(notice(page)).toContainText(
    "This browser cannot open a folder. Zip it, then use “Import zip…” in the Files menu.",
  );
  await expect(
    (await filesMenu(page)).getByRole("menuitem", { name: "Import zip…" }),
  ).toBeVisible();
});

test("with no Files menu, a dropped zip or folder is not sent to one", async ({ page }) => {
  // A private window: no folder picker, and no place in the browser to keep files.
  await noFolderPicker(page);
  await page.addInitScript(() => {
    navigator.storage.getDirectory = () =>
      Promise.reject(new DOMException("Refused", "SecurityError"));
  });
  await ready(page, docLink(SHORT_DOC));
  await expect(page.getByRole("button", { name: "Workspace actions" })).toHaveCount(0);
  for (const dropped of [{ name: "talk.zip" }, { name: "talk", folder: true }]) {
    await dropAllOnEditor(page, [dropped]);
    await expect(notice(page)).toContainText("Choose a .md");
    await expect(notice(page)).not.toContainText("Files menu");
    await page.getByRole("button", { name: "Dismiss" }).click();
  }
});
