import { fc, test as fcTest } from "@fast-check/vitest";
import type { Nodes, Root, RootContent } from "mdast";
import { toString } from "mdast-util-to-string";
import { visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import { nodesToHtml } from "../render/toHtml";
import { joinFiles, type SourceFile } from "./joinFiles";
import { speakerNotes } from "./notes";
import { parseMarkdown, sectionize } from "./sectionize";

/**
 * A folder deck (decision 215) is one Markdown text, because the presenter
 * window, followers, exports and the share link all read text. The danger is
 * that Markdown has document-wide state (definitions, anchors, open fences),
 * so these tests hold the joined text to one rule: each file reads as it does
 * alone.
 */

const file = (name: string, text: string): SourceFile => ({ name, text });

function deck(...files: SourceFile[]) {
  const joined = joinFiles(files);
  const root = parseMarkdown(joined.markdown);
  return { ...joined, root, plan: sectionize(root, joined.levels) };
}

const titles = (d: ReturnType<typeof deck>) => d.plan.sections.map((s) => s.title);

/** Every link of the joined deck as its text and URL, reference links resolved. */
function links(root: Root): [string, string][] {
  const urls = new Map<string, string>();
  visit(root, "definition", (d) => {
    if (!urls.has(d.identifier)) urls.set(d.identifier, d.url);
  });
  const out: [string, string][] = [];
  visit(root, (n) => {
    if (n.type === "link") out.push([toString(n), n.url]);
    if (n.type === "linkReference") out.push([toString(n), urls.get(n.identifier) ?? "?"]);
  });
  return out;
}

const nygard = (n: number, title: string) =>
  file(
    `000${n}-x.md`,
    `# ${n}. ${title}\n\nDate: 2026-01-0${n}\n\n## Context\n\nWhy.\n\n## Decision\n\nWhat.\n`,
  );

describe("slides of a joined folder", () => {
  test("each file opens with its own title slide, then its sections, in the order given", () => {
    const d = deck(nygard(1, "Record decisions"), nygard(2, "Use Postgres"));
    expect(d.levels).toEqual([1, 2]);
    expect(titles(d)).toEqual([
      "1. Record decisions",
      "Context",
      "Decision",
      "2. Use Postgres",
      "Context",
      "Decision",
    ]);
    expect(d.plan.sections[4]!.breadcrumb).toEqual(["2. Use Postgres"]);
  });

  test("a title with nothing under it still opens the file, as the cover does in the file alone", () => {
    const madr = "# Use Markdown\n\n## Problem\n\np\n\n## Outcome\n\no\n";
    const d = deck(file("a.md", madr), file("b.md", madr.replace("Markdown", "Postgres")));
    expect(titles(d)).toEqual([
      "Use Markdown",
      "Problem",
      "Outcome",
      "Use Postgres",
      "Problem",
      "Outcome",
    ]);
  });

  test("the level most files use wins over one odd file, and a file with a title alone has no say", () => {
    const h2 = "# T\n\n## S\n\ntext\n";
    const odd = "# T\n\n## G\n\n### S\n\ntext\n";
    const note = "# T\n\njust text\n";
    expect(joinFiles([file("a", h2), file("b", odd), file("c", h2)]).levels).toEqual([1, 2]);
    expect(joinFiles([file("a", note), file("b", note), file("c", h2)]).levels).toEqual([1, 2]);
    // A tie takes the deeper level, which loses no file's slide starts.
    expect(joinFiles([file("a", odd), file("b", h2)]).levels).toEqual([1, 3]);
    expect(joinFiles([file("a", note), file("b", "no heading")]).levels).toEqual([1]);
  });

  test("a file that opens with no H1 gets its name, so its text never continues the file before it", () => {
    const d = deck(
      file("a.md", "# A\n\n## A one\n\na\n"),
      file("rollout-plan.md", "First, a pilot.\n\n## Pilot\n\np\n"),
    );
    expect(titles(d)).toEqual(["A", "A one", "rollout-plan", "Pilot"]);
    expect(d.plan.sections.at(-1)!.breadcrumb).toEqual(["rollout-plan"]);
  });

  test("a file name is shown as text, whatever Markdown or HTML it spells", () => {
    const name = "*x* [y](javascript:z) <img src=q> `c` $m$ # & &amp; \\ _.md";
    const d = deck(file("a.md", "# A\n"), file(name, "text"));
    expect(titles(d).at(-1)).toBe(name.slice(0, -3));
    const heading = d.plan.sections.at(-1)!.heading!;
    expect(heading.children.map((n) => n.type)).toEqual(["text"]);
  });

  test("a comment above a file's title is that file's note, not the one before it", () => {
    const d = deck(file("a.md", "# A\n\na\n"), file("b.md", "<!-- for b -->\n\n# B\n\nb\n"));
    expect([...speakerNotes(d.plan)]).toEqual([["b", ["for b"]]]);
  });

  test("the start line of each file is where its own text starts in the deck", () => {
    const files = [
      file("a.md", "# A\r\n\r\na"),
      file("b.md", "no title"),
      // An old Mac's line end, which the line end after it must not turn into two.
      file("c.md", "# C\r"),
      file("d.md", "# D\n"),
    ];
    const d = deck(...files);
    const lines = d.markdown.split(/\r\n|\r|\n/);
    expect(d.lines.map((l) => lines[l - 1])).toEqual(["# A", "# b", "# C", "# D"]);
  });
});

describe("what one file defines stays in it", () => {
  test("two files that use one link label each keep their own address", () => {
    const d = deck(
      file("a.md", "# A\n\n[docs] and [the docs][docs]\n\n[docs]: https://a.example/\n"),
      file("b.md", "# B\n\n[docs][] and ![pic][docs]\n\n[docs]: https://b.example/\n"),
    );
    expect(links(d.root)).toEqual([
      ["docs", "https://a.example/"],
      ["the docs", "https://a.example/"],
      ["docs", "https://b.example/"],
    ]);
  });

  test("a label one file defines does not turn another file's brackets into a link", () => {
    const d = deck(
      file("a.md", "# A\n\n[todo]\n\n[todo]: https://a.example/\n"),
      file("b.md", "# B\n\n[todo] stays text, and so does [^1].\n"),
      file("c.md", "# C\n\nNote.[^1]\n\n[^1]: c\n"),
    );
    expect(links(d.root)).toEqual([["todo", "https://a.example/"]]);
    expect(nodesToHtml(d.plan.sections[1]!.nodes, { definitions: d.plan.definitions })).toContain(
      "[todo] stays text, and so does [^1].",
    );
  });

  test("a text made to exhaust the labels breaks no other file's links, and stays small", () => {
    const d = deck(
      file("a.md", `doc${"x".repeat(5000)}1 doc1- doc2-7 doc${"9".repeat(5000)}-1`),
      file("b.md", `# B\n\n${"[b] ".repeat(200)}\n\n[b]: https://b.example/\n`),
    );
    expect(links(d.root)).toHaveLength(200);
    expect(d.markdown.length).toBeLessThan(20_000);
  });

  test("a file that opens with a lower heading gets its name too", () => {
    const d = deck(file("a.md", "## Context\n\nx\n"), file("b.md", "## Context\n\ny\n"));
    expect(titles(d)).toEqual(["a", "Context", "b", "Context"]);
  });

  test("two footnotes numbered 1 each show their own text", () => {
    const d = deck(
      file("a.md", "# A\n\nx[^1]\n\n[^1]: from a\n"),
      file("b.md", "# B\n\ny[^1]\n\n[^1]: from b\n"),
    );
    const html = d.plan.sections.map((s) =>
      nodesToHtml(s.nodes, { definitions: d.plan.definitions }),
    );
    expect(html[0]).toContain("from a");
    expect(html[0]).not.toContain("from b");
    expect(html[1]).toContain("from b");
  });
});

describe("links inside the deck", () => {
  const first = file("0001-a.md", "# One\n\n## Why\n\n[up](#one) [here](#why)\n");
  const second = file("0002 b.md", '# Two\n\n## Why\n\n[here](#why "t") [nowhere](#gone)\n');

  test("a link to a file of the deck opens it there, at the heading it names", () => {
    const d = deck(
      file(
        "README.md",
        [
          "# Index",
          "",
          "[a](0001-a.md) [b](./0002%20b.md#why) [c](<../adr/0002 b.md>) [d](0001-a.md#gone)",
          "[e][e] [f](0003.md) [g](https://x.example/0001-a.md) [h](0001-a.md?raw=1) [i](sub/0001-a.md)",
          "",
          "[e]: 0001-a.md#why 'title'",
        ].join("\n"),
      ),
      first,
      second,
    );
    expect(links(d.root).slice(0, 9)).toEqual([
      ["a", "#one"],
      ["b", "#why-1"],
      // Another folder's file: docwalk cannot know that `adr` is this folder.
      ["c", "../adr/0002 b.md"],
      // As on GitHub, a missing anchor opens the file at its top.
      ["d", "#one"],
      ["e", "#why"],
      ["f", "0003.md"],
      ["g", "https://x.example/0001-a.md"],
      ["h", "0001-a.md?raw=1"],
      ["i", "sub/0001-a.md"],
    ]);
  });

  test("a file's link to its own heading stays in the file when headings repeat", () => {
    const d = deck(first, second);
    expect(links(d.root)).toEqual([
      ["up", "#one"],
      ["here", "#why"],
      ["here", "#why-1"],
      ["nowhere", "#gone"],
    ]);
    // Every target is a slide.
    const ids = d.plan.sections.map((s) => s.id);
    expect(ids).toEqual(["one", "why", "two", "why-1"]);
    const titled: (string | null | undefined)[] = [];
    visit(d.root, "link", (n) => void titled.push(n.title));
    expect(titled).toContain("t");
  });

  test("a repeated heading keeps the number its own file's links use", () => {
    const text = "# T\n\n## A\n\nx\n\n## A\n\n[second](#a-1)\n";
    const d = deck(file("1.md", text), file("2.md", text));
    expect(links(d.root)).toEqual([
      ["second", "#a-1"],
      ["second", "#a-3"],
    ]);
  });
});

describe("an unfinished file ends where it ends", () => {
  const endings: Record<string, string> = {
    "a fence": "```js\nconst a = 1;",
    "a fence that holds a shorter one": "`````md\n```\n---\n",
    "a tilde fence": "~~~~\ntext\n",
    "a fence with nothing in it": "```",
    "an indented fence": "   ```\n   x",
    "a fence in a list": "- item\n\n  ```\n  code",
    "a fence in a quote": "> ```\n> code",
    "a formula block": "$$\na + b",
    "a comment": "<!-- never closed\n\nmore",
    "an indented comment": "  <!-- todo",
    "an indented script": "   <script>\nlet a;",
    "an indented declaration": " <!X",
    "a comment closed like one, badly": "<!-- a -- > b",
    "a script": "<script>\nlet a;\n\nlet b;",
    "a preformatted block": "<pre>\n\nx",
    "a style after text on its line": "<style>a{}",
    "a processing instruction": "<?php\n\necho",
    "a declaration": "<!DOCTYPE html\n\nx",
    "character data": "<![CDATA[\n\nx",
    "an open details": "<details>\n<summary>More</summary>\n\nhidden",
    "a comment inside a block": "<div><!-- x\n\ntext",
    "a list": "- a\n- b",
    "a paragraph": "text",
    "a footnote": "x[^1]\n\n[^1]: note\n    more",
    "an open link": "[a](b",
    "a backslash": "text\\",
    "a table": "| a |\n| - |\n| b |",
  };

  test.each(Object.entries(endings))("%s", (_, ending) => {
    const d = deck(file("a.md", `# A\n\n${ending}`), file("b.md", "# B\n\nafter\n"));
    const last = d.plan.sections.at(-1)!;
    expect([last.title, toString({ type: "root", children: last.nodes })]).toEqual(["B", "after"]);
    // The document view renders the whole deck at once: the next file must be in plain sight.
    const html = nodesToHtml(d.root.children);
    const at = html.indexOf(">B</h1>");
    expect(at).toBeGreaterThan(-1);
    const before = html.slice(0, at);
    const count = (tag: string) => before.split(tag).length - 1;
    expect(count("<details")).toBe(count("</details>"));
  });
});

test("closing an open fence adds no blank line to the code", () => {
  const code = (text: string) => {
    const { root } = deck(file("a.md", text), file("b.md", "# B\n"));
    const nodes: string[] = [];
    visit(root, "code", (n) => void nodes.push(n.value));
    return nodes;
  };
  expect(code("# A\n\n```sql\nselect 1;\n")).toEqual(["select 1;"]);
  expect(code("# A\n\n```sql\nselect 1;")).toEqual(["select 1;"]);
});

/** A node without what the join may change: where it stands, its label, and a link's target. */
function shape(node: Nodes | RootContent, urls: ReadonlyMap<string, string>): unknown {
  const { position: _, data: __, ...rest } = node as Nodes & Record<string, unknown>;
  const out: Record<string, unknown> = { ...rest };
  if ("identifier" in out) {
    if (node.type === "linkReference" || node.type === "imageReference") {
      out["url"] = urls.get(String(out["identifier"]));
    }
    for (const key of ["identifier", "label", "referenceType"]) delete out[key];
  }
  if ("children" in node) out["children"] = node.children.map((c) => shape(c, urls));
  return out;
}

const definedUrls = (root: Root) => {
  const urls = new Map<string, string>();
  visit(root, "definition", (d) => {
    if (!urls.has(d.identifier)) urls.set(d.identifier, d.url);
  });
  return urls;
};

const piece = fc.constantFrom(
  "# Title",
  "## Section",
  "### Deep",
  "Setext\n===",
  "text",
  "[a] [b][a] [a][] ![i][a] [A]",
  "[a]: https://a.example/ 'one'",
  "[A b]: <https://b.example/>",
  "[a\\]b]: https://c.example/",
  "[x][a\\]b] [a  B]",
  "> [q]: https://q.example/\n>\n> [q] [![i][q]][a]",
  "n[^1] m[^two words] [^two]",
  "[^1]: one [a]",
  "[^two]: two\n\n    more [q]",
  "| [a] | `[a]` \\| [b][a] |\n| - | - |\n| [^1] | x |",
  "---",
  "- item [a]\n  - [ ] sub [^1]",
  "```\n[a]: no\n```",
  "$a [a] b$ and $5 [a] and $10",
  "$$\n[a]\n$$",
  "<!-- note [a] -->",
  "<details>\n\n[a]\n\n</details>",
  "\ttab [a]",
  "**[a]** *[b][a]*[a](x) [a]: [a]\\[a]",
  "[doc1-1] [doc2-1]: x",
  "---\ntitle: front\nmatter: [a]\n---",
  "&#91;a] \u{1F680}[a]\u{1F680}[^1]",
);
const text = fc
  .array(piece, { maxLength: 7 })
  .chain((parts) => fc.constantFrom("\n\n", "\r\n\r\n", "\n").map((gap) => parts.join(gap)));

describe("any files", () => {
  fcTest.prop([fc.array(text, { minLength: 1, maxLength: 4 })], { numRuns: 300 })(
    "the joined text parses to the files' own trees, one after another",
    (texts) => {
      const files = texts.map((t, i) => file(`f${i}.md`, t));
      const { markdown, lines } = joinFiles(files);
      const joined = parseMarkdown(markdown);
      const urls = definedUrls(joined);
      for (const [i, { text: own }] of files.entries()) {
        const alone = parseMarkdown(own);
        const ownUrls = definedUrls(alone);
        const expected = alone.children.map((c) => shape(c, ownUrls));
        const part = joined.children.filter(({ position }) => {
          const line = position!.start.line;
          return line >= lines[i]! && line < (lines[i + 1] ?? Infinity);
        });
        // The join's own nodes: a title from the file's name before it, a break after it.
        if (i + 1 < files.length) expect(part.pop()?.type).toBe("thematicBreak");
        if (part.length > expected.length) {
          const added = part.shift()!;
          expect([added.type, toString(added)]).toEqual(["heading", `f${i}`]);
        }
        expect(part.map((c) => shape(c, urls))).toEqual(expected);
      }
    },
  );
});
