import { fc } from "@fast-check/vitest";
import { afterEach, describe, expect, test } from "vitest";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
// Same fonts as the app, so measurements and pagination match what users see.
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { renderMath } from "../render/math";
import { fitDiagrams, slideBodySize } from "./measure";
import { diagramEdges, renderDiagrams } from "./mermaid";
import { flagPages } from "./pages";
import { paginateSlide } from "./paginate";
import { buildSlides } from "./slides";

/**
 * Text beside a diagram (decision 203), and a diagram that ends its page and
 * fills it (decision 214). Mermaid never runs here: a mermaid
 * block that reads "400x700" stands for a drawn diagram of that size, which
 * is all pagination knows of one.
 */

const SIZE = { width: 1280, height: 720 };

afterEach(() => {
  document.body.replaceChildren();
});

const diagram = (width: number, height: number) => `\`\`\`mermaid\n${width}x${height}\n\`\`\``;
/** Taller than a slide: one column shows it at 60% of the height, too small to read. */
const TALL = diagram(400, 700);
const CODE_NOTE = `[^n]: Run it.\n\n    \`\`\`\n    ${"retry --all ".repeat(6)}\n    \`\`\``;
const SENTENCE = "The projector sorts events by scan time before it applies the rules below.";

function slideFor(markdown: string): HTMLElement {
  const [slide] = buildSlides(sectionize(parseMarkdown(markdown), 2)) as [HTMLElement];
  for (const code of slide.querySelectorAll("code.language-mermaid")) {
    const [w, h] = (code.textContent ?? "").trim().split("x") as [string, string];
    const figure = document.createElement("figure");
    figure.className = "docwalk-diagram";
    figure.dataset["naturalWidth"] = w;
    figure.dataset["naturalHeight"] = h;
    figure.innerHTML = `<svg viewBox="0 0 ${w} ${h}"></svg>`;
    code.parentElement?.replaceWith(figure);
  }
  fitDiagrams(slide, slideBodySize(SIZE));
  return slide;
}

const paginate = (slide: HTMLElement) => paginateSlide(slide, { size: SIZE });
/** Every page as the 60% limit leaves it, to compare with. */
const oneColumn = (slide: HTMLElement) =>
  paginateSlide(slide, { size: SIZE, columns: false, growth: false });
const bodyOf = (page: HTMLElement) => page.querySelector(".docwalk-slide-body") as HTMLElement;
const layoutOf = (page: HTMLElement) => bodyOf(page).dataset["columns"];
const blocksOf = (page: HTMLElement) => [...bodyOf(page).children].map((b) => b.tagName);
const figureOf = (page: HTMLElement) => page.querySelector("figure.docwalk-diagram") as HTMLElement;
const grownOf = (page: HTMLElement) => bodyOf(page).dataset["grown"] !== undefined;
const scaleOf = (page: HTMLElement) => Number(figureOf(page).dataset["scale"]);
const notesOf = (pages: HTMLElement[]) => {
  flagPages(pages, SIZE);
  return pages.map((p) => p.querySelector<HTMLElement>(".docwalk-overflow")?.dataset["kinds"]);
};

/** The leaves and the diagram of `pages`, in order; "· continued" titles hold none. */
const leavesOf = (pages: HTMLElement[]) =>
  pages
    .flatMap((p) => [...bodyOf(p).querySelectorAll("p, li, h3, td, figure")])
    .map((e) => (e.tagName === "FIGURE" ? "diagram" : /^t\d+/.exec(e.textContent ?? "")?.[0]))
    .filter(Boolean);
const overflowing = (pages: HTMLElement[]) =>
  flagPages(pages, SIZE).filter((m) => m.overflows).length;

/** Puts a page in the document at the slide's size, so its boxes can be read. */
function layOut(page: HTMLElement): HTMLElement {
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:0;top:0;width:${SIZE.width}px;height:${SIZE.height}px`;
  box.append(page);
  document.body.append(box);
  return bodyOf(page);
}

/** The box of an element's text, without its margins. */
const lines = (el: Element) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
};

describe("text beside a diagram (decision 203)", () => {
  test("text and a tall diagram that needed a page each share one, side by side", () => {
    const slide = slideFor(`## Status rules\n\n${`${SENTENCE} `.repeat(6)}\n\n${TALL}\n`);
    expect(oneColumn(slide)).toHaveLength(2);

    const pages = paginate(slide);
    expect(pages.map(layoutOf)).toEqual(["end"]);
    expect(notesOf(pages)).toEqual([undefined]);
    const body = layOut(pages[0] as HTMLElement);
    const title = body.querySelector("h2")!.getBoundingClientRect();
    const text = body.querySelector("p")!.getBoundingClientRect();
    const figure = figureOf(body).getBoundingClientRect();
    expect(title.width).toBe(body.clientWidth);
    expect(figure.left).toBeGreaterThan(text.right);
    expect(figure.top).toBeGreaterThan(title.bottom);
    expect(text.top).toBeLessThan(figure.bottom);
  });

  test("a diagram too small to read on its one page grows beside its text and loses the note", () => {
    const slide = slideFor(`## Refused\n\n${SENTENCE}\n\n${TALL}\n`);
    const before = oneColumn(slide);
    expect(before).toEqual([slide]);
    expect(notesOf(before.map((p) => p.cloneNode(true) as HTMLElement))).toEqual(["too-small"]);

    const pages = paginate(slide);
    expect(pages.map(layoutOf)).toEqual(["end"]);
    expect(scaleOf(pages[0]!)).toBeGreaterThan(scaleOf(slide) * 1.2);
    expect(notesOf(pages)).toEqual([undefined]);
  });

  test("a section title and a sub-heading above the text do not push the diagram out of its row", () => {
    // Their margins collapse in one column and add up in a grid, so a height
    // read in one column cut the end off the diagram, and the figure hid it.
    const slide = slideFor(
      `## Sync\n\n### Online\n\n${`${SENTENCE} `.repeat(6)}\n\n${diagram(300, 1000)}\n`,
    );
    const [page] = paginate(slide) as [HTMLElement];
    expect(layoutOf(page)).toBe("end");
    const body = layOut(page);
    const svg = body.querySelector("svg")!.getBoundingClientRect();
    expect(svg.height).toBeGreaterThan(400);
    expect(figureOf(page).getBoundingClientRect().bottom).toBeGreaterThanOrEqual(svg.bottom);
    expect(svg.bottom).toBeLessThanOrEqual(body.getBoundingClientRect().bottom);
  });

  test("each part of a split section decides for itself, and its text stays together at the top", () => {
    const long = `${`${SENTENCE} `.repeat(5)}\n\n- one\n- two\n\n${TALL}`;
    const pages = paginate(
      slideFor(`## Sync\n\n### Long\n\n${long}\n\n### Short\n\n${SENTENCE}\n\n${TALL}\n`),
    );
    // "Long" needed two pages in one column; "Short" needed one and gains only a larger diagram.
    expect(pages.map(layoutOf)).toEqual(["end", "end"]);
    const body = layOut(pages[0] as HTMLElement);
    const gap = lines(body.querySelector("ul")!).top - lines(body.querySelector("p")!).bottom;
    expect(gap).toBeLessThan(30);
  });

  test("a diagram that comes before its text takes the start side", () => {
    const [page] = paginate(slideFor(`## Plan\n\n${TALL}\n\n${SENTENCE}\n`)) as [HTMLElement];
    expect(layoutOf(page)).toBe("start");
    const body = layOut(page);
    const text = body.querySelector("p")!.getBoundingClientRect();
    expect(figureOf(body).getBoundingClientRect().right).toBeLessThan(text.left);
  });

  test("a diagram beside its text keeps its edges, so the tour still follows them (decision 109)", async () => {
    const chart =
      "```mermaid\nflowchart TB\n  A[Open the list] --> B[Share it] --> C[Send the link] --> D[Friend joins] --> E[Both edit] --> F[Done]\n```";
    const [slide] = buildSlides(
      sectionize(parseMarkdown(`## Flow\n\n${SENTENCE}\n\n${chart}\n`), 2),
    ) as [HTMLElement];
    await renderDiagrams(slide);
    fitDiagrams(slide, slideBodySize(SIZE));
    const [page] = paginate(slide) as [HTMLElement];
    expect(layoutOf(page)).toBe("end");
    expect(diagramEdges(figureOf(page)).map((e) => `${e.start}>${e.end}`)).toEqual([
      "A>B",
      "B>C",
      "C>D",
      "D>E",
      "E>F",
    ]);
  });

  test("the page's blocks keep the document's order, with nothing around them, so reading and Tab order do", () => {
    const slide = slideFor(
      `## Rules\n\nBefore the diagram.[^n]\n\n${TALL}\n\n- one\n- two\n\n[^n]: The note.\n`,
    );
    const [page] = paginate(slide) as [HTMLElement];
    expect(layoutOf(page)).toBe("end");
    expect(blocksOf(page)).toEqual(["H2", "P", "FIGURE", "UL", "DIV"]);
    expect(blocksOf(page)).toEqual(blocksOf(slide));
    // Everything but the diagram stands in the text column, footnotes included.
    const body = layOut(page);
    const left = figureOf(page).getBoundingClientRect().left;
    for (const block of body.querySelectorAll(":scope > :is(p, ul, div)")) {
      expect(block.getBoundingClientRect().right).toBeLessThan(left);
    }
  });

  test.for<[string, string]>([
    ["a wide diagram, which half the width would shrink", `${SENTENCE}\n\n${diagram(1400, 500)}`],
    ["two diagrams", `${SENTENCE}\n\n${diagram(200, 300)}\n\n${diagram(200, 300)}`],
    ["a diagram alone under its title", TALL],
    ["a diagram with only an anchor beside it", `<a name="rules"></a>\n\n${TALL}`],
    [
      "an image in the title",
      `### Region ![map](https://parcels.example/map.png)\n\n${SENTENCE}\n\n${TALL}`,
    ],
    ["display math inside a list", `- Rate\n\n  $$\n  a + b\n  $$\n\n${TALL}`],
    [
      "a diagram that needs more than half the width to grow by a fifth",
      `${SENTENCE}\n\n${diagram(1000, 700)}`,
    ],
    [
      "a tall diagram that would grow by a sixth",
      `${`${SENTENCE} `.repeat(2)}\n\n${diagram(300, 440)}`,
    ],
    ["a code block", `\`\`\`\nretry()\n\`\`\`\n\n${TALL}`],
    ["a code block inside a list", `- Step\n\n  \`\`\`\n  retry()\n  \`\`\`\n\n${TALL}`],
    ["a table", `| Plan | Rate |\n|---|---|\n| Free | 1 |\n\n${TALL}`],
    ["an image", `![Region map](https://parcels.example/map.png)\n\n${TALL}`],
    ["display math", `${SENTENCE}\n\n$$\na + b\n$$\n\n${TALL}`],
    ["a <details> block", `<details><summary>More</summary>Text</details>\n\n${TALL}`],
    ["a cited footnote with code", `${`${SENTENCE} `.repeat(6)}[^n]\n\n${TALL}\n\n${CODE_NOTE}`],
    ["a later sub-heading", `Short.\n\n### Later\n\nShort.\n\n${diagram(400, 500)}`],
    ["text taller than its column", `${`${SENTENCE} `.repeat(22)}\n\n${TALL}`],
    ["a word wider than its column", `${"verylongidentifier_".repeat(4)}\n\n${TALL}`],
    ["a diagram that would grow by less than a fifth", `${SENTENCE}\n\n${diagram(560, 400)}`],
  ])("one column stays for %s", async ([, markdown]) => {
    const slide = slideFor(`## Section\n\n${markdown}\n`);
    await renderMath(slide);
    const pages = paginateSlide(slide, { size: SIZE, growth: false });
    expect(pages.map(layoutOf)).toEqual(pages.map(() => undefined));
    // To the byte what pagination made of it before columns.
    expect(pages.map((p) => p.outerHTML)).toEqual(oneColumn(slide).map((p) => p.outerHTML));
  });
});

test("a chart Mermaid draws to the window's width keeps one column, so two screens agree on the layout", async () => {
  // This window is narrow enough for both charts to fit half the slide, as a
  // phone's is; on a presenter's screen the same charts take all of it.
  const gantt =
    "gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  Journal :a1, 2026-01-05, 30d\n  Projector :a2, after a1, 20d";
  const c4 = `C4Context\n  title Parcels\n${["Shop", "Tracker", "Mailer", "Courier"].map((n) => `  System(${n}, "${n}", "A part")`).join("\n")}`;
  for (const chart of [gantt, c4]) {
    const md = `## Plan\n\n${"- A step of the plan.\n".repeat(12)}\n\`\`\`mermaid\n${chart}\n\`\`\`\n`;
    const [slide] = buildSlides(sectionize(parseMarkdown(md), 2)) as [HTMLElement];
    expect(await renderDiagrams(slide)).toEqual([{ ok: true }]);
    expect(Number(figureOf(slide).dataset["naturalWidth"])).toBeLessThan(SIZE.width * 0.45);
    fitDiagrams(slide, slideBodySize(SIZE));
    const pages = paginate(slide);
    expect(pages.map(layoutOf)).toEqual([undefined, undefined]);
  }
});

describe("a diagram that ends its page fills it (decision 214)", () => {
  test("alone under its title, a tall diagram takes the free height and loses the note", () => {
    const slide = slideFor(`## Status\n\n${diagram(400, 650)}\n`);
    expect(notesOf(oneColumn(slide).map((p) => p.cloneNode(true) as HTMLElement))).toEqual([
      "too-small",
    ]);
    const pages = paginate(slide);
    expect(pages.map(grownOf)).toEqual([true]);
    expect(notesOf(pages)).toEqual([undefined]);
    const body = layOut(pages[0]!);
    const svg = body.querySelector("svg")!.getBoundingClientRect();
    const free = body.getBoundingClientRect().bottom - svg.bottom;
    // Down to its own margin: neither cut off nor stopped early.
    expect(free).toBeGreaterThanOrEqual(0);
    expect(free).toBeLessThan(12);
  });

  test("labels get no larger than the slide's text, so three boxes do not become a poster", () => {
    const [page] = paginate(slideFor(`## Three boxes\n\n${diagram(420, 70)}\n`)) as [HTMLElement];
    expect(grownOf(page)).toBe(true);
    const text = Number.parseFloat(getComputedStyle(layOut(page)).fontSize);
    expect(16 * scaleOf(page)).toBeCloseTo(text, 1);
  });

  test("a slide with a diagram that grew keeps the author's page as it was", () => {
    // The deck may paginate a clone and compare; the source slide must not carry the new size.
    const slide = slideFor(`## Status\n\n${TALL}\n`);
    const before = slide.outerHTML;
    paginate(slide);
    expect(slide.outerHTML).toBe(before);
  });

  test("the larger of a grown diagram and one beside its text wins, and a tie keeps the document's order", () => {
    // Under one sentence, half the width gives this one more than the height below the sentence does.
    const tall = paginate(slideFor(`## A\n\n${SENTENCE}\n\n${TALL}\n`))[0]!;
    expect([layoutOf(tall), grownOf(tall)]).toEqual(["end", false]);
    // Half the width holds this one at 0.72 of its size, the height below the sentence at 0.79.
    const wide = paginate(slideFor(`## A\n\n${SENTENCE}\n\n${diagram(800, 600)}\n`))[0]!;
    expect([layoutOf(wide), grownOf(wide)]).toEqual([undefined, true]);
  });

  test("a diagram on a later page of its section grows too, and keeps its edges for the tour", async () => {
    const chart =
      "```mermaid\nflowchart TB\n  A[Open the list] --> B[Share it] --> C[Send the link] --> D[Friend joins] --> E[Both edit] --> F[Done]\n```";
    const md = `## Flow\n\n${`${SENTENCE} `.repeat(24)}\n\n${chart}\n`;
    const [slide] = buildSlides(sectionize(parseMarkdown(md), 2)) as [HTMLElement];
    await renderDiagrams(slide);
    fitDiagrams(slide, slideBodySize(SIZE));
    const pages = paginate(slide);
    expect(pages.map(grownOf)).toEqual([false, true]);
    expect(diagramEdges(figureOf(pages[1]!))).toHaveLength(5);
  });

  test.for<[string, string]>([
    ["a wide diagram, which the width already limits", diagram(1400, 400)],
    ["text below the diagram, which would move", `${TALL}\n\n${SENTENCE}`],
    ["a cited footnote, which stands below it", `${"Cited.[^n]"}\n\n${TALL}\n\n[^n]: A note.`],
    ["two diagrams", `${diagram(400, 200)}\n\n${diagram(400, 200)}`],
    ["a code block above", `\`\`\`\nretry()\n\`\`\`\n\n${diagram(560, 500)}`],
    ["an image above", `![Region map](https://parcels.example/map.png)\n\n${diagram(560, 500)}`],
    ["text that leaves less than a fifth", `${`${SENTENCE} `.repeat(3)}\n\n${diagram(900, 500)}`],
  ])("nothing changes for %s", ([, markdown]) => {
    const slide = slideFor(`## Section\n\n${markdown}\n`);
    const pages = paginateSlide(slide, { size: SIZE, columns: false });
    expect(pages.map((p) => p.outerHTML)).toEqual(oneColumn(slide).map((p) => p.outerHTML));
  });

  test("a chart Mermaid draws to the window's width stays as it is, so two screens agree", async () => {
    const gantt = "gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  Journal :a1, 2026-01-05, 30d";
    const md = `## Plan\n\n\`\`\`mermaid\n${gantt}\n\`\`\`\n`;
    const [slide] = buildSlides(sectionize(parseMarkdown(md), 2)) as [HTMLElement];
    expect(await renderDiagrams(slide)).toEqual([{ ok: true }]);
    fitDiagrams(slide, slideBodySize(SIZE));
    expect(paginate(slide)).toEqual([slide]);
  });
});

/**
 * The properties decisions 203 and 214 promise, against the same slide in one
 * column at the 60% limit: nothing lost, repeated or moved, no page more, no diagram smaller,
 * no page that newly overflows, no text over the diagram, and each page with
 * the footnotes it cites (107).
 */
describe("column properties", () => {
  type Block =
    | { kind: "p"; words: number; note: boolean }
    | { kind: "list"; items: number[] }
    | { kind: "h3" }
    | { kind: "table" }
    | { kind: "word"; length: number };
  const block: fc.Arbitrary<Block> = fc.oneof(
    {
      weight: 6,
      arbitrary: fc.record({
        kind: fc.constant("p" as const),
        words: fc.integer({ min: 1, max: 60 }),
        note: fc.boolean(),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("list" as const),
        items: fc.array(fc.integer({ min: 1, max: 20 }), { minLength: 1, maxLength: 9 }),
      }),
    },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("h3" as const) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("table" as const) }) },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant("word" as const),
        length: fc.integer({ min: 10, max: 60 }),
      }),
    },
  );
  const side = fc.integer({ min: 80, max: 1600 });

  /** Markdown for the blocks with the diagram at `at`; every leaf opens with a token `t<n>`. */
  function render(blocks: Block[], at: number, figure: string): string {
    let n = 0;
    const words = (count: number) => `t${n++} ${"word ".repeat(count)}`.trim();
    const parts = blocks.map((b) => {
      if (b.kind === "p") return `${words(b.words)}${b.note ? "[^n]" : ""}`;
      if (b.kind === "list") return b.items.map((i) => `- ${words(i)}`).join("\n");
      if (b.kind === "h3") return `### ${words(1)}\n\n${words(8)}`;
      if (b.kind === "table") return `| a |\n|---|\n| ${words(1)} |`;
      return `t${n++} ${"m".repeat(b.length)}`;
    });
    parts.splice(at % (parts.length + 1), 0, figure);
    return `${["## Slide", ...parts].join("\n\n")}\n\n[^n]: A note.\n`;
  }

  test("neither columns nor growth lose, shrink or hide anything one column shows", () => {
    let beside = 0;
    let grown = 0;
    fc.assert(
      fc.property(
        fc.array(block, { minLength: 1, maxLength: 5 }),
        fc.nat(5),
        side,
        side,
        (blocks, at, width, height) => {
          const slide = slideFor(render(blocks, at, diagram(width, height)));
          const one = oneColumn(slide).map((p) => p.cloneNode(true) as HTMLElement);
          const pages = paginate(slide).map((p) => p.cloneNode(true) as HTMLElement);
          expect(leavesOf(pages)).toEqual(leavesOf(one));
          expect(leavesOf(pages).filter((l) => l === "diagram")).toHaveLength(1);
          expect(pages.length).toBeLessThanOrEqual(one.length);
          expect(scaleOf(pages.find(figureOf)!)).toBeGreaterThanOrEqual(
            scaleOf(one.find(figureOf)!),
          );
          expect(overflowing(pages)).toBeLessThanOrEqual(overflowing(one));
          for (const page of pages) {
            const cites = page.querySelector("a[data-footnote-ref]") !== null;
            expect(page.querySelectorAll("[data-footnotes] > ol > li")).toHaveLength(cites ? 1 : 0);
          }
          for (const page of pages.filter(layoutOf)) {
            beside++;
            const body = layOut(page);
            const range = document.createRange();
            const figure = figureOf(page).getBoundingClientRect();
            for (const text of body.querySelectorAll(":scope > :not(h2, h3, figure)")) {
              range.selectNodeContents(text);
              for (const r of range.getClientRects()) {
                expect(r.right <= figure.left || r.left >= figure.right).toBe(true);
              }
            }
            document.body.replaceChildren();
          }
          for (const page of pages.filter(grownOf)) {
            grown++;
            expect(layoutOf(page)).toBeUndefined();
            // The 60% limit cut this page, so it is there too, with its text in the same places.
            const same = one.find((p) => bodyOf(p).textContent === bodyOf(page).textContent)!;
            const places = (body: HTMLElement) =>
              [...body.querySelectorAll(":scope > :not(figure)")].map((b) => {
                const { left, top, width, height } = b.getBoundingClientRect();
                return [left, top, width, height];
              });
            const before = places(layOut(same));
            expect(places(layOut(page))).toEqual(before);
            expect(scaleOf(page)).toBeGreaterThanOrEqual(scaleOf(same) * 1.19);
            expect(scaleOf(page)).toBeLessThanOrEqual(1.625);
            document.body.replaceChildren();
          }
        },
      ),
      { numRuns: 300 },
    );
    expect(beside).toBeGreaterThan(0);
    expect(grown).toBeGreaterThan(0);
  }, 60_000);
});
