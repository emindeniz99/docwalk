import { readFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { docTitle, fakeWorker, opfsTest as test, outline, ready } from "./helpers";

/**
 * A folder's files as one deck (decision 215) in the assembled app. The
 * module tests hold the joined text and the workspace hook; here the pieces
 * that read that text (slides, links, presenter window, a follower, a share
 * link, an export) must agree on one deck, and the way back to a file must
 * be one press.
 */

const FILES = {
  "README.md": "# Decisions\n\nStart with [Postgres](0002-use-postgres.md#why).\n",
  "0001-record-decisions.md":
    "# 1. Record decisions\n\nDate: 2026-01-01\n\n## Why\n\nWe forget.[^1]\n\n## What\n\nOne file each.\n\n[^1]: Often.\n",
  "0002-use-postgres.md":
    "# 2. Use Postgres\n\nDate: 2026-01-02\n\n## Why\n\nRead [the first record](./0001-record-decisions.md).[^1]\n\n## What\n\nPostgres 18.\n\n[^1]: Boring.\n\n```sql\nselect 1;",
  "0010-drop-redis.md": "Superseded nothing.\n\n## Why\n\nOne store is enough.\n",
};
const TITLES = [
  "Decisions",
  "1. Record decisions",
  "Why",
  "What",
  "2. Use Postgres",
  "Why",
  "What",
  "0010-drop-redis",
  "Why",
];

/** Puts `files` into the browser workspace's folder `adr`, past the app. */
async function write(page: Page, files: Record<string, string | number[]>, folder = "adr") {
  await page.evaluate(
    async ([into, entries]) => {
      const top = await navigator.storage.getDirectory();
      const root = await top.getDirectoryHandle("docwalk-workspace", { create: true });
      const adr = await root.getDirectoryHandle(into, { create: true });
      for (const [name, text] of entries) {
        const stream = await (await adr.getFileHandle(name, { create: true })).createWritable();
        await stream.write(typeof text === "string" ? text : new Uint8Array(text));
        await stream.close();
      }
    },
    [folder, Object.entries(files)] as const,
  );
}

/** Opens a folder's files as one deck from its menu, and waits for its slides. */
async function openFolder(page: Page, folder: string, slides: number) {
  await page.getByRole("treegrid").getByRole("row", { name: folder, exact: true }).hover();
  await page.getByRole("button", { name: `Actions for ${folder}` }).click();
  await page.getByRole("menuitem", { name: "Open files as one deck" }).click();
  await expect(docTitle(page)).toHaveText(folder);
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(slides);
}

async function openDeck(page: Page) {
  await ready(page);
  await write(page, FILES);
  await page.reload();
  await openFolder(page, "adr", TITLES.length);
}

const counter = (page: Page) => page.locator(".docwalk-preview-count strong");
const files = (page: Page) => page.getByRole("region", { name: "Files in this deck" });
const slide = (page: Page) => page.locator(".reveal .slides > section.present");
/** Section titles in the outline, without their page counts. */
const titles = async (page: Page) => (await outline(page)).map((t) => t.split("\n")[0]);

test("a folder opens as one deck, links go to slides, and a press opens the file", async ({
  page,
}) => {
  await openDeck(page);
  expect(await titles(page)).toEqual(TITLES);
  await expect(page.locator(".docwalk-source-banner")).toHaveText("4 files as one deck, read-only");

  // No editor for a text that is in no file, no comments, and no serious a11y finding.
  await expect(page.locator(".cm-content")).toHaveCount(0);
  await expect(page.locator("[data-comments-toggle]")).toHaveCount(0);
  await expect(files(page).getByRole("button")).toHaveText([
    "README.md",
    "0001-record-decisions.md",
    "0002-use-postgres.md",
    "0010-drop-redis.md",
  ]);
  const axe = await new AxeBuilder({ page }).include(".docwalk-source").analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  // The README's link to the second record's "Why" passes the first record's own "Why".
  await slide(page).getByRole("link", { name: "Postgres" }).click();
  await expect(slide(page)).toContainText("Boring.");
  await expect(counter(page)).toHaveText("6 / 9");
  await expect(page).toHaveURL(/#0002-use-postgres~why\/1$/);
  await expect(files(page).locator('[aria-current="true"]')).toHaveText("0002-use-postgres.md");

  await files(page).getByRole("button", { name: "0010-drop-redis.md" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".docwalk-ws-banner")).toContainText("adr/0010-drop-redis.md");
  await expect(page.locator(".cm-content")).toContainText("One store is enough.");
  // The button is gone with its pane: focus stays where the file now is, one Tab from its text.
  await expect(page.getByRole("region", { name: "Markdown source" })).toBeFocused();
});

test("a file that cannot be read is named beside the files of the deck", async ({ page }) => {
  await ready(page);
  await write(page, { "a.md": "# A\n", "b.md": "# B\n", "._a.md": [0, 5, 22, 7, 255] });
  await page.reload();
  await openFolder(page, "adr", 2);
  await expect(files(page).getByRole("button")).toHaveText(["a.md", "b.md"]);
  await expect(files(page)).toContainText("1 file is not in the deck:");
  await expect(files(page).getByRole("listitem").last()).toContainText("adr/._a.md: ");
  const axe = await new AxeBuilder({ page }).include(".docwalk-source").analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

test("MADR files with a status on top each open with one title slide", async ({ page }) => {
  // Read as Markdown, each block was a slide of its own and its title one more.
  const madr = (title: string) =>
    `---\nstatus: accepted\ndate: 2026-01-02\n---\n\n${adr(title, `why ${title}`)}`;
  await ready(page);
  await write(page, {
    "0001-one.md": madr("One"),
    "0002-two.md": madr("Two"),
    "0003-three.md": "---\ntitle: Three\nstatus: draft\n---\n\n## Context\n\nwhy three\n",
  });
  await page.reload();
  await openFolder(page, "adr", 8);
  expect(await titles(page)).toEqual([
    "One",
    "Context",
    "Decision",
    "Two",
    "Context",
    "Decision",
    "Three",
    "Context",
  ]);
  await page.getByRole("option", { name: /^Three/ }).click();
  await expect(files(page).locator('[aria-current="true"]')).toHaveText("0003-three.md");
  // The metadata of one file would stand for the whole deck: it shows on opening the file.
  await page.getByRole("radio", { name: "Document" }).click();
  await expect(page.locator(".docwalk-document h1")).toHaveText(["One", "Two", "Three"]);
  await expect(page.locator(".docwalk-front-matter")).toHaveCount(0);
  await expect(page.locator(".docwalk-document-pane")).not.toContainText("accepted");
});

test("a reload while presenting comes back to the deck, on the slide it left", async ({ page }) => {
  await openDeck(page);
  await page.getByRole("option", { name: /^2\. Use Postgres/ }).click();
  await expect(counter(page)).toHaveText("5 / 9");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await page.keyboard.press("ArrowRight");
  await expect(counter(page)).toHaveText("6 / 9");
  await page.reload();
  await expect(docTitle(page)).toHaveText("adr");
  await expect(counter(page)).toHaveText("6 / 9", { timeout: 30_000 });
});

test("the deck follows a file changed in another tab, on the slide shown", async ({
  page,
  context,
}) => {
  await openDeck(page);
  await page.getByRole("option", { name: /^0010-drop-redis/ }).click();
  await expect(counter(page)).toHaveText("8 / 9");
  const other = await context.newPage();
  await ready(other);
  await write(other, { "0009-new.md": "# 9. New\n\nAdded elsewhere.\n" });
  await other.close();
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect(counter(page)).toHaveText("9 / 10", { timeout: 30_000 });
  await expect(slide(page)).toContainText("Superseded nothing.");
});

const marks = (page: Page) => page.locator(".docwalk-annotate-draw > *").filter({ visible: true });

/** One pen stroke on the slide or whiteboard on screen; the pen must be chosen. */
async function draw(page: Page) {
  const r = (await page.locator(".docwalk-annotate").boundingBox())!;
  await page.mouse.move(r.x + r.width * 0.3, r.y + r.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.6, r.y + r.height * 0.6, { steps: 12 });
  await page.mouse.up();
  await expect(marks(page)).toHaveCount(1);
}

/** One decision record; every one has the same headings. */
const adr = (title: string, why: string) =>
  `# ${title}\n\nIntro.\n\n## Context\n\n${why}\n\n## Decision\n\nDone.\n`;

test("a file added before the one on screen leaves the presenter, marks and chosen slides there", async ({
  page,
}) => {
  await ready(page);
  await write(page, { "0001.md": adr("One", "why one"), "0003.md": adr("Three", "why three") });
  await page.reload();
  await openFolder(page, "adr", 6);
  await page
    .getByRole("option", { name: /^Context/ })
    .nth(1)
    .click();
  await expect(slide(page)).toContainText("why three");
  const url = page.url();
  await page.getByRole("radio", { name: "Pen" }).click();
  await draw(page);
  await write(page, { "0002.md": adr("Two", "why two") });
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(9);
  await expect(counter(page)).toHaveText("8 / 9");
  await expect(slide(page)).toContainText("why three");
  expect(page.url()).toBe(url);
  await expect(marks(page)).toHaveCount(1);
  // The new file's Context has the address this one's would have had by position.
  await page
    .getByRole("option", { name: /^Context/ })
    .nth(1)
    .click();
  await expect(slide(page)).toContainText("why two");
  await expect(marks(page)).toHaveCount(0);

  // A link that chooses this slide shows it too, after one more file came in before it.
  await write(page, { "0000.md": adr("Zero", "why zero") });
  await page.goto(`${new URL(url).pathname}?sections=0003~context`);
  await page.reload();
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(1);
  await expect(slide(page)).toContainText("why three");
});

test("a frame moved on the map stays with its file's heading when a file comes in", async ({
  page,
}) => {
  await ready(page);
  await write(page, { "0001.md": adr("One", "why one"), "0003.md": adr("Three", "why three") });
  await page.reload();
  await openFolder(page, "adr", 6);
  await page.getByRole("radio", { name: "Map" }).click();
  const frame = (id: string) => page.locator(`[data-map-frame="${id}"]`);
  /** How far right of its file's title a frame stands. */
  const aside = async (id: string, title: string) =>
    (await frame(id).boundingBox())!.x - (await frame(title).boundingBox())!.x;
  await page
    .getByRole("option", { name: /^Context/ })
    .nth(1)
    .click();
  // The arrow keys move the current frame while arranging.
  await page.getByRole("button", { name: "Arrange frames" }).click();
  const before = await aside("0003~context", "0003~three");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => aside("0003~context", "0003~three")).toBeGreaterThan(before);
  await write(page, { "0002.md": adr("Two", "why two") });
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect(frame("0002~context")).toBeVisible();
  await expect.poll(() => aside("0003~context", "0003~three")).toBeGreaterThan(before);
  expect(await aside("0002~context", "0002~two")).toBeCloseTo(before, 0);
});

test("the document view shows every file, though one leaves its fence open", async ({ page }) => {
  await openDeck(page);
  await page.getByRole("radio", { name: "Document" }).click();
  const article = page.locator(".docwalk-document");
  await expect(article.locator("h1")).toHaveText([
    "Decisions",
    "1. Record decisions",
    "2. Use Postgres",
    "0010-drop-redis",
  ]);
  await expect(article.locator(".footnotes li, [data-footnotes] li")).toHaveCount(2);
});

test("marks and a whiteboard of one deck never show on another", async ({ page }) => {
  await ready(page);
  // Two folders made from one template: the same headings, the same text.
  const template = "# Title\n\n## Context\n\nTBD\n";
  await write(page, { "a.md": template, "b.md": "# End of one\n" }, "one");
  await write(page, { "a.md": template, "b.md": "# End of two\n" }, "two");
  await page.reload();
  const openContext = async (folder: string) => {
    await page.getByRole("treegrid").getByRole("row", { name: folder, exact: true }).hover();
    await page.getByRole("button", { name: `Actions for ${folder}` }).click();
    await page.getByRole("menuitem", { name: "Open files as one deck" }).click();
    // The title changes before the deck does: go by the outline, once its slides are up.
    await expect(page.getByRole("option", { name: `End of ${folder}` })).toBeVisible();
    await expect(page.locator(".reveal.ready")).toHaveCount(1);
    await page.getByRole("option", { name: /^Context/ }).click();
    await expect(page).toHaveURL(/#a~context\/1$/);
    await expect(slide(page)).toContainText("TBD");
  };
  const board = async (open: number) => {
    await page.locator(".reveal").focus();
    await page.keyboard.press("w");
    await expect(page.locator(".docwalk-annotate[data-board]")).toHaveCount(open);
  };

  await openContext("one");
  await page.getByRole("radio", { name: "Pen" }).click();
  await draw(page);
  await page.getByRole("radio", { name: "Pen" }).click();
  await board(1);
  await draw(page);
  await board(0);

  await openContext("two");
  await expect(marks(page)).toHaveCount(0);
  await board(1);
  await expect(marks(page)).toHaveCount(0);
});

test("a shared link and the HTML export hold the same slides as the deck", async ({
  page,
  context,
}) => {
  await openDeck(page);
  await page.getByRole("button", { name: "Share" }).click();
  const url = await page.getByRole("textbox", { name: "Link" }).inputValue();
  await page.keyboard.press("Escape");
  expect(url).not.toContain("adr");
  const recipient = await context.newPage();
  await ready(recipient, url);
  await expect(recipient.locator(".docwalk-outline-item")).toHaveCount(TITLES.length);
  expect(await titles(recipient)).toEqual(TITLES);
  // Titled after the folder, not after its first file (decision 265).
  await expect(recipient.locator(".docwalk-doc-title strong")).toHaveText("adr");
  await recipient.close();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Download HTML", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("adr.html");
  const html = await readFile(await file.path(), "utf8");
  expect((html.match(/class="docwalk-export-page"/g) ?? []).length).toBe(TITLES.length);
});

test("the presenter window and a follower show the deck the presenter sees", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await fakeWorker(context);
  await openDeck(page);
  await page.getByRole("option", { name: /^2\. Use Postgres/ }).click();
  await expect(counter(page)).toHaveText("5 / 9");

  const popup = context.waitForEvent("page");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  await expect(presenter.locator(".docwalk-presenter-current .docwalk-presenter-title")).toHaveText(
    "2. Use Postgres",
    { timeout: 30_000 },
  );
  await presenter.close();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = page.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  const follower = await context.newPage();
  await ready(follower, followUrl);
  await expect(counter(follower)).toHaveText("5 / 9");
  await expect(follower.locator(".docwalk-doc-title strong")).toHaveText("adr");
  await expect(slide(follower)).toContainText("2. Use Postgres");

  // A file that comes in before the slide on screen moves neither the presenter nor the follower.
  await write(page, { "0001-a-new.md": adr("Between", "why between") });
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect(counter(page)).toHaveText("8 / 12");
  await expect(slide(page)).toContainText("2. Use Postgres");
  await expect(counter(follower)).toHaveText("8 / 12", { timeout: 30_000 });
  await expect(slide(follower)).toContainText("2. Use Postgres");
});
