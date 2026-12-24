import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, docTitle, ready, replaceSource } from "./helpers";

/**
 * Drafts (decisions 237 to 239). A pasted text, an edited file or an edited
 * link exists nowhere but in this browser. There used to be one place for it,
 * so a second text was saved nowhere while the first was kept, and a reload or
 * the next document dropped it. Each test here ends in what a reader would
 * find after a reload: every text they typed.
 */

const editor = (page: Page) => page.locator(".cm-content");
const header = (page: Page) => page.locator(".docwalk-doc-title");
const notice = (page: Page) => page.locator(".docwalk-notice-region");
const drafts = (page: Page) => page.getByRole("list", { name: "Drafts" });
const openDrafts = (page: Page) => page.getByRole("button", { name: /^Drafts/ }).click();
/** The button that opens the draft called `title`; its row also has a delete button. */
const draft = (page: Page, title: string) =>
  drafts(page).getByRole("button", { name: new RegExp(`^${title}`) });
const saved = (page: Page) => expect(header(page)).toContainText("· saved in this browser");

const doc = (title: string, text: string) => `# ${title}\n\n## Part\n\n${text}\n`;

async function typeAtEnd(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(text);
  await expect(editor(page)).toContainText(text.trim());
}

async function openFile(page: Page, name: string, text: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open file" }).click();
  await (await chooser).setFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(text) });
}

/** Puts records into the browser's storage before docwalk starts, once per tab. */
async function seed(page: Page, records: Record<string, unknown>) {
  await page.addInitScript((entries) => {
    if (sessionStorage.getItem("drafts-spec-seeded")) return;
    sessionStorage.setItem("drafts-spec-seeded", "1");
    for (const [key, value] of Object.entries(entries))
      localStorage.setItem(key, JSON.stringify(value));
  }, records);
}

test("a link edited while an earlier draft is kept: after a reload both texts are there", async ({
  page,
}) => {
  await ready(page);
  await replaceSource(page, doc("First plan", "Pasted yesterday."));
  await saved(page);

  await ready(page, docLink(doc("Shared plan", "From a colleague.")));
  await typeAtEnd(page, "\nMy note on it.\n");
  await saved(page);
  expect(new URL(page.url()).hash).not.toContain("doc=");

  await page.reload();
  // The reload opens the draft this tab had, not the first one.
  await expect(docTitle(page)).toHaveText("Shared plan");
  await expect(editor(page)).toContainText("My note on it.");
  await openDrafts(page);
  await draft(page, "First plan").click();
  await expect(editor(page)).toContainText("Pasted yesterday.");
  await expect(draft(page, "Shared plan")).toBeVisible();
});

test("a text pasted over a whole draft does not replace it", async ({ page }) => {
  // A visit opens the last draft, so this is how the next document starts.
  await ready(page);
  await replaceSource(page, doc("First plan", "Pasted yesterday."));
  await saved(page);
  await ready(page);
  await replaceSource(page, doc("Second plan", "Pasted today."));
  await saved(page);

  await page.reload();
  await expect(docTitle(page)).toHaveText("Second plan");
  await openDrafts(page);
  await draft(page, "First plan").click();
  await expect(editor(page)).toContainText("Pasted yesterday.");
});

test("two tabs on one draft both keep what is typed in them", async ({ page, context }) => {
  await ready(page);
  await replaceSource(page, doc("Shared draft", "Start."));
  await saved(page);
  const other = await context.newPage();
  await ready(other);
  await expect(docTitle(other)).toHaveText("Shared draft");

  await typeAtEnd(other, "\nTyped in the second tab.\n");
  await saved(other);
  // The first tab's text is no longer what the browser holds, so it must not say so.
  await expect(header(page)).toContainText("not saved in this browser");
  await typeAtEnd(page, "\nTyped in the first tab.\n");
  await saved(page);
  await typeAtEnd(other, "\nAnd once more in the second.\n");
  await saved(other);

  // Each tab comes back with its own text.
  await page.reload();
  await expect(editor(page)).toContainText("Typed in the first tab.");
  await other.reload();
  await expect(editor(other)).toContainText("Typed in the second tab.");
  await expect(editor(other)).toContainText("And once more in the second.");
  await saved(page);
});

test("the edits of an opened file stay when the next file opens", async ({ page }) => {
  await ready(page);
  await openFile(page, "plan.md", doc("Plan", "As on the disk."));
  await expect(docTitle(page)).toHaveText("Plan");
  await typeAtEnd(page, "\nAn hour of work.\n");
  // At once, before the autosave had its turn.
  await openFile(page, "other.md", doc("Other", "The next file."));
  await expect(docTitle(page)).toHaveText("Other");
  await typeAtEnd(page, "\nWork on the other.\n");
  await page.reload();
  await expect(editor(page)).toContainText("Work on the other.");
  await openDrafts(page);
  await draft(page, "plan.md").click();
  await expect(editor(page)).toContainText("An hour of work.");
  await expect(header(page)).toContainText("Opened from file plan.md");
});

const at = (title: string, edited: number) => ({
  markdown: doc(title, "Text."),
  source: { kind: "paste" },
  edited,
});

test("a draft is deleted after a question, by keyboard, and the focus stays in the list", async ({
  page,
}) => {
  await seed(page, {
    "docwalk.draft:open": at("Open one", 4_000),
    "docwalk.draft:a": at("Draft A", 3_000),
    "docwalk.draft:b": at("Draft B", 2_000),
  });
  await ready(page);
  await expect(docTitle(page)).toHaveText("Open one");
  await openDrafts(page);
  const remove = (title: string) =>
    drafts(page).getByRole("button", { name: `Delete draft: ${title}` });
  await remove("Draft A").focus();
  await page.keyboard.press("Enter");
  const question = page.getByRole("alertdialog", { name: "Delete Draft A?" });
  // Enter on the first focus must not delete: Cancel has it.
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toBeHidden();
  await expect(draft(page, "Draft A")).toBeVisible();

  await remove("Draft A").click();
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(draft(page, "Draft A")).toHaveCount(0);
  await expect(draft(page, "Draft B")).toBeFocused();
  await page.reload();
  await openDrafts(page);
  await expect(draft(page, "Draft B")).toBeVisible();
  await expect(draft(page, "Draft A")).toHaveCount(0);
});

/**
 * Two drafts that leave a few hundred characters of the drafts' share of the
 * storage, which each engine has room for.
 */
const FULL = Object.fromEntries(
  ["One", "Two"].map((name, i) => [
    `docwalk.draft:${name}`,
    {
      markdown: `# Big ${name}\n\n${"x".repeat(1_999_700)}`,
      source: { kind: "paste" },
      edited: 1_000 + i,
    },
  ]),
);
const LONG_NOTE = `\n${"A note that finds no room. ".repeat(30)}\n`;

test("with no room left it says so, asks before the text goes, and saves once there is room", async ({
  page,
}) => {
  await seed(page, FULL);
  await ready(page, docLink(doc("Shared plan", "From a colleague.")));
  await typeAtEnd(page, LONG_NOTE);
  await expect(header(page)).toContainText("not saved in this browser");
  await expect(notice(page)).toContainText("This text is not saved in this browser");

  // Another document would drop the only copy, so docwalk asks.
  await openFile(page, "other.md", doc("Other", "The next file."));
  const question = page.getByRole("alertdialog", { name: "Discard this text?" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(docTitle(page)).toHaveText("Shared plan");

  // So does the browser, before the page goes.
  const asked = page.waitForEvent("dialog");
  // Not awaited: Chromium and Firefox never settle a reload the user declined.
  void page.reload().catch(() => undefined);
  const leave = await asked;
  expect(leave.type()).toBe("beforeunload");
  await leave.dismiss();

  await openDrafts(page);
  await expect(drafts(page).getByRole("listitem")).toHaveCount(2);
  await drafts(page).getByRole("button", { name: "Delete draft: Big One" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await saved(page);
  await expect(notice(page)).not.toContainText("not saved");
  await page.reload();
  await expect(editor(page)).toContainText("A note that finds no room.");
});

async function blockStorage(context: BrowserContext) {
  await context.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
}

test("with storage blocked the header never says the text is saved", async ({ page, context }) => {
  await blockStorage(context);
  await ready(page);
  await replaceSource(page, doc("Unsaved plan", "Typed here."));
  await expect(docTitle(page)).toHaveText("Unsaved plan");
  await expect(header(page)).toContainText("not saved in this browser");
  await expect(notice(page)).toContainText("This text is not saved in this browser");
});

test("a draft from before the list opens, and its first edit loses nothing", async ({ page }) => {
  const old = { markdown: doc("Old draft", "From the old version."), source: { kind: "paste" } };
  await seed(page, { "docwalk.draft": old });
  await ready(page);
  await expect(docTitle(page)).toHaveText("Old draft");
  await saved(page);
  await typeAtEnd(page, "\nTyped in the new version.\n");
  await saved(page);
  await page.reload();
  await expect(editor(page)).toContainText("From the old version.");
  await expect(editor(page)).toContainText("Typed in the new version.");
  // One draft, not the old one beside its own next version.
  await expect(page.getByRole("button", { name: /^Drafts/ })).toHaveCount(0);
});
