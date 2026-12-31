import { fc, test as fcTest } from "@fast-check/vitest";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseMarkdown, sectionize, type SectionPlan } from "../sectioning/sectionize";
import {
  COLUMN_GAP,
  FRAME_GAP,
  FRAME_WIDTH,
  type FrameRect,
  mapColumns,
  mapPlan,
  MAX_PLACE,
  MIN_FRAME_HEIGHT,
  nudge,
  type Place,
  placeFrames,
} from "./layout";
import { FIT_MARGIN, fitFrame } from "./camera";

const fixture = readFileSync(new URL("../../fixtures/ledger-redesign.md", import.meta.url), "utf8");

// The map's own plan: the document's level L and L + 1 (decision 140), never
// the viewer's level override.
const plan = (md: string) => mapPlan(parseMarkdown(md));
const columnIds = (p: SectionPlan) => mapColumns(p).map((column) => column.map((f) => f.id));
const kinds = (p: SectionPlan) => p.sections.map((s) => `${s.kind}:${s.id}`);

describe("mapPlan: the map sections one level deeper than the deck (decision 140)", () => {
  test("L skips the document title, as auto does, so a README maps at ## and ###", () => {
    const p = plan("# Title\n\nintro\n\n## A\n\na\n\n### B\n\nb\n");
    expect(p.levels).toEqual([2, 3]);
    expect(kinds(p)).toEqual(["cover:title", "content:a", "content:b"]);
  });

  test("the cover frame has the id of the deck's cover slide, with or without an intro", () => {
    // Row 140: a frame's id is the id a slide has. The deck keeps an empty cover.
    for (const md of [
      "# Ledger\n\nIntro.\n\n## A\n\na\n\n### A1\n\nx\n",
      "# Ledger\n\n## A\n\na\n\n### A1\n\nx\n",
    ]) {
      const root = parseMarkdown(md);
      expect(sectionize(root, "auto").sections[0]?.id).toBe("ledger");
      expect(kinds(mapPlan(root))).toEqual(["cover:ledger", "content:a", "content:a1"]);
      expect(columnIds(mapPlan(root))).toEqual([["ledger"], ["a", "a1"]]);
    }
  });

  test("with no heading at L + 1 the map plan is the deck's auto plan", () => {
    for (const md of ["# Ledger\n\nIntro.\n\n## A\n\na\n", "one\n\n---\n\ntwo\n", ""]) {
      const root = parseMarkdown(md);
      expect(mapPlan(root)).toEqual(sectionize(root, "auto"));
    }
  });

  test("any top-level heading at L + 1 adds that level, whatever follows it (decision 141)", () => {
    // Row 141 reads 140 as written, wider than autoSlideLevel's test: "### B"
    // and "### D" open frames although a #### heading follows each.
    const p = plan("## A\n\na\n\n### B\n\n#### C\n\nc\n\n### D\n\n#### E\n\ne\n");
    expect(p.levels).toEqual([2, 3]);
    expect(columnIds(p)).toEqual([["a", "b", "d"]]);
    // An L + 1 heading as the last block is an empty frame holding its heading.
    const q = plan("## A\n\na\n\n### B\n");
    expect(q.levels).toEqual([2, 3]);
    expect(columnIds(q)).toEqual([["a", "b"]]);
    expect(q.sections[1]?.nodes).toEqual([]);
  });

  test("a heading at L + 1 inside a quote or a list opens no frame, and L = 6 has no L + 1", () => {
    expect(plan("## A\n\na\n\n> ### Q\n\n- ### R\n").levels).toEqual([2]);
    expect(plan("###### A\n\na\n\n###### B\n\nb\n").levels).toEqual([6]);
  });

  test("a heading above L with no text keeps its frame and opens its column (decision 141)", () => {
    // "# Part two" has no text of its own: the deck drops it as a breadcrumb,
    // the map keeps it as a frame that holds the heading alone.
    const p = plan("## A\n\na\n\n# Part two\n\n### Sub\n\ns\n\n## B\n\nb\n");
    expect(columnIds(p)).toEqual([["a"], ["part-two", "sub"], ["b"]]);
    expect(p.sections[1]).toMatchObject({ kind: "title", id: "part-two", nodes: [] });
  });

  test("a thematic-break part under an empty heading above L stays in that heading's column", () => {
    // The part keeps the id the deck gives it: keeping the empty section does
    // not change the part numbering.
    const md = "## A\n\na\n\n# Part two\n\n---\n\nx\n\n## B\n\nb\n";
    const root = parseMarkdown(md);
    expect(kinds(sectionize(root, "auto"))).toEqual([
      "content:a",
      "content:part-two-part-2",
      "content:b",
    ]);
    expect(columnIds(mapPlan(root))).toEqual([["a"], ["part-two", "part-two-part-2"], ["b"]]);
  });

  test("a part above L whose only text sits under an L + 1 heading keeps its frame", () => {
    // The deck at auto keeps "# Part one" as a title slide holding "### Sub".
    // At [2, 3] "### Sub" opens its own section and "# Part one" holds its
    // heading alone, with the slide's id. "# Part two" has no text: a frame too.
    const md = "# Part one\n\n### Sub\n\ns\n\n## A\n\na\n\n# Part two\n\n## B\n\nb\n";
    const root = parseMarkdown(md);
    expect(kinds(sectionize(root, "auto"))).toEqual(["title:part-one", "content:a", "content:b"]);
    expect(kinds(mapPlan(root))).toEqual([
      "title:part-one",
      "content:sub",
      "content:a",
      "title:part-two",
      "content:b",
    ]);
    expect(columnIds(mapPlan(root))).toEqual([["part-one", "sub"], ["a"], ["part-two"], ["b"]]);
  });

  test("consecutive empty headings above L get a frame and a column each", () => {
    expect(columnIds(plan("# One\n\n# Two\n\n## A\n\na\n"))).toEqual([["one"], ["two"], ["a"]]);
  });

  test("a document with headings but no L gets the auto plan, one column", () => {
    // "## A" is followed by a thematic break, so autoSlideLevel finds no level;
    // with no L there is nothing "above L" (row 140: the plan of 139).
    const root = parseMarkdown("## A\n\n---\n\nx\n");
    const p = mapPlan(root);
    expect(p.levels).toEqual([]);
    expect(p).toEqual(sectionize(root, "auto"));
    expect(columnIds(p)).toEqual([["a-part-2"]]);
  });

  test("a part that holds only comments opens no frame, and its comment changes no other frame (decision 202)", () => {
    // The deck's part and the map's part are different parts, and neither shows.
    const root = parseMarkdown(
      "## A\n\na\n\n### X\n\nx\n\n---\n\n<!-- c -->\n\n---\n\ny\n\n## B\n\nb\n",
    );
    expect(sectionize(root, "auto").sections.map((s) => s.id)).toEqual(["a", "a-part-3", "b"]);
    const p = mapPlan(root);
    expect(columnIds(p)).toEqual([["a", "x", "x-part-3"], ["b"]]);
    expect(p.sections[1]?.nodes.map((n) => n.type)).toEqual(["paragraph"]);
    // The frame before still holds its heading alone, so it keeps its own height (191).
    const bare = mapColumns(plan("## A\n\na\n\n### X\n\n---\n\n<!-- c -->\n\n## B\n\nb\n"));
    expect(bare.flat().map((f) => [f.id, f.headingOnly])).toEqual([
      ["a", false],
      ["x", true],
      ["b", false],
    ]);
  });

  test("part ids differ between the deck and the map by design", () => {
    // The one known difference: a part continues the last section opened, and
    // the map opens more sections. Step 3's address mapping has to handle it.
    const root = parseMarkdown("## A\n\na\n\n### X\n\nx1\n\n---\n\nx2\n");
    expect(sectionize(root, "auto").sections.map((s) => s.id)).toEqual(["a", "a-part-2"]);
    expect(mapPlan(root).sections.map((s) => s.id)).toEqual(["a", "x", "x-part-2"]);
  });
});

describe("mapColumns: columns from the map plan (decisions 139 and 140)", () => {
  test("a README-shaped document: the cover, then one column per ## with its ### stacked", () => {
    const md = [
      "# Ledger",
      "Intro.",
      "## One",
      "a",
      "## Two",
      "b",
      "### Two A",
      "c",
      "### Two B",
      "d",
      "## Three",
      "e",
    ].join("\n\n");
    const p = plan(md);
    expect(p.levels).toEqual([2, 3]);
    expect(columnIds(p)).toEqual([["ledger"], ["one"], ["two", "two-a", "two-b"], ["three"]]);
    expect(mapColumns(p)[2]).toEqual([
      { id: "two", title: "Two", depth: 2, headingOnly: false },
      { id: "two-a", title: "Two A", depth: 3, headingOnly: false },
      { id: "two-b", title: "Two B", depth: 3, headingOnly: false },
    ]);
  });

  test("a document whose sections are # headings gets one column per #", () => {
    const p = plan("# A\n\na\n\n# B\n\nb\n");
    expect(p.levels).toEqual([1]);
    expect(columnIds(p)).toEqual([["a"], ["b"]]);
  });

  test("a document of ## headings only has no leading column", () => {
    expect(columnIds(plan("## A\n\na\n\n## B\n\nb\n"))).toEqual([["a"], ["b"]]);
  });

  test("content above the first heading forms the first column", () => {
    expect(columnIds(plan("Some text.\n\n## A\n\na\n"))).toEqual([["intro"], ["a"]]);
  });

  test("thematic-break parts stack under the section they continue", () => {
    const md = "# T\n\nintro\n\n---\n\nmore\n\n## A\n\na1\n\n---\n\na2\n\n## B\n\nb\n";
    const columns = mapColumns(plan(md));
    expect(columns.map((c) => c.map((f) => f.id))).toEqual([
      ["t", "t-part-2"],
      ["a", "a-part-2"],
      ["b"],
    ]);
    // A part has no heading of its own and carries the title of what it continues.
    expect(columns[1]?.[1]).toEqual({
      id: "a-part-2",
      title: "A",
      depth: null,
      headingOnly: false,
    });
  });

  test("a part after a ### frame stacks in the same column, after that frame", () => {
    const md = "## A\n\na\n\n### X\n\nx1\n\n---\n\nx2\n\n## B\n\nb\n";
    expect(columnIds(plan(md))).toEqual([["a", "x", "x-part-2"], ["b"]]);
  });

  test("parts before the first heading stay in the first column", () => {
    expect(columnIds(plan("one\n\n---\n\ntwo\n\n## A\n\na\n"))).toEqual([
      ["intro", "slide-2"],
      ["a"],
    ]);
  });

  test("a document with no headings is one column", () => {
    const p = plan("one\n\n---\n\ntwo\n\n***\n\nthree\n");
    expect(p.levels).toEqual([]);
    expect(columnIds(p)).toEqual([["intro", "slide-2", "slide-3"]]);
  });

  test("an empty document, or one of comments only, has no columns", () => {
    expect(mapColumns(plan(""))).toEqual([]);
    expect(mapColumns(plan("<!-- markdownlint-disable MD041 -->\n"))).toEqual([]);
  });

  test("headings below L + 1 open no frame, so they stay inside theirs", () => {
    const p = plan("## A\n\na\n\n#### Deep\n\nd\n\n## B\n\nb\n");
    expect(p.levels).toEqual([2]);
    expect(columnIds(p)).toEqual([["a"], ["b"]]);
    const q = plan("## A\n\na\n\n### X\n\nx\n\n#### Deep\n\nd\n");
    expect(q.levels).toEqual([2, 3]);
    expect(columnIds(q)).toEqual([["a", "x"]]);
  });

  test("a part heading above L in mid-document opens a column of its own", () => {
    // "# Part two" is above the slide level and carries its own text (the
    // #### note), so the plan keeps it as a `title` section; row 140 lets a
    // heading at L or above open a column.
    const md = "# Part one\n\n## A\n\na\n\n# Part two\n\n#### Note\n\nn\n\n## B\n\nb\n";
    // "# Part one" has no text of its own, so it is a frame of its own too (141).
    const p = plan(md);
    expect(kinds(p)).toEqual(["title:part-one", "content:a", "title:part-two", "content:b"]);
    expect(columnIds(p)).toEqual([["part-one"], ["a"], ["part-two"], ["b"]]);
  });

  test("the acceptance fixture: 23 columns and 40 frames", () => {
    // The fixture has a cover, 22 ## headings (21 ATX and one setext heading in
    // the appendix) and 17 ### headings, each followed by text; its one
    // thematic break sits right before a heading, so it makes no part.
    // Columns: the cover's plus one per ## = 23. Frames: 1 + 22 + 17 = 40.
    const p = plan(fixture);
    const columns = columnIds(p);
    expect(p.levels).toEqual([2, 3]);
    expect(columns.flat()).toEqual(p.sections.map((s) => s.id));
    expect(columns).toHaveLength(23);
    expect(columns.flat()).toHaveLength(40);
    expect(p.sections.filter((s) => s.heading?.depth === 2)).toHaveLength(22);
    expect(p.sections.filter((s) => s.heading?.depth === 3)).toHaveLength(17);
    expect(columns[0]).toEqual(["ledgerline-payment-ledger-redesign"]);
    expect(columns.find((c) => c[0] === "failure-handling")).toEqual([
      "failure-handling",
      "retries",
      "timeouts",
      "poison-messages",
      "partial-failures",
      "duplicate-delivery",
      "clock-skew",
    ]);
  });
});

describe("mapColumns marks the frames that hold only their heading (decision 191)", () => {
  test("a ## whose text all sits in ### parts, and an empty heading above L; nothing else", () => {
    const columns = mapColumns(
      plan("## A\n\n### A1\n\nText.\n\n# Part\n\n## B\n\nText.\n\n## C\n\n<!-- notes -->\n"),
    );
    const marked = columns.flat().map((f) => [f.id, f.headingOnly]);
    // C's comment is a body node, so C keeps the minimum though it shows nothing more.
    expect(marked).toEqual([
      ["a", true],
      ["a1", false],
      ["part", true],
      ["b", false],
      ["c", false],
    ]);
  });

  test("the acceptance fixture: the three ## over ### parts, and two in the appendix", () => {
    // Appendix B's heading is followed straight away by a paragraph that a `---` under it makes
    // a setext `##`, and that heading by `### C`: neither has text of its own.
    const ids = mapColumns(plan(fixture))
      .flat()
      .filter((f) => f.headingOnly)
      .map((f) => f.id);
    expect(ids).toEqual([
      "goals-and-non-goals",
      "failure-handling",
      "appendix",
      "b-a-paragraph-followed-by-a-rule",
      "the-next-line-is-three-hyphens-directly-under-this-paragraph-with-no-blank-line-between-commonmark-reads-that-as-a-level-2-setext-heading-not-as-a-slide-break-so-this-whole-paragraph-becomes-a-heading",
    ]);
  });
});

describe("placeFrames: rectangles from measured heights (decisions 139 and 174)", () => {
  test("frames are one slide wide, so text on the map has its slide size", () => {
    // Compared with the literal: src/deck/pages.ts imports DOM measuring code,
    // which the Node unit project's tsconfig (no DOM lib) cannot type-check.
    expect(FRAME_WIDTH).toBe(1280);
  });

  test("one column down the page: every frame at x = 0, in document order, with the group gaps (decision 174)", () => {
    // Row 174: the map is one column read from the top down. A section's own
    // frames sit a frame gap apart; the next section starts a column gap below,
    // so the sections stay readable as groups.
    const columns = [[{ id: "a" }, { id: "b" }], [{ id: "c" }]];
    const heights = new Map([
      ["a", 1000],
      ["b", 2000],
      ["c", 900],
    ]);
    const { frames, bounds } = placeFrames(columns, heights);
    const bTop = 1000 + FRAME_GAP;
    const cTop = bTop + 2000 + COLUMN_GAP;
    expect(frames).toEqual([
      { id: "a", x: 0, y: 0, width: FRAME_WIDTH, height: 1000, column: 0, row: 0 },
      { id: "b", x: 0, y: bTop, width: FRAME_WIDTH, height: 2000, column: 0, row: 1 },
      { id: "c", x: 0, y: cTop, width: FRAME_WIDTH, height: 900, column: 1, row: 0 },
    ]);
    expect(bounds).toEqual({ width: FRAME_WIDTH, height: cTop + 900 });
  });

  test("a group of one frame still sits a column gap below the previous group", () => {
    const { frames } = placeFrames([[{ id: "a" }], [{ id: "b" }], [{ id: "c" }]], new Map());
    expect(frames.map((f) => f.y)).toEqual([
      0,
      MIN_FRAME_HEIGHT + COLUMN_GAP,
      2 * (MIN_FRAME_HEIGHT + COLUMN_GAP),
    ]);
  });

  test("a short, missing, NaN, negative or infinite height gets the minimum", () => {
    // A frame must stay visible and clickable on the map even when it was not
    // measured (yet) or the measurement is broken.
    const ids = ["short", "missing", "nan", "negative", "infinite"];
    const heights = new Map([
      ["short", 10],
      ["nan", Number.NaN],
      ["negative", -50],
      ["infinite", Number.POSITIVE_INFINITY],
    ]);
    const { frames } = placeFrames([ids.map((id) => ({ id }))], heights);
    expect(frames.map((f) => f.height)).toEqual(ids.map(() => MIN_FRAME_HEIGHT));
  });

  test("a frame that holds only its heading is as tall as it measures; the others keep the minimum (decision 191)", () => {
    // A `##` whose text all sits in `###` parts was a heading over 600 units of nothing.
    const columns = [
      [
        { id: "a", headingOnly: true },
        { id: "a-one", headingOnly: false },
      ],
      [{ id: "b" }],
    ];
    const { frames } = placeFrames(
      columns,
      new Map([
        ["a", 180.4],
        ["a-one", 10],
        ["b", 10],
      ]),
    );
    expect(frames.map((f) => f.height)).toEqual([181, MIN_FRAME_HEIGHT, MIN_FRAME_HEIGHT]);
    expect(frames[1]!.y, "its part right under it").toBe(181 + FRAME_GAP);
  });

  test("a heading-only frame not measured yet, or measured broken, still gets the minimum", () => {
    const ids = ["missing", "nan", "negative", "infinite"];
    const { frames } = placeFrames(
      [ids.map((id) => ({ id, headingOnly: true }))],
      new Map([
        ["nan", Number.NaN],
        ["negative", -50],
        ["infinite", Number.POSITIVE_INFINITY],
      ]),
    );
    expect(frames.map((f) => f.height)).toEqual(ids.map(() => MIN_FRAME_HEIGHT));
  });

  test("a fractional height is rounded up, so no content is cut and edges stay whole", () => {
    // Rule 3: rounding down could clip up to a unit of the frame's last line.
    const { frames } = placeFrames(
      [[{ id: "a" }, { id: "b" }]],
      new Map([
        ["a", 1000.2],
        ["b", 1500],
      ]),
    );
    expect(frames.map((f) => [f.y, f.height])).toEqual([
      [0, 1001],
      [1001 + FRAME_GAP, 1500],
    ]);
  });

  test("no frames give an empty box", () => {
    expect(placeFrames([], new Map())).toEqual({ frames: [], bounds: { width: 0, height: 0 } });
  });

  test("the gap between groups is wider than the gap between frames of a group", () => {
    // A section's frames belong together; the eye groups them by distance.
    expect(COLUMN_GAP).toBeGreaterThan(FRAME_GAP);
  });
});

const frameList = (...list: string[]) => list.map((id) => ({ id }));
const at = (x: number, y: number) => ({ x, y });

describe("placeFrames with stored places (decision 158)", () => {
  const step = MIN_FRAME_HEIGHT + FRAME_GAP;

  test("with no places, placeFrames gives exactly today's column", () => {
    // Rows 174 and 191: a reader who moved nothing sees the column as it was.
    const columns = [
      [{ id: "a" }, { id: "b" }],
      [{ id: "c", headingOnly: true }, { id: "d" }],
    ];
    const heights = new Map([
      ["a", 1000.2],
      ["b", 2000],
      ["c", 180],
      ["d", 10],
    ]);
    const bTop = 1001 + FRAME_GAP;
    const cTop = bTop + 2000 + COLUMN_GAP;
    const dTop = cTop + 180 + FRAME_GAP;
    const column = {
      frames: [
        { id: "a", x: 0, y: 0, width: FRAME_WIDTH, height: 1001, column: 0, row: 0 },
        { id: "b", x: 0, y: bTop, width: FRAME_WIDTH, height: 2000, column: 0, row: 1 },
        { id: "c", x: 0, y: cTop, width: FRAME_WIDTH, height: 180, column: 1, row: 0 },
        { id: "d", x: 0, y: dTop, width: FRAME_WIDTH, height: MIN_FRAME_HEIGHT, column: 1, row: 1 },
      ],
      bounds: { width: FRAME_WIDTH, height: dTop + MIN_FRAME_HEIGHT },
    };
    expect(placeFrames(columns, heights)).toEqual(column);
    expect(placeFrames(columns, heights, new Map())).toEqual(column);
    const fixtureColumns = mapColumns(plan(fixture));
    expect(placeFrames(fixtureColumns, new Map(), new Map())).toEqual(
      placeFrames(fixtureColumns, new Map()),
    );
  });

  test("a moved frame sits at its stored place and its slot stays empty: the frames after it keep their y", () => {
    // Row 158: a moved frame leaves a hole, so nothing below it jumps up.
    const columns = [frameList("a", "b", "c")];
    const { frames } = placeFrames(columns, new Map(), new Map([["b", at(2000, 100)]]));
    expect(frames.map((f) => [f.id, f.x, f.y])).toEqual([
      ["a", 0, 0],
      ["b", 2000, 100],
      ["c", 0, 2 * step],
    ]);
    // Column and row stay the frame's place in the document, not on the map.
    expect(frames[1]).toMatchObject({ column: 0, row: 1, height: MIN_FRAME_HEIGHT });
  });

  test("a frame dropped on free space moves no other frame", () => {
    const columns = [frameList("a", "b"), frameList("c", "d"), frameList("e")];
    const plain = placeFrames(columns, new Map()).frames;
    const { frames } = placeFrames(columns, new Map(), new Map([["c", at(FRAME_WIDTH + 1, 0)]]));
    expect(frames[2]).toMatchObject({ id: "c", x: FRAME_WIDTH + 1, y: 0 });
    expect(frames.filter((f) => f.id !== "c")).toEqual(plain.filter((f) => f.id !== "c"));
  });

  test("a later frame that overlaps an earlier one is pushed straight down below it plus FRAME_GAP; its x is unchanged", () => {
    // Rule 3: no frame covers an earlier one in document order.
    const columns = [frameList("a"), frameList("b")];
    const placed = (x: number, y: number) =>
      placeFrames(columns, new Map(), new Map([["b", at(x, y)]])).frames[1];
    expect(placed(300, 100)).toMatchObject({ x: 300, y: MIN_FRAME_HEIGHT + FRAME_GAP });
    expect(placed(0, 0)).toMatchObject({ x: 0, y: MIN_FRAME_HEIGHT + FRAME_GAP });
    expect(placed(FRAME_WIDTH - 1, MIN_FRAME_HEIGHT - 1), "one unit inside").toMatchObject({
      x: FRAME_WIDTH - 1,
      y: MIN_FRAME_HEIGHT + FRAME_GAP,
    });
    // Touching edges is no overlap: the frame stays where it was dropped.
    expect(placed(FRAME_WIDTH, 0), "right edge on right edge").toMatchObject({
      x: FRAME_WIDTH,
      y: 0,
    });
    expect(placed(0, MIN_FRAME_HEIGHT), "top on bottom").toMatchObject({
      x: 0,
      y: MIN_FRAME_HEIGHT,
    });
  });

  test("an earlier frame dropped on a later frame's slot pushes that frame down", () => {
    const { frames } = placeFrames([frameList("a", "b")], new Map(), new Map([["a", at(0, 900)]]));
    expect(frames.map((f) => f.y)).toEqual([900, 900 + MIN_FRAME_HEIGHT + FRAME_GAP]);
  });

  test("pushing cascades: a pushed frame pushes the later frames it now overlaps", () => {
    const { frames } = placeFrames(
      [frameList("a", "b", "c")],
      new Map(),
      new Map([["a", at(0, 1000)]]),
    );
    const aBottom = 1000 + MIN_FRAME_HEIGHT;
    const bTop = aBottom + FRAME_GAP;
    expect(frames.map((f) => [f.id, f.x, f.y])).toEqual([
      ["a", 0, 1000],
      // b's slot (784) overlaps a: b goes below a.
      ["b", 0, bTop],
      // c's slot (1568) overlaps a, and below a it overlaps b: c goes below b.
      ["c", 0, bTop + MIN_FRAME_HEIGHT + FRAME_GAP],
    ]);
  });

  test("the stored place does not change when a frame is pushed: shrink the neighbour and the frame returns to its stored place", () => {
    const columns = [frameList("a"), frameList("b")];
    const places = new Map([["b", at(0, 1000)]]);
    const grown = placeFrames(columns, new Map([["a", 2000]]), places).frames[1];
    expect(grown).toMatchObject({ x: 0, y: 2000 + FRAME_GAP });
    const shrunk = placeFrames(columns, new Map([["a", 800]]), places).frames[1];
    expect(shrunk).toMatchObject({ x: 0, y: 1000 });
    expect(places.get("b")).toEqual(at(0, 1000));
  });

  test("places outside 0..MAX_PLACE, NaN or fractional are clamped and rounded; an id that is not in the columns is ignored", () => {
    expect(MAX_PLACE).toBe(2 ** 20);
    const one = (place: { x: number; y: number }) => {
      const { x, y } = placeFrames([frameList("a")], new Map(), new Map([["a", place]])).frames[0]!;
      return { x, y };
    };
    expect(one(at(-1, -1e9))).toEqual(at(0, 0));
    expect(one(at(MAX_PLACE + 1, Number.POSITIVE_INFINITY))).toEqual(at(MAX_PLACE, MAX_PLACE));
    expect(one(at(Number.NaN, Number.NEGATIVE_INFINITY))).toEqual(at(0, 0));
    expect(one(at(10.5, 20.4))).toEqual(at(11, 20));
    expect(one(at(MAX_PLACE, MAX_PLACE))).toEqual(at(MAX_PLACE, MAX_PLACE));
    expect(one(at(MAX_PLACE - 0.4, 0.4))).toEqual(at(MAX_PLACE, 0));
    expect(one(at(1, MAX_PLACE - 1))).toEqual(at(1, MAX_PLACE - 1));

    const columns = [frameList("a", "b")];
    expect(placeFrames(columns, new Map(), new Map([["zz", at(5000, 5000)]]))).toEqual(
      placeFrames(columns, new Map()),
    );
  });

  test("bounds hold every frame, moved ones included, from (0, 0)", () => {
    const far = placeFrames([frameList("a", "b")], new Map(), new Map([["b", at(5000, 9000)]]));
    expect(far.bounds).toEqual({ width: 5000 + FRAME_WIDTH, height: 9000 + MIN_FRAME_HEIGHT });
    // The last frame's empty slot is not part of the box: only frames count.
    const beside = placeFrames(
      [frameList("a"), frameList("b")],
      new Map(),
      new Map([["b", at(1400, 0)]]),
    );
    expect(beside.bounds).toEqual({ width: 1400 + FRAME_WIDTH, height: MIN_FRAME_HEIGHT });
    // A frame moved away from the origin leaves the box starting at (0, 0).
    const away = placeFrames([frameList("a")], new Map(), new Map([["a", at(300, 200)]]));
    expect(away.bounds).toEqual({ width: 300 + FRAME_WIDTH, height: 200 + MIN_FRAME_HEIGHT });
  });

  test("2,000 frames, half of them stored on one spot, take under 50 ms of processor time to place", () => {
    // Row 158 risk: overlap resolution runs on every height report while a
    // document loads, and a pile of frames on one spot is its worst case. Starting
    // over from the top after each push would take 1.8 s here.
    // Processor time of this thread, not the clock: on a busy machine the clock
    // also counts the time other processes ran.
    const columns = Array.from({ length: 200 }, (_column, c) =>
      Array.from({ length: 10 }, (_, r) => ({ id: `f${c}-${r}` })),
    );
    const places = new Map(
      columns
        .flat()
        .filter((_, i) => i % 2 === 1)
        .map((f) => [f.id, at(640, 0)]),
    );
    const start = process.threadCpuUsage();
    const { frames } = placeFrames(columns, new Map(), places);
    const { user, system } = process.threadCpuUsage(start);
    expect(frames).toHaveLength(2000);
    // Under mutation testing the counting takes the time (vitest.mutation.config.ts).
    expect((user + system) / 1000).toBeLessThan(process.env["INSTRUMENTED"] ? 20_000 : 50);
  });
});

describe("nudge: an arrow key's move of a frame (decision 158, Keys)", () => {
  /** Frames 720 units tall in one group, `f0` at `places[0]` and so on; null keeps the slot. */
  const framesAt = (...places: (Place | null)[]) =>
    placeFrames(
      [places.map((_, i) => ({ id: `f${i}` }))],
      new Map(),
      new Map(places.flatMap((p, i) => (p ? [[`f${i}`, p] as const] : []))),
    ).frames;
  const nudged = (at: Place, key: string) => nudge(framesAt(at), "f0", key);

  test("nudge moves 64 units per arrow and stops at 0 and MAX_PLACE", () => {
    // A frame gap, so a reader who holds an arrow moves a frame by the map's own rhythm.
    expect(FRAME_GAP).toBe(64);
    const from = { x: 640, y: 1280 };
    expect(nudged(from, "ArrowRight")).toEqual({ x: 704, y: 1280 });
    expect(nudged(from, "ArrowLeft")).toEqual({ x: 576, y: 1280 });
    expect(nudged(from, "ArrowDown")).toEqual({ x: 640, y: 1344 });
    expect(nudged(from, "ArrowUp")).toEqual({ x: 640, y: 1216 });
    // The map's top and left edges hold (the origin stays), and the stored range's end.
    expect(nudged({ x: 30, y: 0 }, "ArrowLeft")).toEqual({ x: 0, y: 0 });
    expect(nudged({ x: 0, y: 63 }, "ArrowUp")).toEqual({ x: 0, y: 0 });
    expect(nudged({ x: MAX_PLACE - 1, y: 0 }, "ArrowRight")).toEqual({ x: MAX_PLACE, y: 0 });
    expect(nudged({ x: 0, y: MAX_PLACE }, "ArrowDown")).toEqual({ x: 0, y: MAX_PLACE });
  });

  test("any other key, and a frame the map does not have, is no move", () => {
    for (const key of ["PageDown", "Home", " ", "Enter", "0", "a"])
      expect(nudged({ x: 64, y: 64 }, key), `${key}`).toBeNull();
    expect(nudge(framesAt(null), "gone", "ArrowUp")).toBeNull();
  });

  test("Up under an earlier frame goes past it where there is room above, else the frame stays", () => {
    // It bounced: drawn over the frame above, `placeFrames` put it back below, a gap lower.
    const under = framesAt({ x: 0, y: 2000 }, { x: 0, y: 2720 });
    expect(nudge(under, "f1", "ArrowUp")).toEqual({ x: 0, y: 2000 - 720 - FRAME_GAP });
    const noRoom = framesAt(null, { x: 0, y: 720 });
    expect(nudge(noRoom, "f1", "ArrowUp")).toEqual({ x: 0, y: 720 });
  });

  test("Left beside the column stays, and is never thrown below every frame of it", () => {
    // Pressed from y 0 it landed under the whole column, 1,696 units down.
    const beside = framesAt(null, null, { x: 1320, y: 0 });
    expect(nudge(beside, "f2", "ArrowLeft")).toEqual({ x: 1320, y: 0 });
    // With room on the far side it goes there.
    const between = framesAt({ x: 2000, y: 0 }, { x: 3300, y: 0 });
    expect(nudge(between, "f1", "ArrowLeft")).toEqual({ x: 2000 - 1280 - FRAME_GAP, y: 0 });
  });

  test("Right and Down past earlier frames land beyond the last one in the way", () => {
    const right = framesAt({ x: 1300, y: 0 }, { x: 2700, y: 0 }, { x: 0, y: 0 });
    expect(nudge(right, "f2", "ArrowRight")).toEqual({ x: 2700 + 1280 + FRAME_GAP, y: 0 });
    const down = framesAt({ x: 0, y: 740 }, { x: 0, y: 1500 }, { x: 0, y: 0 });
    expect(nudge(down, "f2", "ArrowDown")).toEqual({ x: 0, y: 1500 + 720 + FRAME_GAP });
  });

  fcTest.prop([
    fc.array(fc.option(fc.record({ x: fc.nat(4000), y: fc.nat(6000) })), {
      minLength: 1,
      maxLength: 8,
    }),
    fc.nat(7),
    fc.constantFrom("ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"),
  ])(
    "an arrow moves a frame the way it points or not at all, and it is drawn there",
    (places, n, key) => {
      const frames = framesAt(...places);
      const from = frames[n % frames.length]!;
      const to = nudge(frames, from.id, key)!;
      const across = key === "ArrowLeft" || key === "ArrowRight";
      const forward = key === "ArrowRight" || key === "ArrowDown";
      expect(across ? to.y : to.x).toBe(across ? from.y : from.x);
      const moved = across ? to.x - from.x : to.y - from.y;
      expect(forward ? moved : -moved).toBeGreaterThanOrEqual(0);
      const next = places.map((p, i) => (`f${i}` === from.id ? to : p));
      const drawn = framesAt(...next).find((f) => f.id === from.id)!;
      expect({ x: drawn.x, y: drawn.y }).toEqual(to);
    },
  );
});

describe("the whole map is the column at the pane's width, from its top (decisions 174 and 190)", () => {
  test("every frame of the fixture spans the pane's width inside the margin, on one vertical line, the first at the top", () => {
    // The `0` key: one column of 40 frames, a tall narrow map. Fitted to the pane's height it
    // was a strip nobody could read (decision 190), so the width sets the scale and the
    // reader scrolls down from the first frame.
    const { frames, bounds } = placeFrames(mapColumns(plan(fixture)), new Map());
    expect(bounds.width).toBe(FRAME_WIDTH);
    const pane = { width: 1200, height: 800 };
    const { x, y, scale } = fitFrame({ x: 0, y: 0, width: bounds.width }, bounds, pane);
    expect(frames).toHaveLength(40);
    for (const f of frames) {
      const left = x + f.x * scale;
      expect(left).toBeCloseTo(FIT_MARGIN, 6);
      expect(left + f.width * scale).toBeCloseTo(pane.width - FIT_MARGIN, 6);
    }
    expect(y + frames[0]!.y * scale).toBeCloseTo(FIT_MARGIN, 6);
    const last = frames.at(-1)!;
    expect(y + last.y * scale, "the last frame lies further down").toBeGreaterThan(pane.height);
  });
});

// ---- Properties ---------------------------------------------------------

// The block generator of src/sectioning/sectionize.test.ts: headings, thematic
// breaks, setext headings, fences holding `---`, comments and definitions.
const block = fc.oneof(
  fc.integer({ min: 1, max: 4 }).map((d) => `${"#".repeat(d)} Heading ${d}`),
  fc.constantFrom("A paragraph.", "- item\n- item", "| a | b |\n|---|---|\n| 1 | 2 |"),
  fc.constant("---"),
  fc.constant("```\ncode\n---\nmore\n```"),
  fc.constant("Setext heading\n---"),
  fc.constantFrom("## 🚀", "### ???", "Text with a note.[^a]", "[^a]: The note.", "[r]: /x"),
  fc.constantFrom("<!-- A speaker note. -->", "<!-- markdownlint-disable MD041 -->"),
  fc.constantFrom("> ### Heading 3", "- ## Heading 2", "[^b]: Note.\n\n    ## Heading 2"),
  fc.constantFrom("&nbsp;", "　"),
);
const doc = fc.array(block, { minLength: 0, maxLength: 25 }).map((blocks) => blocks.join("\n\n"));

// Heights as a measurement can deliver them, broken ones included. "Huge" stays
// below 2^53 / (frames per column), so sums are exact doubles.
const height = fc.oneof(
  fc.integer({ min: 0, max: 5000 }),
  fc.integer({ min: 5000, max: 1e12 }),
  fc.double({ min: -1e6, max: 1e6, noNaN: true }),
  fc.constantFrom(0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
);
// Columns of frames with unique ids, and a height (or none) for each frame.
const layout = fc
  .array(fc.array(fc.option(height, { nil: undefined }), { minLength: 1, maxLength: 6 }), {
    maxLength: 8,
  })
  .map((cols) => {
    let n = 0;
    const heights = new Map<string, number>();
    const columns = cols.map((col) =>
      col.map((h) => {
        const id = `f${n++}`;
        if (h !== undefined) heights.set(id, h);
        return { id };
      }),
    );
    return { columns, heights };
  });

// A stored place as a record or a drag can deliver it: mostly near the column,
// so frames land on each other, sometimes past the caps or broken.
const coordinate = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 6000 }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: MAX_PLACE }) },
  { weight: 1, arbitrary: fc.double({ min: -1e7, max: 1e7 }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(-1, MAX_PLACE, MAX_PLACE + 1, Number.NaN, Number.POSITIVE_INFINITY),
  },
);
const storedPlace = fc.record({ x: coordinate, y: coordinate });
/** What a stored coordinate becomes: whole units in 0..MAX_PLACE, NaN at 0. */
const clamp = (n: number) =>
  Number.isNaN(n) ? 0 : Math.round(Math.min(MAX_PLACE, Math.max(0, n)));
// A layout with stored places for some of its frames, and for ids it does not have.
const withPlaces = layout.chain(({ columns, heights }) =>
  fc
    .tuple(
      fc.array(fc.option(storedPlace, { nil: undefined }), {
        minLength: columns.flat().length,
        maxLength: columns.flat().length,
      }),
      fc.array(storedPlace, { maxLength: 2 }),
    )
    .map(([own, strangers]) => {
      const places = new Map<string, { x: number; y: number }>();
      columns.flat().forEach((f, i) => {
        const p = own[i];
        if (p) places.set(f.id, p);
      });
      strangers.forEach((p, i) => places.set(`gone-${i}`, p));
      return { columns, heights, places };
    }),
);

const overlap = (a: FrameRect, b: FrameRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("properties", () => {
  fcTest.prop([doc])("every section of the plan is in exactly one frame, in plan order", (md) => {
    const p = plan(md);
    const columns = mapColumns(p);
    expect(columns.flat().map((f) => f.id)).toEqual(p.sections.map((s) => s.id));
  });

  fcTest.prop([doc])("no column is empty", (md) => {
    for (const column of mapColumns(plan(md))) expect(column.length).toBeGreaterThan(0);
  });

  fcTest.prop([doc])("every column after the first opens with a heading at L or above", (md) => {
    // One parsed tree: the frame's id finds its section, and the section's
    // heading node is compared by its depth. Every other frame is deeper or a part.
    const p = plan(md);
    const byId = new Map(p.sections.map((s) => [s.id, s]));
    const level = p.levels[0] as number;
    mapColumns(p).forEach((column, c) => {
      column.forEach((frame, row) => {
        const depth = byId.get(frame.id)?.heading?.depth;
        const opens = depth !== undefined && depth <= level;
        expect(opens).toBe(row === 0 && (c > 0 || opens));
      });
    });
  });

  fcTest.prop([doc])("every frame id is unique", (md) => {
    const ids = mapColumns(plan(md))
      .flat()
      .map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  fcTest.prop([doc])(
    "every heading at L or above is a section of the map, with the deck's id where the deck has it",
    (md) => {
      // Row 140: a frame's id is the id a slide has; row 141: every heading at
      // or above L has a frame. One tree for both plans, so nodes compare by
      // identity. Parts are left out: their ids differ between the two plans
      // by design (see "part ids differ between the deck and the map").
      const root = parseMarkdown(md);
      const deck = sectionize(root, "auto");
      const map = mapPlan(root);
      expect(map.levels[0]).toBe(deck.levels[0]);
      expect(map.titleHeading).toBe(deck.titleHeading);
      const level = deck.levels[0];
      if (level === undefined) {
        expect(map).toEqual(deck);
        return;
      }
      const upTo = (p: SectionPlan) =>
        p.sections.filter((s) => s.heading && s.heading.depth <= level);
      const mapped = upTo(map);
      expect(mapped.map((s) => s.heading)).toEqual(
        root.children.filter((n) => n.type === "heading" && n.depth <= level),
      );
      for (const section of upTo(deck)) {
        const same = mapped.find((s) => s.heading === section.heading);
        expect(same?.id).toBe(section.id);
        expect(same?.kind).toBe(section.kind);
      }
    },
  );

  fcTest.prop([doc])(
    "mapColumns takes any plan: the deck's at [1, 2, 3] with no cover keeps every section once",
    (md) => {
      const p = sectionize(parseMarkdown(md), [1, 2, 3]);
      const columns = mapColumns(p);
      expect(columns.flat().map((f) => f.id)).toEqual(p.sections.map((s) => s.id));
      for (const column of columns) expect(column.length).toBeGreaterThan(0);
    },
  );

  fcTest.prop([layout])("no two frames overlap", ({ columns, heights }) => {
    const { frames } = placeFrames(columns, heights);
    for (let i = 0; i < frames.length; i++) {
      for (let j = i + 1; j < frames.length; j++) {
        expect(overlap(frames[i]!, frames[j]!)).toBe(false);
      }
    }
  });

  fcTest.prop([layout])(
    "one column, document order, one frame per input frame, x = 0 and exact gaps (decision 174)",
    ({ columns, heights }) => {
      const { frames } = placeFrames(columns, heights);
      expect(frames.map((f) => f.id)).toEqual(columns.flat().map((f) => f.id));
      columns.forEach((column, c) => {
        const placed = frames.filter((f) => f.column === c);
        expect(placed.map((f) => f.row)).toEqual(column.map((_, r) => r));
      });
      expect(frames[0]?.y ?? 0).toBe(0);
      for (const f of frames) expect(f.x).toBe(0);
      for (let i = 1; i < frames.length; i++) {
        const above = frames[i - 1]!;
        const gap = frames[i]!.row === 0 ? COLUMN_GAP : FRAME_GAP;
        expect(frames[i]!.y).toBe(above.y + above.height + gap);
      }
    },
  );

  fcTest.prop([layout])(
    "every frame is one slide wide and at least the minimum tall, in whole units",
    ({ columns, heights }) => {
      for (const f of placeFrames(columns, heights).frames) {
        expect(f.width).toBe(FRAME_WIDTH);
        expect(f.height).toBeGreaterThanOrEqual(MIN_FRAME_HEIGHT);
        expect(Number.isInteger(f.height)).toBe(true);
        const measured = heights.get(f.id);
        if (measured !== undefined && Number.isFinite(measured) && measured > MIN_FRAME_HEIGHT) {
          expect(f.height).toBe(Math.ceil(measured));
        }
      }
    },
  );

  fcTest.prop([layout])(
    "the box contains every frame and touches the outermost ones",
    ({ columns, heights }) => {
      const { frames, bounds } = placeFrames(columns, heights);
      for (const f of frames) {
        expect(f.x).toBeGreaterThanOrEqual(0);
        expect(f.y).toBeGreaterThanOrEqual(0);
        expect(f.x + f.width).toBeLessThanOrEqual(bounds.width);
        expect(f.y + f.height).toBeLessThanOrEqual(bounds.height);
      }
      expect(bounds.width).toBe(Math.max(0, ...frames.map((f) => f.x + f.width)));
      expect(bounds.height).toBe(Math.max(0, ...frames.map((f) => f.y + f.height)));
    },
  );

  fcTest.prop([withPlaces])(
    "with places, every frame appears exactly once, in document order (decision 158)",
    ({ columns, heights, places }) => {
      const { frames } = placeFrames(columns, heights, places);
      expect(frames.map((f) => f.id)).toEqual(columns.flat().map((f) => f.id));
      columns.forEach((column, c) => {
        const ofColumn = frames.filter((f) => f.column === c);
        expect(ofColumn.map((f) => f.row)).toEqual(column.map((_, r) => r));
      });
    },
  );

  fcTest.prop([withPlaces])(
    "with places, no two frames overlap (rule 3)",
    ({ columns, heights, places }) => {
      const { frames } = placeFrames(columns, heights, places);
      for (let i = 0; i < frames.length; i++) {
        for (let j = i + 1; j < frames.length; j++) {
          expect(overlap(frames[i]!, frames[j]!)).toBe(false);
        }
      }
    },
  );

  fcTest.prop([withPlaces])(
    "with places, a frame starts at its clamped place or its slot and only ever moves straight down",
    ({ columns, heights, places }) => {
      // The slot is where the frame sits with nothing moved.
      const slots = placeFrames(columns, heights).frames;
      placeFrames(columns, heights, places).frames.forEach((f, i) => {
        const place = places.get(f.id);
        const x = place ? clamp(place.x) : 0;
        const y = place ? clamp(place.y) : slots[i]!.y;
        expect(f.x).toBe(x);
        expect(f.y).toBeGreaterThanOrEqual(y);
        expect(f.height).toBe(slots[i]!.height);
      });
    },
  );

  fcTest.prop([withPlaces, fc.nat(), storedPlace])(
    "a frame's rect depends only on the frames before it and its own place: moving a later frame changes no earlier rect",
    ({ columns, heights, places }, pick, moved) => {
      const order = columns.flat();
      fc.pre(order.length > 0);
      const k = pick % order.length;
      const before = placeFrames(columns, heights, places).frames;
      const after = placeFrames(columns, heights, new Map(places).set(order[k]!.id, moved)).frames;
      expect(after.slice(0, k)).toEqual(before.slice(0, k));
    },
  );

  fcTest.prop([withPlaces])(
    "with places, the box from (0, 0) contains every frame and touches the outermost ones",
    ({ columns, heights, places }) => {
      const { frames, bounds } = placeFrames(columns, heights, places);
      for (const f of frames) {
        expect(f.x).toBeGreaterThanOrEqual(0);
        expect(f.y).toBeGreaterThanOrEqual(0);
        expect(f.x + f.width).toBeLessThanOrEqual(bounds.width);
        expect(f.y + f.height).toBeLessThanOrEqual(bounds.height);
      }
      expect(bounds.width).toBe(Math.max(0, ...frames.map((f) => f.x + f.width)));
      expect(bounds.height).toBe(Math.max(0, ...frames.map((f) => f.y + f.height)));
    },
  );

  fcTest.prop([layout, fc.nat(), height])(
    "changing one frame's height moves nothing before it in document order",
    ({ columns, heights }, pick, newHeight) => {
      const order = columns.flat();
      fc.pre(order.length > 0);
      const k = pick % order.length;
      const before = placeFrames(columns, heights).frames;
      const edited = new Map(heights).set(order[k]!.id, newHeight);
      const after = placeFrames(columns, edited).frames;
      expect(after.slice(0, k)).toEqual(before.slice(0, k));
    },
  );
});
