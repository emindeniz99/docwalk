import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, replaceSource, SHORT_DOC } from "./helpers";

/**
 * A file dropped on the window opens. The editor under the pointer must not take it as well. One
 * file opens at a time: a reader who drops several is told that the rest is not there.
 */

/** Drops files on the first line of the source editor, as the file manager does. */
const dropAllOnEditor = (page: Page, files: { name: string; text?: string }[]) =>
  page
    .locator(".cm-line")
    .first()
    .evaluate((line, dropped) => {
      const dataTransfer = new DataTransfer();
      for (const file of dropped) dataTransfer.items.add(new File([file.text ?? ""], file.name));
      const { left, top } = line.getBoundingClientRect();
      const at = { clientX: left + 1, clientY: top + 1 };
      for (const type of ["dragover", "drop"])
        line.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, ...at }),
        );
    }, files);

const dropOnEditor = (page: Page, name: string, text: string) =>
  dropAllOnEditor(page, [{ name, text }]);

const title = (page: Page) => page.locator(".docwalk-doc-title > strong");
const notice = (page: Page) => page.locator(".docwalk-notice");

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
