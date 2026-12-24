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

/** The left edge of `words` in the text of `block`, in page pixels. */
const leftOf = (block: Locator, words: string) =>
  block.evaluate((el, text) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const at = node.data.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      return range.getBoundingClientRect().left;
    }
    throw new Error(`no "${text}"`);
  }, words);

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
