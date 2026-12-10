import { fc, test as fcTest } from "@fast-check/vitest";
import { readFileSync } from "node:fs";
import type { RootContent } from "mdast";
import { SKIP, visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import { onlyComments } from "./notes";
import { autoSlideLevel, parseMarkdown, sectionize, type SectionPlan } from "./sectionize";

const fixture = readFileSync(new URL("../../fixtures/ledger-redesign.md", import.meta.url), "utf8");

const plan = (md: string, option?: Parameters<typeof sectionize>[1]) =>
  sectionize(parseMarkdown(md), option);
const ids = (p: SectionPlan) => p.sections.map((s) => s.id);
const titles = (p: SectionPlan) => p.sections.map((s) => s.title);
const types = (p: SectionPlan, i: number) => p.sections[i]?.nodes.map((n) => n.type);

describe("auto slide level (Pandoc's rule, document title skipped)", () => {
  test("a README-shaped doc (one H1 title, H2 sections) gets H2 slides with no configuration", () => {
    const md = "# Project\n\nIntro.\n\n## Install\n\nSteps.\n\n## Usage\n\nMore.\n";
    const p = plan(md);
    expect(p.levels).toEqual([2]);
    expect(p.sections.map((s) => s.kind)).toEqual(["cover", "content", "content"]);
  });

  test("several H1s with content mean H1 is the slide level", () => {
    expect(autoSlideLevel(parseMarkdown("# A\n\ntext\n\n# B\n\ntext\n"))).toBe(1);
  });

  test("a heading followed directly by a deeper heading does not set the level", () => {
    // H2 is only a grouping heading here; the content lives under H3.
    const md = "## Group\n### One\n\ntext\n\n### Two\n\ntext\n\n## Other\n### Three\n\ntext\n";
    const p = plan(md);
    expect(p.levels).toEqual([3]);
    expect(titles(p)).toEqual(["One", "Two", "Three"]);
    expect(p.sections[2]?.breadcrumb).toEqual(["Other"]);
  });

  test("a document without headings has no level and splits only on thematic breaks", () => {
    const p = plan("one\n\n---\n\ntwo\n\n***\n\nthree\n");
    expect(p.levels).toEqual([]);
    expect(p.sections).toHaveLength(3);
  });
});

describe("title slides and breadcrumbs", () => {
  test("under auto, an H1 with its own text makes H1 the slide level (Pandoc's rule)", () => {
    // Overflowing H1 slides are split one level down later (decision 17).
    const p = plan("# Part one\n\nWhy.\n\n## A\n\na\n\n# Part two\n\n## B\n\nb\n");
    expect(p.levels).toEqual([1]);
    expect(titles(p)).toEqual(["Part one", "Part two"]);
  });

  test("a heading above the slide level gets a title slide only when it has its own text", () => {
    const md = [
      "# Part one",
      "Why part one matters.",
      "## A",
      "a",
      "# Part two",
      "## B",
      "b",
      "## C",
      "c",
    ].join("\n\n");
    const p = plan(md, 2);
    expect(p.levels).toEqual([2]);
    expect(p.sections.map((s) => `${s.kind}:${s.title}`)).toEqual([
      "title:Part one",
      "content:A",
      "content:B",
      "content:C",
    ]);
    // "Part two" has no text of its own, so it lives on only as a breadcrumb.
    expect(p.sections[2]?.breadcrumb).toEqual(["Part two"]);
  });

  test("deeper headings stay inside their slide", () => {
    const p = plan("## Failure handling\n\nintro\n\n### Retries\n\nr\n\n### Timeouts\n\nt\n");
    expect(p.sections).toHaveLength(1);
    expect(p.sections[0]?.nodes.filter((n) => n.type === "heading")).toHaveLength(2);
  });
});

describe("thematic breaks", () => {
  test("a break forces a slide that keeps the section's title and gets a stable part id", () => {
    const p = plan("## Rollout\n\nstep one\n\n---\n\nstep two\n\n---\n\n### Later\n\nstep three\n");
    expect(ids(p)).toEqual(["rollout", "rollout-part-2", "rollout-part-3"]);
    expect(titles(p)).toEqual(["Rollout", "Rollout", "Rollout"]);
  });

  test("a break right before a heading leaves no empty slide", () => {
    const p = plan("## A\n\na\n\n***\n\n## B\n\nb\n");
    expect(ids(p)).toEqual(["a", "b"]);
  });

  test("hyphens under a paragraph make a setext heading, not a break", () => {
    // Regex splitters (reveal.js's Markdown plugin, deckrun) get this wrong.
    const p = plan("## A\n\nintro\n\nThis paragraph becomes a heading\n---\n\nbody\n");
    expect(titles(p)).toEqual(["A", "This paragraph becomes a heading"]);
  });

  test("hyphens inside a code fence are code", () => {
    const p = plan("## Config\n\n```yaml\na: 1\n---\nb: 2\n```\n");
    expect(p.sections).toHaveLength(1);
    expect(p.sections[0]?.nodes[0]?.type).toBe("code");
  });
});

describe("a part that holds only comments opens no slide (decision 201)", () => {
  // GitHub shows nothing between the two rules; the deck showed "A · continued" over nothing.

  test("between two breaks: its comment joins the section before, and the next part keeps its number", () => {
    // Closing up to a-part-2 would send old a-part-3 links to the first slide.
    const p = plan("## A\n\na\n\n---\n\n<!-- c -->\n\n---\n\nb\n");
    expect(ids(p)).toEqual(["a", "a-part-3"]);
    expect(types(p, 0)).toEqual(["paragraph", "html"]);
  });

  test("at the end of a section and at the end of the document", () => {
    expect(ids(plan("## A\n\na\n\n---\n\n<!-- c -->\n\n## B\n\nb\n"))).toEqual(["a", "b"]);
    const last = plan("## A\n\na\n\n---\n\n<!-- c -->\n");
    expect(ids(last)).toEqual(["a"]);
    expect(types(last, 0)).toEqual(["paragraph", "html"]);
  });

  test("tool directives and empty comments count as comments, as above the first heading (107)", () => {
    const p = plan("## A\n\na\n\n---\n\n<!-- prettier-ignore -->\n\n<!---->\n\n## B\n\nb\n");
    expect(ids(p)).toEqual(["a", "b"]);
  });

  test("in the text before the first heading, the part joins the slide before it", () => {
    const p = plan("Opening.\n\n---\n\n<!-- c -->\n\n---\n\nMore.\n\n## One\n\nText.\n");
    expect(ids(p)).toEqual(["intro", "slide-3", "one"]);
    expect(types(p, 0)).toEqual(["paragraph", "html"]);
  });

  test.each([["&nbsp;"], ["&emsp;"], ["&#xFEFF;"], ["　"], [" "]])(
    "a part holding only %j is the usual blank slide GitHub renders, so it keeps its slide",
    (blank) => {
      // Only Markdown's whitespace (space, tab, CR, LF) is nothing; `trim()` drops these too.
      const p = plan(`## A\n\na\n\n---\n\n${blank}\n\n---\n\nb\n`);
      expect(ids(p)).toEqual(["a", "a-part-2", "a-part-3"]);
      expect(types(p, 0)).toEqual(["paragraph"]);
      // Beside a comment in one HTML block, the same character still shows.
      const beside = plan(`## A\n\na\n\n---\n\n<!-- c --> ${blank}\n\n## B\n\nb\n`);
      expect(ids(beside)).toEqual(["a", "a-part-2", "b"]);
    },
  );

  test("a leading part holding only a no-break space keeps its slide (107)", () => {
    const p = plan("&nbsp;\n\n---\n\n## One\n\nText.\n");
    expect(ids(p)).toEqual(["intro", "one"]);
    expect(p.leadingComments).toEqual([]);
  });

  test("a part with an unclosed comment or any other block keeps its slide", () => {
    // Row 79: an unclosed comment is not a comment; CommonMark lets it swallow the rest.
    expect(ids(plan("## A\n\na\n\n---\n\n<!-- open\n\n## B\n\nb\n"))).toEqual(["a", "a-part-2"]);
    expect(ids(plan("## A\n\na\n\n---\n\n<!-- c -->\n\nText.\n"))).toEqual(["a", "a-part-2"]);
  });

  test("after a heading above the slide level with no text, the comment becomes that heading's body", () => {
    // The same title slide that "# Part" followed straight by the comment makes at level 2.
    // (Under auto that comment would make # the slide level: Pandoc's rule counts it as content.)
    const p = plan("## A\n\na\n\n# Part\n\n---\n\n<!-- c -->\n\n---\n\nx\n\n## B\n\nb\n");
    expect(kinds(p)).toEqual(["content:a", "title:part", "content:part-part-3", "content:b"]);
    expect(kinds(plan("## A\n\na\n\n# Part\n\n<!-- c -->\n\n---\n\nx\n\n## B\n\nb\n", 2))).toEqual([
      "content:a",
      "title:part",
      "content:part-part-2",
      "content:b",
    ]);
  });
});

describe("ids", () => {
  test("section ids are the GitHub anchors, so links from GitHub land on the right slide", () => {
    const p = plan("## Request flow: authorize and capture\n\nx\n\n## Data model\n\ny\n");
    expect(ids(p)).toEqual(["request-flow-authorize-and-capture", "data-model"]);
  });

  test("duplicate headings get GitHub's numbering, counted across deep headings too", () => {
    const p = plan("## Notes\n\na\n\n### Notes\n\nb\n\n## Notes\n\nc\n");
    expect(ids(p)).toEqual(["notes", "notes-2"]);
  });

  test("sub-headings carry their GitHub anchor too, so a link to one can find its slide", () => {
    const p = plan("## Failure handling\n\nintro\n\n#### Retry budget\n\nr\n");
    expect([...p.headingIds.values()]).toEqual(["failure-handling", "retry-budget"]);
  });

  test("a heading inside a quote, an alert or a list item gets its GitHub anchor too (decision 107)", () => {
    const md =
      "## One\n\n> ### Quoted part\n\n> [!NOTE]\n> #### Inside an alert\n\n- #### In a list\n\n## Two\n\nx\n";
    const p = plan(md);
    expect([...p.headingIds.values()]).toEqual([
      "one",
      "quoted-part",
      "inside-an-alert",
      "in-a-list",
      "two",
    ]);
    expect(ids(p)).toEqual(["one", "two"]);
  });

  test("duplicates are numbered over nested headings too, in document order, as GitHub does", () => {
    // GitHub: the quoted heading is `setup`, the section heading after it `setup-1`.
    const p = plan("> ## Setup\n\n## Setup\n\nSteps.\n");
    expect([...p.headingIds.values()]).toEqual(["setup", "setup-1"]);
    expect(ids(p)).toEqual(["intro", "setup-1"]);
  });

  test("a heading inside a footnote definition gets no anchor and moves no number", () => {
    // GitHub prints footnotes after the text, so their headings come last.
    const p = plan("## Notes\n\nSee.[^a]\n\n[^a]: Text.\n\n    ## Notes\n\n## Notes\n\nMore.\n");
    expect(p.definitions).toHaveLength(1);
    expect([...p.headingIds.values()]).toEqual(["notes", "notes-1"]);
  });

  test("an emoji-only heading gets an address instead of GitHub's empty anchor, which no link can hold", () => {
    // GitHub gives "## 🚀" the anchor "" (a link to it is just "#"); the
    // slide would have had the address "/1", which the URL parser rejects.
    const p = plan("## 🚀\n\nlaunch\n\n## ???\n\nquestions\n");
    expect(ids(p)).toEqual(["heading-1f680", "heading-3f-3f-3f"]);
    for (const id of ids(p)) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  test("the fallback depends on the heading's own text, so edits elsewhere never move the link", () => {
    const before = plan("## 🚀\n\nx\n").sections[0]?.id;
    const after = plan("## Added above\n\nnew\n\n## 🚀\n\nx\n").sections[1]?.id;
    expect(after).toBe(before);
  });

  test("repeated emoji headings and a heading that spells a fallback still get distinct ids", () => {
    // github-slugger turns the second empty slug into "-1"; both are empty
    // text to a reader, so both get fallbacks, numbered like GitHub numbers.
    const p = plan("## 🚀\n\na\n\n## 🚀\n\nb\n\n## heading-1f680\n\nc\n");
    expect(ids(p)).toEqual(["heading-1f680-2", "heading-1f680-3", "heading-1f680"]);
  });

  test("an empty heading gets a plain fallback rather than no id", () => {
    expect(ids(plan("##\n\nbody\n\n## Next\n\nn\n"))).toEqual(["heading", "next"]);
  });
});

describe("definitions", () => {
  const md = [
    "## Uses",
    "",
    "See [the spec][spec] and a note.[^n]",
    "",
    "## Ends",
    "",
    "Last words.",
    "",
    "---",
    "",
    "[spec]: https://example.com/spec",
    "[^n]: The note.",
    "",
  ].join("\n");

  test("link and footnote definitions are collected for the renderer, wherever they stand", () => {
    const p = plan(md);
    expect(p.definitions.map((d) => d.type)).toEqual(["definition", "footnoteDefinition"]);
  });

  test("a block of definitions after a break does not become an empty slide", () => {
    // Before, the definitions opened an "ends-part-2" slide that rendered blank.
    expect(ids(plan(md))).toEqual(["uses", "ends"]);
  });
});

describe("level override", () => {
  test("a fixed level ignores the document title rule", () => {
    const p = plan("# Doc\n\nintro\n\n## A\n\na\n\n### A1\n\nx\n", 3);
    expect(p.levels).toEqual([3]);
    // Doc and A both carry text of their own, so both get title slides.
    expect(p.sections.map((s) => `${s.kind}:${s.title}`)).toEqual([
      "title:Doc",
      "title:A",
      "content:A1",
    ]);
  });

  test("a single H2 with H3s below it is a section, not a document title", () => {
    const p = plan("## Failure handling\n\nintro\n\n### Retries\n\nr\n");
    expect(p.titleHeading).toBeNull();
    expect(p.levels).toEqual([2]);
  });

  test("a list of levels starts slides only at those levels (Marp's headingDivider shape)", () => {
    const p = plan("# One\n\nx\n\n## Inline\n\ny\n\n### Three\n\nz\n", [1, 3]);
    expect(titles(p)).toEqual(["One", "Three"]);
    expect(p.sections[0]?.nodes.some((n) => n.type === "heading")).toBe(true);
  });
});

const kinds = (p: SectionPlan) => p.sections.map((s) => `${s.kind}:${s.id}`);

describe("the cover option: the document title under a level list (decision 140)", () => {
  // The map sections at [L, L + 1] and must keep the deck's cover, so a frame's
  // id is the id the deck's cover slide has.
  const withIntro = parseMarkdown("# Ledger\n\nIntro.\n\n## A\n\na\n\n### A1\n\nx\n");
  const noIntro = parseMarkdown("# Ledger\n\n## A\n\na\n\n### A1\n\nx\n");

  test("a title with an intro is the same cover as under auto", () => {
    const auto = sectionize(withIntro, "auto");
    const p = sectionize(withIntro, [2, 3], { cover: true });
    expect(kinds(p)).toEqual(["cover:ledger", "content:a", "content:a1"]);
    expect(p.titleHeading).toBe(auto.titleHeading);
    expect(p.sections[0]).toEqual(auto.sections[0]);
  });

  test("a title with no intro is kept as an empty cover, as under auto", () => {
    const p = sectionize(noIntro, [2, 3], { cover: true });
    expect(kinds(p)).toEqual(["cover:ledger", "content:a", "content:a1"]);
    expect(p.sections[0]?.nodes).toEqual([]);
    expect(kinds(sectionize(noIntro, "auto"))[0]).toBe("cover:ledger");
  });

  test("without the option a level list finds no title, as before", () => {
    // Today's result, pinned: the deck's level override must not change.
    for (const options of [undefined, {}, { cover: false }]) {
      const p = sectionize(withIntro, [2, 3], options);
      expect(p.titleHeading).toBeNull();
      expect(kinds(p)).toEqual(["title:ledger", "content:a", "content:a1"]);
      expect(kinds(sectionize(noIntro, [2, 3], options))).toEqual(["content:a", "content:a1"]);
    }
  });

  test("auto finds the title anyway, so the option changes nothing there", () => {
    const auto = sectionize(withIntro, "auto");
    expect(sectionize(withIntro, "auto", { cover: true })).toEqual(auto);
    expect(sectionize(withIntro, "auto", { cover: false })).toEqual(auto);
  });
});

describe("the emptyTitles option: headings above the slide level with no text (decision 141)", () => {
  // The map keeps every heading above L as a frame; the deck keeps such a
  // heading only as a breadcrumb.
  const parts = parseMarkdown("# Part one\n\n## A\n\na\n\n# Part two\n\n## B\n\nb\n");

  test("keeps a heading above the slide level as an empty title section with its anchor", () => {
    const p = sectionize(parts, [2], { emptyTitles: true });
    expect(kinds(p)).toEqual(["title:part-one", "content:a", "title:part-two", "content:b"]);
    expect(p.sections[0]?.nodes).toEqual([]);
    expect(p.sections[2]?.breadcrumb).toEqual([]);
  });

  test("without it such headings stay breadcrumbs only, as before", () => {
    for (const options of [undefined, {}, { emptyTitles: false }]) {
      expect(kinds(sectionize(parts, [2], options))).toEqual(["content:a", "content:b"]);
    }
  });

  test("a part after a thematic break keeps its id and number", () => {
    const root = parseMarkdown("## A\n\na\n\n# Part two\n\n---\n\nx\n\n---\n\ny\n\n## B\n\nb\n");
    expect(kinds(sectionize(root, [2]))).toEqual([
      "content:a",
      "content:part-two-part-2",
      "content:part-two-part-3",
      "content:b",
    ]);
    expect(kinds(sectionize(root, [2], { emptyTitles: true }))).toEqual([
      "content:a",
      "title:part-two",
      "content:part-two-part-2",
      "content:part-two-part-3",
      "content:b",
    ]);
  });

  test("leading comments and the cover are the same with it", () => {
    const root = parseMarkdown("<!-- note -->\n\n# Doc\n\n## A\n\na\n");
    const before = sectionize(root, "auto");
    const after = sectionize(root, "auto", { emptyTitles: true });
    expect(after).toEqual(before);
    expect(kinds(after)).toEqual(["cover:doc", "content:a"]);
    expect(after.leadingComments).toHaveLength(1);
    const listed = sectionize(
      parseMarkdown("<!-- note -->\n\n# One\n\n# Two\n\n## A\n\na\n"),
      [2],
      {
        emptyTitles: true,
      },
    );
    expect(kinds(listed)).toEqual(["title:one", "title:two", "content:a"]);
    expect(listed.leadingComments).toHaveLength(1);
  });
});

describe("acceptance fixture", () => {
  const p = plan(fixture);

  test("the fixture's H1 is the cover and H2 is the slide level", () => {
    expect(p.levels).toEqual([2]);
    expect(p.sections[0]?.kind).toBe("cover");
    expect(p.sections[0]?.title).toBe("Ledgerline: payment ledger redesign");
  });

  test("every H2 becomes one slide, plus the setext trap in the appendix", () => {
    const h2 = fixture.split("\n").filter((l) => l.startsWith("## ")).length;
    expect(p.sections.filter((s) => s.kind === "content")).toHaveLength(h2 + 1);
    // The setext heading spans three source lines; soft breaks read as spaces.
    expect(ids(p)).toContain(
      "the-next-line-is-three-hyphens-directly-under-this-paragraph-with-no-blank-line-between-commonmark-reads-that-as-a-level-2-setext-heading-not-as-a-slide-break-so-this-whole-paragraph-becomes-a-heading",
    );
  });

  test("the H2 slides carry the document title as breadcrumb", () => {
    const failure = p.sections.find((s) => s.id === "failure-handling");
    expect(failure?.breadcrumb).toEqual(["Ledgerline: payment ledger redesign"]);
    expect(failure?.nodes.filter((n) => n.type === "heading").map((n) => n.depth)).toEqual([
      3, 3, 3, 3, 3, 3,
    ]);
  });
});

// ---- Properties ---------------------------------------------------------

const block = fc.oneof(
  fc.integer({ min: 1, max: 4 }).map((d) => `${"#".repeat(d)} Heading ${d}`),
  fc.constantFrom("A paragraph.", "- item\n- item", "| a | b |\n|---|---|\n| 1 | 2 |"),
  fc.constant("---"),
  fc.constant("```\ncode\n---\nmore\n```"),
  fc.constant("Setext heading\n---"),
  fc.constantFrom("## 🚀", "### ???", "Text with a note.[^a]", "[^a]: The note.", "[r]: /x"),
  fc.constantFrom("<!-- A speaker note. -->", "<!-- markdownlint-disable MD041 -->"),
  fc.constantFrom("> ### Heading 3", "- ## Heading 2", "[^b]: Note.\n\n    ## Heading 2"),
  // Blank to `trim()`, but paragraphs GitHub renders: the usual blank slide (decision 201).
  fc.constantFrom("&nbsp;", "　"),
);
const doc = fc.array(block, { minLength: 0, maxLength: 25 }).map((blocks) => blocks.join("\n\n"));
const option = fc.oneof(
  fc.constant("auto" as const),
  fc.constantFrom(1, 2, 3, 4) as fc.Arbitrary<1 | 2 | 3 | 4>,
);

const isDefinition = (n: RootContent) => n.type === "definition" || n.type === "footnoteDefinition";

const emittedNodes = (p: SectionPlan): RootContent[] =>
  p.sections.flatMap((s) => (s.heading ? [s.heading, ...s.nodes] : s.nodes));

describe("properties", () => {
  fcTest.prop([doc, option])("no content is lost or duplicated, and order is kept", (md, opt) => {
    const root = parseMarkdown(md);
    const p = sectionize(root, opt);
    const emitted = emittedNodes(p);
    const minLevel = Math.min(...p.levels);
    // Only thematic breaks (slide markers) and title-level headings without
    // text of their own (kept as breadcrumbs) may be left out. Definitions
    // move to `p.definitions`, which every slide can draw from, and comments
    // that open the document move to `p.leadingComments` (decision 107).
    const expected = root.children.filter(
      (n) =>
        n.type !== "thematicBreak" &&
        !isDefinition(n) &&
        (emitted.includes(n) || !(n.type === "heading" && n.depth < minLevel)),
    );
    expect([...p.leadingComments, ...emitted]).toEqual(expected);
    expect(p.leadingComments.every((n) => n.type === "html")).toBe(true);
    expect(p.definitions).toEqual(root.children.filter(isDefinition));
  });

  fcTest.prop([doc, option])("a deck never opens on a blank slide of comments", (md, opt) => {
    // A part after a title-level heading carries that title, so it is not blank.
    const first = plan(md, opt).sections[0];
    if (first && first.heading === null && first.title === "") {
      expect(first.nodes.some((n) => n.type !== "html" || !n.value.startsWith("<!--"))).toBe(true);
    }
  });

  fcTest.prop([doc, option])(
    "no section without a heading holds comments alone, anywhere in the deck (decisions 107 and 201)",
    (md, opt) => {
      // Such a slide shows nothing, or only the title of the section it continues.
      for (const s of plan(md, opt).sections) {
        if (s.heading === null) expect(onlyComments(s.nodes), `${s.id}`).toBe(false);
      }
    },
  );

  fcTest.prop([doc, option])(
    "only comments join an earlier section across a thematic break (decision 201)",
    (md, opt) => {
      // Anything else after a break is something GitHub shows, so it opens its own slide.
      const root = parseMarkdown(md);
      const at = new Map(root.children.map((n, i) => [n, i]));
      for (const s of sectionize(root, opt).sections) {
        const nodes = s.heading ? [s.heading, ...s.nodes] : s.nodes;
        const first = at.get(nodes[0]!)!;
        for (const n of nodes) {
          const crossed = root.children
            .slice(first, at.get(n))
            .some((m) => m.type === "thematicBreak");
          if (crossed) expect(n.type, `${s.id}`).toBe("html");
        }
      }
    },
  );

  fcTest.prop([doc])("every heading outside a footnote has a non-empty, linkable anchor", (md) => {
    const root = parseMarkdown(md);
    const anchors = [...sectionize(root).headingIds.values()];
    let headings = 0;
    visit(root, (node) => {
      if (node.type === "footnoteDefinition") return SKIP;
      if (node.type === "heading") headings += 1;
    });
    expect(anchors).toHaveLength(headings);
    expect(new Set(anchors).size).toBe(anchors.length);
    for (const a of anchors) expect(a).toMatch(/^[\p{Alphabetic}\p{M}\p{N}\p{Pc}-]+$/u);
  });

  fcTest.prop([doc, option])("section ids are unique", (md, opt) => {
    const p = plan(md, opt);
    expect(new Set(ids(p)).size).toBe(p.sections.length);
  });

  fcTest.prop([doc])("sections appear in document order", (md) => {
    const lines = plan(md).sections.map((s) => s.line);
    expect(lines).toEqual(lines.toSorted((a, b) => a - b));
  });

  fcTest.prop([doc, option])(
    "every content section opens at a slide level or continues one",
    (md, opt) => {
      const p = sectionize(parseMarkdown(md), opt);
      for (const s of p.sections) {
        if (s.kind === "content" && s.heading) expect(p.levels).toContain(s.heading.depth);
        if (s.kind === "title") expect(s.nodes.length).toBeGreaterThan(0);
      }
    },
  );
});

describe("mutation survivors: the title rule, ids, heading text and level lists", () => {
  test("a lone H1 is a slide, not a cover: with nothing under it there is no document to title", () => {
    const p = plan("# Only\n\nbody\n");
    expect(p.titleHeading).toBeNull();
    expect(p.levels).toEqual([1]);
    expect(p.sections.map((s) => s.kind)).toEqual(["content"]);
  });

  test("an H1 that comes after another heading is never the document title", () => {
    // A "# Late" below a "##" is a section break of the document, not its name.
    const p = plan("## Intro\n\ntext\n\n# Late\n\ntext\n");
    expect(p.titleHeading).toBeNull();
    expect(p.sections.map((s) => s.kind)).toEqual(["content", "content"]);
  });

  test("a level list is deduplicated and sorted, so the shallowest level is the one that gets title slides", () => {
    const p = plan("# One\n\nx\n\n## Two\n\ny\n\n### Three\n\nz\n\n#### Four\n\nw\n", [4, 2, 3, 3]);
    expect(p.levels).toEqual([2, 3, 4]);
    expect(p.sections.map((s) => `${s.kind}:${s.title}`)).toEqual([
      "title:One",
      "content:Two",
      "content:Three",
      "content:Four",
    ]);
  });

  test("a fallback anchor stays short however long the emoji heading is", () => {
    const text = "🚀".repeat(12);
    expect(ids(plan(`## ${text}\n\nx\n`))).toEqual([`heading-${Array(8).fill("1f680").join("-")}`]);
  });

  test("content before the first heading is an unnamed slide that belongs to no section", () => {
    const p = plan("Some intro text.\n\n## A\n\na\n");
    const [lead] = p.sections;
    expect(lead).toMatchObject({ id: "intro", kind: "content", heading: null, title: "" });
    expect(lead?.breadcrumb).toEqual([]);
  });

  test("a part id never collides with a heading's anchor, however many collide in a row", () => {
    // "## A part 2" and "## A part 2 2" already own a-part-2 and a-part-2-2, so
    // the part a break makes after "## A" must step to the next free number:
    // two slides with one id would make a link open the wrong one.
    const md = "## A\n\nx\n\n---\n\ny\n\n## A part 2\n\nz\n\n## A part 2 2\n\nw\n";
    expect(ids(plan(md))).toEqual(["a", "a-part-2-3", "a-part-2", "a-part-2-2"]);
  });

  test("a heading's title collapses runs of whitespace and drops the edges, as a reader sees it", () => {
    // A no-break space is whitespace to `\s` but the Markdown parser keeps it.
    const p = plan("##  Foo    bar\n\nx\n\n## Next\n\nn\n");
    expect(p.sections[0]?.title).toBe("Foo bar");
  });
});

describe("section lines and parts, for editor sync", () => {
  const md = "Lead text.\n\n## A\n\nx\n\n---\n\ny\n\n## B\n\nz\n";

  test("every section reports the 1-based source line it starts on, so the editor can follow the slide", () => {
    expect(plan(md).sections.map((s) => s.line)).toEqual([1, 3, 9, 11]);
  });

  test("a part made by a thematic break is a content slide, so it is paginated like any other", () => {
    expect(plan(md).sections.map((s) => s.kind)).toEqual([
      "content",
      "content",
      "content",
      "content",
    ]);
    expect(ids(plan(md))).toEqual(["intro", "a", "a-part-2", "b"]);
  });
});
