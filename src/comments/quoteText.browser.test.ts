import { afterEach, beforeAll, describe, expect, test } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import fixture from "../../fixtures/ledger-redesign.md?raw";
import { renderDiagrams } from "../deck/mermaid";
import { paginateSlide } from "../deck/paginate";
import { purifyHtml } from "../deck/purify";
import { buildSlides } from "../deck/slides";
import { loadedEmoji, renderEmoji } from "../render/emoji";
import { highlightCode } from "../render/highlight";
import { renderMath } from "../render/math";
import { nodesToHtml } from "../render/toHtml";
import { headingIds, parseMarkdown, sectionize } from "../sectioning/sectionize";
import { buildAnchorIndex, type AnchorIndex } from "./anchors";
import { findQuote } from "./quotes";
import { keptTexts, quoteOf, quoteRanges, readText, textUnderHeadings } from "./quoteText";
import { parseCommentsText, serializeComments } from "./schema";
import type { Quote } from "./types";

/**
 * A comment on words is taken on one surface (a slide, the document view) and
 * shown on both, in this browser and in another (decision 208). So every surface
 * must read the same text under a heading, whatever docwalk adds to a page:
 * drawn formulas and diagrams, "· continued" titles, repeated table headers,
 * footnote numbers that restart on each slide, titles in the UI language.
 */

const LONG = Array.from({ length: 40 }, (_, i) => `| row ${i} | value ${i} |`).join("\n");

const DOC = `Words before the first heading.

# Ledger :rocket:

Intro with **bold**, \`code\` and a [link](https://example.com).

## Storage

We keep every entry in one table[^one]. The size is $x^2$ bytes, at most.
Soft-wrapped line.

> [!NOTE]
> Alerts hold text too.

- first item
- second item with
  two lines

\`\`\`ts
const table = "entries";
// one
\`\`\`

\`\`\`mermaid
flowchart LR
  a[Alpha] --> b[Beta]
\`\`\`

After the diagram.

$$
\\frac{a}{b}
$$

## Rows

Long table, split over pages:

| Name | Value |
| ---- | ----- |
${LONG}

Text after the table.

---

A part after a break.

### Detail

<details><summary>More</summary>Hidden words.</details>

[^one]: A footnote with words.
`;

afterEach(() => {
  document.body.replaceChildren();
  getSelection()?.removeAllRanges();
});

async function draw(el: HTMLElement) {
  await Promise.all([renderDiagrams(el), renderMath(el), renderEmoji(el), highlightCode(el)]);
}

/** Both surfaces of a document, finished the way the app finishes them, and its index. */
async function render(markdown: string) {
  const root = parseMarkdown(markdown);
  const plan = sectionize(root);
  const article = document.createElement("article");
  article.className = "docwalk-document";
  article.append(purifyHtml(nodesToHtml(root.children, { headingIds: headingIds(root) })));
  const stage = document.createElement("div");
  stage.className = "slides";
  const slides = buildSlides(plan, { agenda: true });
  stage.append(...slides);
  document.body.append(article, stage);
  await Promise.all([draw(article), draw(stage)]);
  const pages = slides.flatMap((s) => paginateSlide(s, { size: { width: 1280, height: 720 } }));
  stage.replaceChildren(...pages);
  // Read last, as in the app: the emoji list is in by then.
  const index = buildAnchorIndex(
    root,
    plan,
    textUnderHeadings(root, plan, loadedEmoji(), markdown),
  );
  return { article, stage, pages, index };
}

type Rendered = Awaited<ReturnType<typeof render>>;

/** Selects `words` as they stand in one text node under `surface` and returns the live range. */
function select(surface: ParentNode & Node, words: string, endWords = words): Range {
  const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let started = false;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!started && node.data.includes(words)) {
      range.setStart(node, node.data.indexOf(words));
      started = true;
    }
    if (started && node.data.includes(endWords)) {
      range.setEnd(node, node.data.indexOf(endWords) + endWords.length);
      return range;
    }
  }
  throw new Error(`${words} … ${endWords} is not on the page`);
}

const shown = (surface: HTMLElement, index: AnchorIndex, slug: string, quote: Quote) =>
  quoteRanges(surface, index, [{ kind: "heading", slug, quote }])[0]!.map(String);

describe("the text under a heading", () => {
  let doc: Rendered;
  beforeAll(async () => {
    doc = await render(DOC);
  });

  test("the document covers what docwalk adds to a page", () => {
    // Otherwise the next test could pass because nothing was added.
    expect(doc.pages.filter((p) => p.dataset["docwalkId"] === "rows").length).toBeGreaterThan(1);
    expect(doc.pages.some((p) => p.querySelector(".docwalk-continued"))).toBe(true);
    expect(doc.article.querySelectorAll("math")).toHaveLength(2);
    expect(doc.article.querySelector(".docwalk-diagram svg")).not.toBeNull();
    expect(doc.stage.textContent).toContain("🚀");
    expect(doc.stage.querySelector('[data-kind="agenda"]')).not.toBeNull();
  });

  test("the slides, the document view and the source read the same", () => {
    const { article, stage, index } = doc;
    expect(index.headings.map((h) => h.slug)).toEqual([
      "ledger-rocket",
      "storage",
      "rows",
      "detail",
    ]);
    const onArticle = readText(article, index);
    const onStage = readText(stage, index);
    for (const { slug } of index.headings) {
      const text = index.textUnder!(slug);
      expect(onArticle.get(slug)?.text).toBe(text);
      expect(onStage.get(slug)?.text).toBe(text);
    }
    expect(index.textUnder!("nowhere")).toBe("");
  });

  test("an edit reads again the heading it is under, and all of them when a link's target changes", () => {
    // 500 comments under 100 headings: rendering all of them again held up every keystroke.
    const kept = keptTexts();
    const read = (markdown: string) => {
      const root = parseMarkdown(markdown);
      const text = textUnderHeadings(root, sectionize(root), null, markdown, kept);
      return [text("a"), text("b")];
    };
    const doc = "## A\n\nOne [two].\n\n## B\n\nThree.\n";
    expect(read(doc)).toEqual(["A One [two].", "B Three."]);
    for (const source of kept.texts.keys()) kept.texts.set(source, "kept");
    expect(read(doc.replace("Three", "Four"))).toEqual(["kept", "B Four."]);
    // The same source reads differently once its link has a target.
    expect(read(`${doc}\n[two]: https://example.com\n`)).toEqual(["A One two.", "B Three."]);
  });

  test("holds words, with a sign where a formula or a diagram stands, and nothing docwalk wrote", () => {
    const { index } = doc;
    expect(index.textUnder!("ledger-rocket")).toBe(
      "Words before the first heading. Ledger 🚀 Intro with bold, code and a link.",
    );
    expect(index.textUnder!("storage")).toBe(
      "Storage We keep every entry in one table. The size is … bytes, at most. Soft-wrapped line. " +
        "Alerts hold text too. first item second item with two lines " +
        'const table = "entries"; // one … After the diagram. …',
    );
    expect(index.textUnder!("detail")).toBe("Detail More Hidden words.");
  });
});

test("the shipped fixture reads the same on every surface", async () => {
  const { article, stage, index } = await render(fixture);
  const onArticle = readText(article, index);
  const onStage = readText(stage, index);
  for (const { slug } of index.headings) {
    const text = index.textUnder!(slug);
    expect(text.length).toBeGreaterThan(0);
    expect(onArticle.get(slug)?.text).toBe(text);
    // A heading above the slide level with no text of its own is only a breadcrumb there (15).
    expect(onStage.get(slug)?.text ?? text).toBe(text);
  }
});

describe("taking and showing the words", () => {
  test("a selection on a slide is found in the document view, and the other way round", async () => {
    const { article, stage, index } = await render(DOC);
    const fromSlide = quoteOf(select(stage, "one table"), stage, index);
    expect(fromSlide).toMatchObject({ slug: "storage", quote: { text: "one table" } });
    expect(shown(article, index, "storage", fromSlide!.quote!)).toEqual(["one table"]);
    const fromArticle = quoteOf(select(article, "value 39"), article, index);
    expect(shown(stage, index, "rows", fromArticle!.quote!)).toEqual(["value 39"]);
  });

  test("a selection across blocks, inline marks, a formula and a page break is one quote", async () => {
    const { article, stage, index } = await render(DOC);
    const inline = quoteOf(select(article, "with ", "code"), article, index)!;
    expect(inline.quote!.text).toBe("with bold, code");
    // One range for each piece of text, so no title or header between two pages is tinted.
    expect(shown(article, index, "ledger-rocket", inline.quote!)).toEqual([
      "with ",
      "bold",
      ", ",
      "code",
    ]);

    const formula = quoteOf(select(article, "The size", "at most"), article, index)!;
    expect(formula.quote!.text).toBe("The size is … bytes, at most");

    const first = [...stage.querySelectorAll<HTMLElement>('[data-docwalk-id="rows"]')][0]!;
    const lastRow = [...first.querySelectorAll("td")].at(-1)!.textContent;
    const nextRow = `row ${Number(lastRow.replace("value ", "")) + 1}`;
    const across = quoteOf(select(article, lastRow, nextRow), article, index)!;
    expect(across.quote!.text).toBe(`${lastRow} ${nextRow}`);
    expect(shown(stage, index, "rows", across.quote!)).toEqual([lastRow, nextRow]);
  });

  test("a selection that runs past a slide's edge stops at the slides nobody sees", async () => {
    const { stage, index } = await render("## A\n\nFirst words.\n\n---\n\nUnseen words.\n");
    stage.querySelectorAll<HTMLElement>("[data-docwalk-id]")[1]!.hidden = true;
    const range = select(stage, "words");
    range.setEndAfter(stage);
    expect(quoteOf(range, stage, index)?.quote?.text).toBe("words.");
  });

  test("a control character near the words does not make the comment unreadable", async () => {
    // Terminal output has them. The schema refuses one, and with it the comment or the whole link.
    const { article, index } = await render(
      "## Logs\n\n```\n\u001b[31merror\u001b[0m in the output\n```\n",
    );
    const anchor = quoteOf(select(article, "output"), article, index)!;
    const comment = { id: "a", anchor, text: "x", created: 1, updated: 1, resolved: false };
    expect(parseCommentsText(serializeComments([comment]))).toMatchObject({ comments: [comment] });
    expect(shown(article, index, "logs", anchor.quote!)).toEqual(["output"]);
  });

  test("a selection over two headings keeps the part under the first", async () => {
    const { article, index } = await render("## One\n\nFirst words.\n\n## Two\n\nSecond words.\n");
    const anchor = quoteOf(select(article, "words", "Second"), article, index);
    expect(anchor).toMatchObject({ slug: "one", quote: { text: "words." } });
  });

  test("so it offers nothing when that part cannot be found again, not the part under the next", async () => {
    // The reader began the selection there; a comment on what follows would be about other words.
    const { article, index } = await render(
      `## One\n\n${"yes ".repeat(200)}end\n\n## Two\n\nSecond words.\n`,
    );
    const range = select(article, "Second");
    const same = article.querySelector("p")!.firstChild as Text;
    // Cut at 300 characters, it is "yes" in the middle of "yes".
    range.setStart(same, 400);
    expect(quoteOf(range, article, index)).toBeNull();
  });

  test("words in a heading and above the first one take a comment", async () => {
    const { article, index } = await render(DOC);
    expect(quoteOf(select(article, "Storage"), article, index)).toMatchObject({
      slug: "storage",
      quote: { text: "Storage" },
    });
    expect(quoteOf(select(article, "before the first"), article, index)).toMatchObject({
      slug: "ledger-rocket",
      quote: { text: "before the first" },
    });
  });

  test("a footnote, a diagram, a title docwalk repeats and a document without headings offer nothing", async () => {
    const { article, stage, index } = await render(DOC);
    expect(quoteOf(select(article, "footnote with"), article, index)).toBeNull();
    const diagram = document.createRange();
    diagram.selectNodeContents(article.querySelector(".docwalk-diagram svg")!);
    expect(quoteOf(diagram, article, index)).toBeNull();
    const continued = document.createRange();
    continued.selectNodeContents(stage.querySelector(".docwalk-part-title")!);
    expect(quoteOf(continued, stage, index)).toBeNull();
    const plain = await render("Only words, no heading.\n");
    expect(quoteOf(select(plain.article, "words"), plain.article, plain.index)).toBeNull();
  });

  test("a deck that leaves the words out shows none, not the same words elsewhere", async () => {
    const first = "## A\n\nSome clients retry the call twice before giving up.\n";
    const old = await render(first);
    const quote = quoteOf(select(old.article, "the call"), old.article, old.index)!.quote!;
    // Later a second part says it again, with other words before it.
    const { stage, index } = await render(
      `${first}\n---\n\nWorkers make the call twice before giving up.\n`,
    );
    const text = index.textUnder!("a");
    expect(findQuote(text, quote)?.start).toBe(text.indexOf("the call"));
    expect(shown(stage, index, "a", quote)).toEqual(["the call"]);
    // The reader presents only the part after the break: the first part has no slide.
    stage.querySelector("[data-docwalk-id]")!.remove();
    expect(stage.textContent).toContain("the call");
    expect(shown(stage, index, "a", quote)).toEqual([]);
  });

  test("taking and showing words adds nothing to the page", async () => {
    // Pages feed pagination, saved marks and the exports (decisions 94 and 105).
    const { stage, index } = await render(DOC);
    const before = stage.innerHTML;
    const anchor = quoteOf(select(stage, "one table"), stage, index)!;
    shown(stage, index, "storage", anchor.quote!);
    expect(stage.innerHTML).toBe(before);
  });
});
