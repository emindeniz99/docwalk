import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, replaceSource } from "./helpers";

/**
 * Comments on selected words (decision 208), in the built app on all three
 * engines: selection events, the Custom Highlight API and the place of a
 * browser's own selection menu are where they differ.
 */

const DOC = [
  "# Ledger plan",
  "",
  "## Storage",
  "",
  "We keep every entry in one table. Writes go to the primary, reads go to a replica.",
  "",
  "| Store | Copies |",
  "| ----- | ------ |",
  "| Redis | none   |",
  "",
  "## Risks",
  "",
  "The replica lags by a second at most.",
  "",
].join("\n");

const panel = (page: Page) => page.getByRole("complementary", { name: "Comments" });
const button = (page: Page) => page.getByRole("button", { name: "Comment on the selected text" });
const outlineItem = (page: Page, text: string) =>
  page.locator(".docwalk-outline-item", { hasText: text });

/** Goes to the slide of `section` and waits for it. */
async function goTo(page: Page, section: string) {
  await outlineItem(page, section).click();
  await expect(page.locator(".reveal .slides > section.present")).toHaveAttribute(
    "data-title",
    section,
  );
}

/** Opens DOC on the slide of `section`. */
async function openAt(page: Page, section: string, path = docLink(DOC)) {
  await ready(page, path);
  await goTo(page, section);
}

/** The part of the page a reader selects in: the slide on screen, or the document view. */
const SLIDE = ".reveal .slides > section.present .docwalk-slide-body";
const ARTICLE = ".docwalk-document";

/** Selects `words`, which stand in one text node, as a drag over them would leave them. */
async function select(page: Page, words: string, within = SLIDE) {
  await page.locator(within).evaluate((root, text) => {
    // A press on the page takes the focus from a text box.
    (document.activeElement as HTMLElement | null)?.blur();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text) {
      const at = node.data.indexOf(text);
      if (at !== -1) {
        getSelection()!.setBaseAndExtent(node, at, node, at + text.length);
        return;
      }
    }
    throw new Error(`${text} is not on the page`);
  }, words);
}

/** The words tinted on screen, in alphabetical order. */
const tinted = (page: Page, name = "docwalk-comment-words") =>
  page.evaluate((key) => {
    const ranges = [...(CSS.highlights.get(key) ?? [])] as Range[];
    // reveal.js keeps the boxes of a slide it hides.
    return ranges
      .filter((r) => !r.startContainer.parentElement!.closest("[hidden], [inert]"))
      .map((r) => r.toString())
      .toSorted();
  }, name);

const selectionBox = (page: Page) =>
  page.evaluate(() => {
    const { left, top, right, bottom } = getSelection()!.getRangeAt(0).getBoundingClientRect();
    return { left, top, right, bottom };
  });

async function writeComment(page: Page, text: string) {
  const box = page.getByRole("textbox", { name: "New comment" });
  await expect(box).toBeFocused();
  await page.keyboard.type(text);
  await page.getByRole("button", { name: "Add comment" }).click();
}

/** The middle of the first tinted place on screen. */
const tintedPoint = (page: Page) =>
  page.evaluate(() => {
    const ranges = [...(CSS.highlights.get("docwalk-comment-words") ?? [])] as Range[];
    const box = ranges.flatMap((r) => [...r.getClientRects()]).find((b) => b.width > 0)!;
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });

test("comment on words of a slide, and the reader of the link sees them marked", async ({
  page,
  browser,
}) => {
  await openAt(page, "Storage");
  await expect(button(page)).toHaveCount(0);
  await select(page, "one table");
  await expect(button(page)).toBeVisible();
  // Near the words, never on them.
  const words = await selectionBox(page);
  const box = (await button(page).boundingBox())!;
  expect(box.y >= words.bottom || box.y + box.height <= words.top).toBe(true);
  expect(Math.min(Math.abs(box.y - words.bottom), Math.abs(words.top - box.y))).toBeLessThan(60);

  await button(page).click();
  await expect(panel(page).getByText("About these words")).toBeVisible();
  await expect(panel(page).locator("form")).toContainText("“one table”");
  // The selection goes as the text box takes focus: the words stay marked while the reader writes.
  await expect.poll(() => tinted(page, "docwalk-comment-words-active")).toEqual(["one table"]);
  await writeComment(page, "Two tables, since March.");
  const item = panel(page).locator(".docwalk-comments-item");
  await expect(item).toContainText("“one table”");
  await expect.poll(() => tinted(page)).toEqual(["one table"]);
  // The next comment is about the heading again.
  await expect(panel(page).getByText("About these words")).toHaveCount(0);
  await expect(outlineItem(page, "Storage")).toContainText("1 comment");

  await page.getByRole("button", { name: "Share" }).click();
  const field = page.getByRole("dialog").getByRole("textbox", { name: "Link" });
  await expect(field).toHaveValue(/#doc=[\w-]+&c=[\w-]+$/);
  const link = await field.inputValue();
  const recipient = await browser.newContext();
  const other = await recipient.newPage();
  await openAt(other, "Storage", link);
  await expect.poll(() => tinted(other)).toEqual(["one table"]);
  await other.getByRole("radio", { name: "Document" }).click();
  await expect.poll(() => tinted(other)).toEqual(["one table"]);
  await recipient.close();
});

test("a double-clicked word in the document view, and the same by keyboard and palette", async ({
  page,
}) => {
  await ready(page, docLink(DOC));
  await page.getByRole("radio", { name: "Document" }).click();
  // A real double click: the browser makes this selection, not the test.
  const point = await page.locator(ARTICLE).evaluate((root) => {
    const text = [...root.querySelectorAll("p")].at(-1)!.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, text.data.indexOf("lags"));
    range.setEnd(text, text.data.indexOf("lags") + 4);
    const box = range.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  await page.mouse.dblclick(point.x, point.y);
  await button(page).click();
  // Windows selects the space after a word too; the comment is about the word.
  await expect(panel(page).locator("form")).toContainText("“lags”");
  await writeComment(page, "Measured?");
  await expect.poll(() => tinted(page)).toEqual(["lags"]);

  await select(page, "every entry", ARTICLE);
  await expect(button(page)).toBeVisible();
  await page.keyboard.press("Control+Alt+KeyM");
  await expect(panel(page).locator("form")).toContainText("“every entry”");
  await writeComment(page, "All of them?");

  await select(page, "a replica", ARTICLE);
  await expect(button(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  // The palette's search field takes focus and with it the selection; the command still has the words.
  await page.getByRole("dialog").getByRole("searchbox").fill("selected");
  await page.keyboard.press("Enter");
  await expect(panel(page).locator("form")).toContainText("“a replica”");
  await writeComment(page, "Two.");
  await expect.poll(() => tinted(page)).toEqual(["a replica", "every entry", "lags"]);
});

test("a half-written comment keeps its words when the panel closes (decision 135)", async ({
  page,
}) => {
  // The text stays (135). Without its words it would be posted about the whole section.
  await openAt(page, "Storage");
  await select(page, "one table");
  await button(page).click();
  const box = panel(page).getByRole("textbox", { name: "New comment" });
  await box.fill("Two tab");
  await panel(page).getByRole("button", { name: "Close comments" }).click();
  // Out of sight, the words are not in hand.
  await expect.poll(() => tinted(page, "docwalk-comment-words-active")).toEqual([]);
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(box).toHaveValue("Two tab");
  await expect(panel(page).locator("form")).toContainText("“one table”");
  await expect.poll(() => tinted(page, "docwalk-comment-words-active")).toEqual(["one table"]);
  await panel(page).getByRole("button", { name: "Comment on the heading instead" }).click();
  await expect(panel(page).locator("form")).not.toContainText("“one table”");
  await expect(box).toBeFocused();
});

test("the button takes the words selected now, not those it came up for", async ({ page }) => {
  // The selection is read once it rests for 200 ms. A press sooner than that put the comment on
  // the words selected before, which the button still stood beside.
  await openAt(page, "Storage");
  await select(page, "Redis");
  await expect(button(page)).toBeVisible();
  const slide = page.locator(SLIDE);
  await slide.evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode() as Text;
    while (!node.data.includes("one table")) node = walker.nextNode() as Text;
    const at = node.data.indexOf("one table");
    getSelection()!.setBaseAndExtent(node, at, node, at + "one table".length);
    document.querySelector<HTMLElement>('[aria-label="Comment on the selected text"]')!.click();
  });
  await expect(panel(page).locator("form")).toContainText("“one table”");
});

test("words edited away while a comment is written stay with it; another document drops them", async ({
  page,
}) => {
  await openAt(page, "Storage");
  await select(page, "Redis");
  await button(page).click();
  await writeComment(page, "Why Redis?");
  await expect.poll(() => tinted(page)).toEqual(["Redis"]);
  await select(page, "one table");
  await button(page).click();
  const form = panel(page).locator("form");
  await panel(page).getByRole("textbox", { name: "New comment" }).fill("Two tables.");
  // Reading another comment on the way is not dropping the words.
  const { x, y } = await tintedPoint(page);
  await page.mouse.click(x, y);
  await expect(panel(page).locator(".docwalk-comments-item")).toBeFocused();
  await expect(form).toContainText("“one table”");

  await replaceSource(page, DOC.replace("in one table", "in a log"));
  await expect(form).toContainText("“one table”");
  await expect(form).toContainText("no longer in the text");
  await panel(page).getByRole("button", { name: "Add comment" }).click();
  await expect(panel(page).getByRole("heading", { name: "Orphaned (1)" })).toBeVisible();
  await expect(panel(page).getByText("“one table” under #storage")).toBeVisible();

  // The edited text's deck takes the place of the old one, and a selection there goes with it.
  await expect(page.locator(".reveal .slides")).toContainText("in a log");
  await goTo(page, "Storage");
  await select(page, "every entry");
  await button(page).click();
  await expect(form).toContainText("“every entry”");
  await page.evaluate(
    (hash) => {
      location.hash = hash;
    },
    new URL(docLink("# Other\n\n## Storage\n\nWe keep every entry here too.\n"), page.url()).hash,
  );
  await expect(outlineItem(page, "Other")).toBeVisible();
  await expect(form).not.toContainText("“every entry”");
});

test("words edited away orphan the comment with its words; words that come back take it back", async ({
  page,
}) => {
  await openAt(page, "Storage");
  await select(page, "one table");
  await button(page).click();
  await writeComment(page, "Is it?");
  await expect.poll(() => tinted(page)).toEqual(["one table"]);

  await replaceSource(page, DOC.replace("in one table", "in a log"));
  await expect(panel(page).getByRole("heading", { name: "Orphaned (1)" })).toBeVisible();
  await expect(panel(page).getByText("“one table” under #storage")).toBeVisible();
  // The deck follows the editor's cursor to the last slide.
  await outlineItem(page, "Storage").click();
  await expect.poll(() => tinted(page)).toEqual([]);
  await expect(outlineItem(page, "Storage")).not.toContainText("comment");

  // An edit beside the words, and a sentence before them, keep the comment on them.
  await replaceSource(page, DOC.replace("We keep every entry in", "As of March, entries sit in"));
  await expect(panel(page).getByRole("heading", { name: /^Orphaned/ })).toHaveCount(0);
  await outlineItem(page, "Storage").click();
  await expect.poll(() => tinted(page)).toEqual(["one table"]);
});

test("a click on the words opens their comment, and the quote in the panel goes to the words", async ({
  page,
}) => {
  await openAt(page, "Storage");
  // Words in a table: a click on the rest of the table still opens its focus view (87).
  await select(page, "Redis");
  await button(page).click();
  await writeComment(page, "Why Redis?");
  await expect.poll(() => tinted(page)).toEqual(["Redis"]);
  await panel(page).getByRole("button", { name: "Close comments" }).click();
  // Closing gives the focus back in the next frame; a click before that would lose it again.
  await expect(page.getByRole("button", { name: /^Comments/ })).toBeFocused();

  const { x, y } = await tintedPoint(page);
  await page.mouse.click(x, y);
  await expect(panel(page).locator(".docwalk-comments-item")).toBeFocused();
  await expect(page.locator(".docwalk-focus")).toHaveCount(0);

  await outlineItem(page, "Risks").click();
  await expect.poll(() => tinted(page)).toEqual([]);
  await panel(page).getByRole("button", { name: "“Redis”: show in the text" }).click();
  await expect(page.locator(".reveal .slides > section.present")).toHaveAttribute(
    "data-title",
    "Storage",
  );
  await expect.poll(() => tinted(page, "docwalk-comment-words-active")).toEqual(["Redis"]);

  // Resolved: nothing left to do on these words, so no tint.
  await panel(page).getByRole("button", { name: "Resolve comment" }).click();
  await expect.poll(() => tinted(page)).toEqual([]);
});

test("no button while a pen tool is on or presenting, and no tint for the audience", async ({
  page,
}) => {
  await openAt(page, "Storage");
  await select(page, "one table");
  await button(page).click();
  await writeComment(page, "Is it?");
  await panel(page).getByRole("button", { name: "Close comments" }).click();

  await page.getByRole("radio", { name: "Pen" }).click();
  await select(page, "every entry");
  // The debounce of a selection is 200 ms; a button that came would be there by now.
  await page.waitForTimeout(600);
  await expect(button(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Present" }).first().click();
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
  await expect.poll(() => tinted(page)).toEqual([]);
  await select(page, "every entry");
  await page.waitForTimeout(600);
  await expect(button(page)).toHaveCount(0);
});

test("the button and the quote pass axe, and the tint survives forced colours and is not printed", async ({
  page,
}) => {
  await openAt(page, "Storage");
  await select(page, "one table");
  await button(page).click();
  await writeComment(page, "Is it?");
  await select(page, "every entry");
  await expect(button(page)).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`)).toEqual(
    [],
  );

  await page.emulateMedia({ forcedColors: "active" });
  const { forced, tint, mark } = await page
    .locator(SLIDE)
    .locator("p")
    .first()
    .evaluate((p) => {
      const probe = document.createElement("i");
      probe.style.backgroundColor = "Mark";
      p.append(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return {
        forced: matchMedia("(forced-colors: active)").matches,
        tint: getComputedStyle(p, "::highlight(docwalk-comment-words)").backgroundColor,
        mark: colour,
      };
    });
  // Playwright's WebKit has no forced colours to turn on.
  if (forced) expect(tint).toBe(mark);

  const colour = () =>
    page
      .locator(SLIDE)
      .locator("p")
      .first()
      .evaluate((p) => getComputedStyle(p, "::highlight(docwalk-comment-words)").backgroundColor);
  await page.emulateMedia({ forcedColors: "none" });
  await expect.poll(colour).not.toBe("rgba(0, 0, 0, 0)");
  await page.emulateMedia({ media: "print" });
  await expect.poll(colour).toBe("rgba(0, 0, 0, 0)");
});

test.describe("on a 390 px touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the button leaves room for the system's menu, and the sheet gives way to the words", async ({
    page,
  }) => {
    await ready(page, docLink(DOC));
    await page.getByRole("radio", { name: "Document" }).click();
    await select(page, "every entry", ARTICLE);
    await expect(button(page)).toBeVisible();
    const words = await selectionBox(page);
    const box = (await button(page).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThanOrEqual(words.bottom);

    await button(page).tap();
    const sheet = page.getByRole("dialog", { name: "Comments" });
    await expect(sheet.locator("form")).toContainText("“every entry”");
    await writeComment(page, "All of them?");
    await sheet.getByRole("button", { name: "“every entry”: show in the text" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => tinted(page, "docwalk-comment-words-active")).toEqual(["every entry"]);
  });
});
