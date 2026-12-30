import { afterEach, describe, expect, test } from "vitest";
import fixture from "../../fixtures/ledger-redesign.md?raw";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
// Same fonts as the app, so measurements and pagination match what users see.
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { fitDiagrams, measureOffscreen, settled, slideBodySize, tooSmallDiagrams } from "./measure";
import { renderDiagrams } from "./mermaid";
import { paginateSlide } from "./paginate";
import { describeOverflow, flagPages } from "./pages";
import { buildSlides } from "./slides";

/**
 * AGENTS.md rule 3: overflow is reported or split, never hidden. The slide's
 * note sits under the slide body and takes its height from the body once it
 * shows, so a note measured as hidden can itself push content out of sight.
 * And a code block scrolls inside itself, so its overflow never reaches the
 * body: it has to be measured on its own, as diagram hosts are (rule 4).
 */

const SIZE = { width: 1280, height: 720 };

afterEach(() => {
  document.body.replaceChildren();
});

const bodyOf = (page: HTMLElement) => page.querySelector(".docwalk-slide-body") as HTMLElement;
const noteOf = (page: HTMLElement) => page.querySelector<HTMLElement>(".docwalk-overflow")!;

/** Build, render, fit and paginate every slide of `markdown`, then flag the pages, as Deck does. */
async function deckPages(markdown: string): Promise<HTMLElement[]> {
  const slides = buildSlides(sectionize(parseMarkdown(markdown)));
  const container = document.createElement("div");
  container.append(...slides);
  document.body.append(container);
  await renderDiagrams(container);
  fitDiagrams(container, slideBodySize(SIZE));
  await settled(container);
  const pages = slides.flatMap((s) => paginateSlide(s, { size: SIZE }));
  container.replaceChildren(...pages);
  flagPages(pages, SIZE);
  return pages;
}

// Twenty nodes in a row: fitted to the slide's width, the diagram ends up
// well below the readable scale, so its slide always carries the note.
const WIDE_DIAGRAM = [
  "```mermaid",
  "flowchart LR",
  Array.from({ length: 20 }, (_, i) => `  n${i}[Step ${i}]`).join("\n"),
  Array.from({ length: 19 }, (_, i) => `  n${i} --> n${i + 1}`).join("\n"),
  "```",
].join("\n");

/** What is wrong with each page as the audience sees it, note shown. */
function problemsOf(pages: HTMLElement[]): string[] {
  const shown = measureOffscreen(pages.map(bodyOf), SIZE);
  return pages.flatMap((page, i) => {
    const m = shown[i]!;
    const note = noteOf(page);
    const where = `${page.dataset["docwalkId"]}/${page.dataset["page"] ?? 1}`;
    if (m.body.y > 0 && note.hidden) return [`${where}: ${m.body.y}px hidden, no note`];
    if (!note.hidden && note.textContent !== describeOverflow(m))
      return [`${where}: note says "${note.textContent}", page is "${describeOverflow(m)}"`];
    // Paragraphs can always move to the next page: a page with more than one
    // paragraph must be split, not merely flagged.
    const paragraphs = bodyOf(page).querySelectorAll(":scope > p").length;
    if (m.body.y > 0 && paragraphs > 1)
      return [`${where}: overflows by ${m.body.y}px with ${paragraphs} paragraphs`];
    return [];
  });
}

describe("the diagnostic note takes room on the slide", () => {
  test("no page hides content behind its own note, and the note describes the page as shown", async () => {
    // A lead paragraph growing by about a line at a time moves where the page
    // break falls, so across the sweep the room left under the last paragraph
    // takes many values; some are less than the note's height. There, a note
    // measured as hidden used to push the last line out of view with no
    // "Does not fit" in it.
    const rest = Array.from({ length: 14 }, (_, i) => `Paragraph ${i}, one line.`).join("\n\n");
    const sections = Array.from(
      { length: 11 },
      (_, n) => `## Fill ${n}\n\n${WIDE_DIAGRAM}\n\nLead ${"word ".repeat(1 + n * 14)}\n\n${rest}`,
    );
    const pages = await deckPages(`${sections.join("\n\n")}\n`);
    expect(problemsOf(pages)).toEqual([]);
    // The sweep did exercise the note: every slide's first page has the too-small diagram.
    expect(pages.filter((p) => !noteOf(p).hidden).length).toBeGreaterThanOrEqual(11);
  }, 60_000);

  test("the acceptance fixture: every page fits with its note, or its note says by how much", async () => {
    // The review found #proposed-architecture/1 hiding 35 px and an
    // overflowing page reporting 93 px of a real 140 px.
    const pages = await deckPages(fixture);
    expect(problemsOf(pages)).toEqual([]);
  }, 60_000);
});

describe("code wider than the slide", () => {
  test("a code line past the slide's edge is reported, not clipped inside the block", async () => {
    // A log line or URL of 300 characters: the slide's <pre> scrolls sideways,
    // so the right half is out of sight while the body itself fits.
    const long = `GET /v1/ledger/entries?account=${"0123456789abcdef".repeat(17)} 200`;
    const [page] = await deckPages(`## Request log\n\n\`\`\`\n${long}\n\`\`\`\n`);
    const [m] = measureOffscreen([bodyOf(page!)], SIZE);
    expect(m!.body.x).toBe(0); // the body alone would pass this slide
    expect(m!.code[0]!.x).toBeGreaterThan(500);
    expect(m!.overflows).toBe(true);
    const note = noteOf(page!);
    expect(note.hidden).toBe(false);
    expect(note.textContent).toContain("1 code block too wide");
  });

  test("a code block that fits raises no note", async () => {
    const [page] = await deckPages("## Request\n\n```\nGET /v1/health 200\n```\n");
    expect(noteOf(page!).hidden).toBe(true);
  });
});

describe("the note names what it reports", () => {
  test("data-kinds says whether the page does not fit, holds a diagram too small to read, or both", async () => {
    // Why: docwalk-check fails a pull request on content that does not fit
    // but only warns about a small diagram (decision 188). It must tell the
    // two apart without matching the note's English text, which changes with
    // the wording and the interface language. One note can report both.
    const long = `GET /v1/ledger/entries?account=${"0123456789abcdef".repeat(17)} 200`;
    const tall = Array.from({ length: 60 }, (_, i) => `const line${i} = ${i};`).join("\n");
    const pages = await deckPages(
      [
        `## Small\n\n${WIDE_DIAGRAM}`,
        `## Tall\n\n\`\`\`js\n${tall}\n\`\`\``,
        `## Both\n\n${WIDE_DIAGRAM}\n\n\`\`\`\n${long}\n\`\`\``,
        "## Fits\n\nOne line.",
      ].join("\n\n"),
    );
    const kinds = Object.fromEntries(
      pages.map((p) => [p.dataset["docwalkId"], noteOf(p).dataset["kinds"] ?? null]),
    );
    expect(kinds).toEqual({
      small: "too-small",
      tall: "overflow",
      both: "overflow too-small",
      fits: null,
    });
  });
});

const journey = (words: number) => {
  const task = Array.from({ length: words }, (_, i) => `word${i}`).join(" ");
  return `## Journey\n\n\`\`\`mermaid\njourney\n  section S\n    ${task}: 3: Me\n\`\`\``;
};
const diagramOf = (page: HTMLElement) => page.querySelector<HTMLElement>(".docwalk-diagram")!;

// A label longer than its box is set smaller until it fits (218). The diagram's scale alone
// does not say so, and such a label can show far below the readable size (decision 255).
describe("a label set smaller to fit its box counts for the note", () => {
  test("one that shows under the readable size raises the note, on a diagram that fits", async () => {
    const [page] = await deckPages(journey(14));
    // Fitted at a readable scale: only the label is too small.
    expect(Number(diagramOf(page!).dataset["scale"])).toBeGreaterThanOrEqual(0.65);
    expect(noteOf(page!).hidden).toBe(false);
    expect(noteOf(page!).dataset["kinds"]).toBe("too-small");
    expect(noteOf(page!).textContent).toContain("too small to read");
  });

  test("one that is smaller and still readable raises none", async () => {
    const [page] = await deckPages(journey(8));
    // The label was set smaller, to about 11 px on the slide.
    expect(diagramOf(page!).querySelector("[data-docwalk-shrunk]")).not.toBeNull();
    expect(noteOf(page!).hidden).toBe(true);
  });

  test("no diagram of the sample document has a label set smaller", async () => {
    const pages = await deckPages(fixture);
    const diagrams = pages.flatMap((page) => [...page.querySelectorAll(".docwalk-diagram")]);
    expect(diagrams.length).toBeGreaterThan(0);
    for (const host of diagrams) expect(host.querySelector("[data-docwalk-shrunk]")).toBeNull();
    // The warnings the sample has are those its diagrams' scales give.
    const byScale = diagrams.filter((h) => Number((h as HTMLElement).dataset["scale"]) < 0.65);
    expect(tooSmallDiagrams(document.body)).toBe(byScale.length);
  });
});
