import { expect, test, type Locator } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * Arabic and Hebrew text (decision 234). A sentence with an English word in it is put
 * together by the paragraph's direction, so set from left to right it read in the wrong
 * order: the sentence's end stood where its reader starts.
 */

const DOC = [
  "# عرض",
  "## مقدمة\n\nالبداية مع English ثم النهاية.\n\n- عنصر `code()`\n\n  ```js\n  const a = 1;\n  ```",
  "## Next\n\nEnglish first ثم الباقي.\n\n- item",
].join("\n\n");

/** How far each of `words` starts from the left edge of `block`, all read in one step. */
const leftsOf = (block: Locator, ...words: string[]) =>
  block.evaluate((el, texts) => {
    // Monaco puts new lines in place of the ones it drew first; an old one has no place at all.
    if (!el.isConnected) throw new Error("drawn anew");
    const from = el.getBoundingClientRect().left;
    return texts.map((text) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const at = node.data.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + text.length);
        return range.getBoundingClientRect().left - from;
      }
      throw new Error(`no "${text}"`);
    });
  }, words);

const leftOf = async (block: Locator, word: string) => (await leftsOf(block, word))[0]!;

test("a right-to-left sentence with an English word in it reads in its order", async ({ page }) => {
  await ready(page, docLink(DOC));
  const slides = page.locator(".reveal .slides > section.present .docwalk-slide-body");
  await page.locator(".docwalk-outline-item").nth(1).click();
  await expect(slides).toContainText("البداية");
  const inEveryView = async (body: Locator) => {
    const sentence = body.locator("p", { hasText: "البداية" });
    const [start, english, end] = [
      await leftOf(sentence, "البداية"),
      await leftOf(sentence, "English"),
      await leftOf(sentence, "النهاية"),
    ];
    expect(start).toBeGreaterThan(english);
    expect(english).toBeGreaterThan(end);
    // The bullet's side: the item's text ends where the list's padding starts.
    await expect(body.locator("ul", { hasText: "عنصر" })).toHaveCSS("direction", "rtl");
    // Code keeps its own order, in a line and as a block inside the list.
    const code = body.locator("code", { hasText: "code()" });
    expect(await leftOf(code, "code")).toBeLessThan(await leftOf(code, "()"));
    await expect(body.locator("pre")).toHaveCSS("direction", "ltr");
    await expect(body.locator("pre")).toHaveCSS("text-align", "start");
  };
  await inEveryView(slides);

  await page.locator(".docwalk-outline-item").nth(2).click();
  await expect(slides).toContainText("English first");
  const left = slides.locator("p");
  expect(await leftOf(left, "English")).toBeLessThan(await leftOf(left, "الباقي"));
  await expect(slides.locator("ul")).toHaveCSS("direction", "ltr");

  await page.getByRole("radio", { name: "Document" }).click();
  await inEveryView(page.locator(".docwalk-document"));
});

/**
 * Where text is named or edited rather than read as a paragraph (decisions 266 and 267): the
 * outline, a table on a slide and both editors, in the built app.
 */

const NAME = "الدفع عبر API الجديد";
const TABLE_DOC = [
  "# Ledger",
  `## ${NAME}`,
  "| السعر هو 5 USD اليوم | n |\n| --- | --- |\n| מחיר code() הוא 42 | 1 |",
  "```text\nالسعر(cost)\n```",
].join("\n\n");

/** The words are drawn from the right, in the order they are read. */
async function expectFromRight(block: Locator, ...words: string[]) {
  await expect(async () => {
    const lefts = await leftsOf(block, ...words);
    expect(lefts).toEqual(lefts.toSorted((a, b) => b - a));
  }).toPass({ timeout: 5000 });
}

test("the outline, a slide's table and both editors read right-to-left text", async ({ page }) => {
  await ready(page, docLink(TABLE_DOC));
  const named = page.locator(".docwalk-outline-item").nth(1);
  await expectFromRight(named.locator(".docwalk-outline-title"), "الدفع", "API", "الجديد");
  await named.click();
  const slide = page.locator(".reveal .slides > section.present .docwalk-slide-body");
  await expect(slide.locator("table")).toBeVisible();
  await expectFromRight(slide.locator("th").first(), "السعر", "USD", "اليوم");
  await expectFromRight(slide.locator("td").first(), "מחיר", "code()", "42");
  // The columns stay where GitHub puts them.
  const [first, second] = [
    await slide.locator("th").nth(0).boundingBox(),
    await slide.locator("th").nth(1).boundingBox(),
  ];
  expect(first!.x).toBeLessThan(second!.x);

  const editorReads = async (lines: Locator) => {
    const heading = lines.filter({ hasText: "##" });
    await expectFromRight(heading, "الدفع", "API", "الجديد");
    // A line of code starts at the left, where the block does: read from the right, its bracket
    // would stand there instead of its first word.
    const code = lines.filter({ hasText: "(cost)" });
    await expect(async () => {
      expect(await leftOf(code, "السعر")).toBeLessThan(12);
    }).toPass({ timeout: 5000 });
  };
  await editorReads(page.locator(".cm-line"));
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitemradio", { name: "Monaco" }).click();
  await expect(page.locator(".monaco-editor .view-lines")).toContainText("API");
  await editorReads(page.locator(".monaco-editor .view-line"));
});
