import { fc, test as fcTest } from "@fast-check/vitest";
import type { Nodes, Root } from "mdast";
import { visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import { frontMatter } from "./frontMatter";
import { settleInlineMath } from "./math";
import { parseMarkdown, sectionize, type LevelOption, type Section } from "./sectionize";
import { markdownReader } from "./syntax";

/**
 * Front matter (decision 217). Read as Markdown, `---`, `status: accepted`,
 * `---` is a break and a heading, so an ADR opened with a slide about its
 * status. The other mistake is worse: a document that starts with a break
 * must not lose text from its slides. The cases are the files GitHub rendered
 * for docs/research/2026-12-24-front-matter.md.
 */

const REST = "\n\n# Rest\n\nBody text.\n";
const titles = (md: string) => sectionize(parseMarkdown(md)).sections.map((s) => s.title);
const rows = (md: string) => frontMatter(md)?.entries.map(({ key, value }) => [key, value]);

describe("what GitHub shows as a table is front matter", () => {
  test.each([
    ["the usual block", "---\nstatus: accepted\n---", [["status", "accepted"]]],
    ["spaces or a tab after the first fence", "--- \t\na: 1\n---", [["a", "1"]]],
    ["spaces after the last fence", "---\na: 1\n---  ", [["a", "1"]]],
    [
      "Windows line endings",
      "---\r\na: 1\r\nb: 2\r\n---\r",
      [
        ["a", "1"],
        ["b", "2"],
      ],
    ],
    [
      "a blank line inside",
      "---\n\na: 1\n\nb: 2\n\n---",
      [
        ["a", "1"],
        ["b", "2"],
      ],
    ],
    ["a key without a value", "---\nstatus:\n---", [["status", ""]]],
    [
      "keys with spaces",
      "---\nDecision makers: a, b\nkey : z\n---",
      [
        ["Decision makers", "a, b"],
        ["key", "z"],
      ],
    ],
    [
      "quoted keys",
      "---\n\"my key\": x\n'it''s': y\n---",
      [
        ["my key", "x"],
        ["it's", "y"],
      ],
    ],
    [
      "a fence inside a block of text",
      "---\na: |\n  x\n  ---\n  y\nb: 1\n---",
      [
        ["a", "x\n---\ny"],
        ["b", "1"],
      ],
    ],
    // GitHub does so too, and the reader sees one document in both places.
    [
      "a sentence with a colon between two lines",
      "---\n\nNote: read this.\n\n---",
      [["Note", "read this."]],
    ],
    // Comments are how the MADR template explains its fields.
    ["comments around the keys", "---\n# Optional.\na: 1 # why\n# b: 2\n---", [["a", "1"]]],
  ])("%s", (_, block, expected) => {
    expect(rows(block + REST)).toEqual(expected);
    expect(titles(block + REST)).toEqual(["Rest"]);
  });

  test("text right after the block, and a file that ends with it", () => {
    expect(titles("---\na: 1\n---\n# Rest\n\nBody.")).toEqual(["Rest"]);
    expect(rows("---\na: 1\n---")).toEqual([["a", "1"]]);
    expect(titles("---\na: 1\n---")).toEqual([]);
  });
});

describe("what GitHub reads as Markdown stays on the slides", () => {
  test.each([
    ["a blank line first", "\n---\nstatus: accepted\n---"],
    ["an indented first fence", " ---\nstatus: accepted\n---"],
    ["four hyphens first", "----\nstatus: accepted\n---"],
    ["a word after the first fence", "--- yaml\nstatus: accepted\n---"],
    ["dots as the end", "---\nstatus: accepted\n..."],
    ["four hyphens as the end", "---\nstatus: accepted\n----"],
    ["an indented end", "---\nstatus: accepted\n ---"],
    ["no end", "---\nstatus: accepted"],
    ["nothing in it", "---\n---"],
    ["a blank line in it", "---\n\n---"],
    ["a heading alone, which YAML reads as a comment", "---\n# a comment\n---"],
    ["a sentence", "---\nJust some text\n---"],
    ["a heading and text", "---\n\n## Heading\n\nText here.\n\n---"],
    ["a list", "---\n- a: 1\n- b: 2\n---"],
    ["no space after the colon", "---\nhttps://example.com/a\n---"],
    ["TOML", '+++\nstatus = "accepted"\n+++'],
    // GitHub shows an error for these two. A wrong guess here would take text off the slides.
    ["a bold label", "---\n\n**Status:** accepted\n\n---"],
    ["a sentence with a colon that goes on", "---\nNote: read this first\nand then this\n---"],
  ])("%s", (_, block) => {
    expect(frontMatter(block + REST)).toBeNull();
    expect(parseMarkdown(block + REST)).toEqual(asMarkdown(block + REST));
  });
});

describe("a value is shown as its author wrote it", () => {
  const value = (yaml: string) => {
    const got = frontMatter(`---\nkey:${yaml}\nnext: x\n---\n`);
    // Whatever the value holds, it never swallows the key after it.
    expect(got?.entries.at(-1)).toEqual({ key: "next", value: "x" });
    return got?.entries[0]?.value;
  };

  test.each([
    ["a number keeps its digits", " 1.50", "1.50"],
    ["yes stays yes", " yes", "yes"],
    ["null reads as nothing", " ~", ""],
    ["quotes go", ' "a: \\"b\\" \\u00e9"', 'a: "b" é'],
    ["single quotes go", " 'it''s' # why", "it's"],
    ["a quote that never closes stays", ' "a', '"a'],
    ["an escape only YAML knows stays as written", ' "\\x41"', '"\\x41"'],
    ["a hash inside a word is no comment", " a#b # c", "a#b"],
    ["a colour needs quotes in YAML", " #fff", ""],
    ["a short list", ' [a, "b # c"]', '[a, "b # c"]'],
    ["an indented list", "\n  - one\n  - two", "- one\n- two"],
    ["a list at the margin", "\n- one\n- two", "- one\n- two"],
    ["a mapping", "\n    a: 1\n    b:\n      c: 2", "a: 1\nb:\n  c: 2"],
    ["a list over several lines", " [\n  a,\n]", "[\n  a,\n]"],
    ["a folded block", " >-\n  one\n  two", "one\ntwo"],
    ["a block with a blank line", " |\n  one\n\n  two\n", "one\n\ntwo"],
    ["text that goes on", " one\n  two", "one\ntwo"],
    ["markup is text", " <b>x</b> **y**", "<b>x</b> **y**"],
  ])("%s", (_, yaml, expected) => {
    expect(value(yaml)).toBe(expected);
  });
});

test("a block of 200,000 characters in one line is read in linear time", () => {
  const long = 200_000;
  const start = performance.now();
  for (const unit of [" ", "a ", '"', "'", "\\", '\\"', ": ", "#", " #", "a:"]) {
    const run = unit.repeat(long / unit.length);
    for (const line of [run, `a${run}`, `"${run}`, `a: ${run}`, `a: "${run}`, `a: '${run}`])
      frontMatter(`---\n${line}\n---\n`);
  }
  expect(performance.now() - start).toBeLessThan(5_000);
});

// ---- Properties ---------------------------------------------------------

/** The tree without this rule: what `parseMarkdown` gave before decision 217. */
function asMarkdown(markdown: string) {
  const tree = markdownReader(true).parse(markdown);
  settleInlineMath(tree, markdown);
  return tree;
}

const piece = fc.constantFrom(
  "# One",
  "## Two",
  "## Two",
  "### Three",
  "Setext heading\n---",
  "Text: with a colon, $a$ and $5.[^a]",
  "- item\n- item",
  "---",
  "***",
  "    code",
  "```yaml\n---\na: 1\n---\n```",
  "<!-- a note -->",
  "<div>\n\nhtml",
  "[^a]: The note.",
  "[r]: /x",
  "&nbsp;",
  "+++\na = 1\n+++",
);
const doc = fc
  .array(piece, { maxLength: 12 })
  .chain((parts) => fc.constantFrom("\n\n", "\n", "\r\n\r\n").map((gap) => parts.join(gap)));
const option: fc.Arbitrary<LevelOption> = fc.constantFrom<LevelOption[]>("auto", 1, 2, 3, [2, 3]);

/** Mappings YAML and GitHub accept, one entry each. */
const entry = fc.constantFrom(
  "status: accepted",
  "title: Two",
  "# a comment\ndate: 2026-01-02",
  "tags:\n  - a\n  - b",
  "tags:\n- a: 1",
  "text: |\n  # One\n  ---\n\n  more",
  '"q": "x"',
  "empty:",
  "",
);
const block = fc
  .tuple(fc.array(entry, { maxLength: 5 }), fc.constantFrom("\n", "\r\n"), fc.constantFrom("", " "))
  .map(([entries, eol, space]) =>
    ["---", "k: v", ...entries, `---${space}`].join("\n").replaceAll("\n", eol),
  );

/** A section as the deck builds it, with its lines counted from `start`. */
const shape = ({ line, ...section }: Section, start: number) => {
  const plain = structuredClone(section);
  const body: Root = {
    type: "root",
    children: [...plain.nodes, ...(plain.commentsBefore ?? [])],
  };
  visit(body, bare);
  if (plain.heading) visit(plain.heading, bare);
  return { ...plain, line: line - start };
};
const bare = (node: Nodes) => {
  delete node.position;
};

describe("any document", () => {
  // A break on the first line, and a block that would count there, one line down.
  const lead = fc.constantFrom("\n", "Text.\n\n", "---\n\nA sentence.\n\n", "\n---\nk: v\n---\n\n");

  fcTest.prop([lead, doc], { numRuns: 500 })(
    "without front matter parses as before",
    (first, md) => {
      expect(parseMarkdown(first + md)).toEqual(asMarkdown(first + md));
    },
  );

  fcTest.prop([block, doc, option, fc.constantFrom("\n", "\n\n", "\r\n")], { numRuns: 500 })(
    "with front matter gives the slides its text gives alone",
    (front, md, opt, gap) => {
      const alone = sectionize(asMarkdown(md), opt);
      const plan = sectionize(parseMarkdown(front + gap + md), opt);
      const lines = (front + gap).split("\n").length - 1;
      expect(plan.sections.map((s) => shape(s, lines))).toEqual(
        alone.sections.map((s) => shape(s, 0)),
      );
      expect(plan.levels).toEqual(alone.levels);
      expect([...plan.headingIds.values()]).toEqual([...alone.headingIds.values()]);
      expect(plan.leadingComments.length).toBe(alone.leadingComments.length);
      expect(plan.frontMatter[0]).toEqual({ key: "k", value: "v" });
      expect(alone.frontMatter).toEqual([]);
    },
  );
});
