import { afterEach, describe, expect, test } from "vitest";
// Same fonts as the app, so measurements match what docwalk-check reads.
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { offline, prepareSlide } from "../export/pages";
import { documentHtml } from "../render/toHtml";
import { renderMath } from "../render/math";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { fitDiagrams, settled, slideBodySize } from "./measure";
import { renderDiagrams } from "./mermaid";
import { paginateSlide } from "./paginate";
import { flagPages } from "./pages";
import { buildSlides } from "./slides";

/**
 * Decision 261: docwalk-check names the line of the block that causes a finding, not the line
 * of its section. A section of forty lines told the author little. The slides therefore carry
 * each block's source line, from the parsed tree, and a note names the block that sticks out.
 */

const SIZE = { width: 1280, height: 720 };

afterEach(() => {
  document.body.replaceChildren();
});

/** The pages of `markdown`, built the way Deck builds them, with their notes. */
async function deckPages(markdown: string): Promise<HTMLElement[]> {
  const slides = buildSlides(sectionize(parseMarkdown(markdown)));
  const container = document.createElement("div");
  container.append(...slides);
  document.body.append(container);
  await renderDiagrams(container);
  await renderMath(container);
  fitDiagrams(container, slideBodySize(SIZE));
  await settled(container);
  const pages = slides.flatMap((s) => paginateSlide(s, { size: SIZE }));
  container.replaceChildren(...pages);
  flagPages(pages, SIZE);
  return pages;
}

/** The source line, counted from 1, of the first line of `markdown` that holds `text`. */
const lineOf = (markdown: string, text: string) =>
  markdown.split("\n").findIndex((line) => line.includes(text)) + 1;

/** Each flagged page's address and the line its note names. */
const blamed = (pages: HTMLElement[]) =>
  pages.flatMap((page) => {
    const note = page.querySelector<HTMLElement>(".docwalk-overflow")!;
    if (note.hidden) return [];
    const address = `${page.dataset["docwalkId"]}/${page.dataset["page"] ?? "1"}`;
    return [[address, Number(note.dataset["docwalkLine"] ?? 0)]];
  });

const lineAttrs = (root: ParentNode, selector: string) =>
  [...root.querySelectorAll<HTMLElement>(selector)].map((el) =>
    Number(el.dataset["docwalkLine"] ?? 0),
  );

const code = (lines: number) =>
  Array.from({ length: lines }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");

const chain = (n: number) =>
  [
    "flowchart LR",
    ...Array.from({ length: n }, (_, i) => `  n${i}[Step ${i}]`),
    ...Array.from({ length: n - 1 }, (_, i) => `  n${i} --> n${i + 1}`),
  ].join("\n");

describe("a slide's blocks carry their source lines", () => {
  const DOC = [
    "## Blocks",
    "",
    "A paragraph.",
    "",
    "- one",
    "- two",
    "",
    "| a | b |",
    "| - | - |",
    "| c | d |",
    "",
    "> quoted",
    "",
    "> [!NOTE]",
    "> an alert",
    "",
    "<div>",
    "<p>raw</p>",
    "</div>",
    "",
    "```js",
    "x();",
    "```",
    "",
  ].join("\n");

  test("every block element knows the line it starts on, raw HTML too", () => {
    const [slide] = buildSlides(sectionize(parseMarkdown(DOC)));
    const body = slide!.querySelector(".docwalk-slide-body")!;
    expect(lineAttrs(body, "h2")).toEqual([1]);
    expect(lineAttrs(body, ":scope > p")).toEqual([3]);
    expect(lineAttrs(body, "ul, li")).toEqual([5, 5, 6]);
    expect(lineAttrs(body, "table, tr")).toEqual([8, 8, 10]);
    expect(lineAttrs(body, "blockquote")).toEqual([12]);
    // The alert's own box is drawn after the sanitizers; its paragraph keeps its line, which the
    // `[!NOTE]` above the words starts.
    expect(lineAttrs(body, ".markdown-alert > p:not(.markdown-alert-title)")).toEqual([14]);
    expect(
      lineAttrs(body, ":scope > div:not(.markdown-alert), :scope > div:not(.markdown-alert) > p"),
    ).toEqual([17, 18]);
    expect(lineAttrs(body, "pre")).toEqual([21]);
  });

  test("the document view carries none, and no export does", () => {
    // Rule: the line is for the check. What a reader reads and saves stays as it was.
    const root = parseMarkdown(DOC);
    expect(documentHtml(root)).not.toContain("data-docwalk-line");
    const [slide] = buildSlides(sectionize(root));
    const exported = prepareSlide(slide!.cloneNode(true) as HTMLElement, offline);
    expect(exported.outerHTML).not.toContain("data-docwalk-line");
    expect(exported.querySelector("pre")).not.toBeNull();
  });

  test("a document cannot forge a line: raw HTML's own attribute goes", () => {
    const forged = `<p data-docwalk-line="999">x</p>\n\n<span data-docwalk-line="9:9">y</span>\n`;
    const [slide] = buildSlides(sectionize(parseMarkdown(forged)));
    // The two paragraphs have the lines they are on; the numbers the document wrote are gone.
    const all = [...slide!.querySelectorAll<HTMLElement>("[data-docwalk-line]")];
    expect(all.map((el) => [el.tagName, el.dataset["docwalkLine"]])).toEqual([
      ["P", "1"],
      ["P", "3"],
    ]);
    expect(documentHtml(parseMarkdown(forged))).not.toContain("data-docwalk-line");
  });
});

describe("a note names the block that causes it", () => {
  test("a code block too tall, after a paragraph that fits", async () => {
    const md = `## Text then code\n\nA paragraph that fits.\n\n\`\`\`js\n${code(60)}\n\`\`\`\n`;
    const pages = await deckPages(md);
    expect(blamed(pages)).toEqual([["text-then-code/2", lineOf(md, "```js")]]);
  });

  test("the one list item that cannot fit, not the list's first", async () => {
    const huge = "word ".repeat(1500);
    const md = `## List\n\n- short\n- ${huge}\n- short again\n`;
    const pages = await deckPages(md);
    expect(blamed(pages).map(([, line]) => line)).toEqual([lineOf(md, huge)]);
  });

  test("the one table row that cannot fit, not the header", async () => {
    const huge = "word ".repeat(1500);
    const md = `## Table\n\n| a |\n| - |\n| one |\n| ${huge} |\n`;
    const pages = await deckPages(md);
    expect(blamed(pages).map(([, line]) => line)).toEqual([lineOf(md, huge)]);
  });

  test("a paragraph inside a quote, not the quote", async () => {
    const huge = "word ".repeat(1500);
    const md = `## Quote\n\n> short\n>\n> ${huge}\n`;
    const pages = await deckPages(md);
    expect(blamed(pages).map(([, line]) => line)).toEqual([lineOf(md, huge)]);
  });

  test("a code line wider than the slide", async () => {
    const md = `## Wide\n\nLead.\n\n\`\`\`txt\n${"x".repeat(400)}\n\`\`\`\n`;
    const pages = await deckPages(md);
    expect(blamed(pages).map(([, line]) => line)).toEqual([lineOf(md, "```txt")]);
  });

  test("a formula wider than the slide", async () => {
    const tex = Array.from({ length: 120 }, (_, i) => `x_{${i}}`).join(" + ");
    const md = `## Sum\n\nLead.\n\n$$\n${tex}\n$$\n`;
    const pages = await deckPages(md);
    expect(blamed(pages).map(([, line]) => line)).toEqual([lineOf(md, "$$")]);
  });

  test("the diagram too small to read", async () => {
    const md = `## Flow\n\nLead.\n\n\`\`\`mermaid\n${chain(20)}\n\`\`\`\n`;
    const pages = await deckPages(md);
    expect(blamed(pages).map(([, line]) => line)).toEqual([lineOf(md, "```mermaid")]);
  });

  test("a diagram that fits with a label too small to read (decision 255)", async () => {
    const task = Array.from({ length: 14 }, (_, i) => `word${i}`).join(" ");
    const md = `## Journey\n\nLead.\n\n\`\`\`mermaid\njourney\n  section S\n    ${task}: 3: Me\n\`\`\`\n`;
    const pages = await deckPages(md);
    expect(blamed(pages).map(([, line]) => line)).toEqual([lineOf(md, "```mermaid")]);
  });

  test("a diagram that cannot be drawn keeps its line on the box that says so", async () => {
    const md = "## Broken\n\nLead.\n\n```mermaid\nflowchart LR\n  A -->\n```\n";
    const pages = await deckPages(md);
    const hosts = pages.flatMap((p) => [...p.querySelectorAll<HTMLElement>(".docwalk-diagram")]);
    expect(hosts.map((h) => h.dataset["docwalkLine"])).toEqual([String(lineOf(md, "```mermaid"))]);
  });

  test("a page that fits names nothing", async () => {
    const pages = await deckPages("## Short\n\nOne line.\n");
    expect({ ...pages[0]!.querySelector<HTMLElement>(".docwalk-overflow")!.dataset }).toEqual({});
  });
});
