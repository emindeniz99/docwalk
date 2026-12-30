import { fc } from "@fast-check/vitest";
import type { Nodes, Root, RootContent } from "mdast";
import { toString } from "mdast-util-to-string";
import { visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import { documentHtml, nodesToHtml } from "../render/toHtml";
import { documentTitle } from "../shell/documentTitle";
import { MAX_SECTION_ID, SECTION_ID } from "../url/sectionId";
import { formatViewerUrl, parseViewerUrl } from "../url/state";
import { fileAnchor, markedFile } from "./fileAnchors";
import { joinFiles, type SourceFile } from "./joinFiles";
import { speakerNotes } from "./notes";
import { anchoredHeadings, headingIds, parseMarkdown, sectionize } from "./sectionize";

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
    // Whichever comes first.
    expect(joinFiles([file("a", odd), file("b", h2), file("c", h2)]).levels).toEqual([1, 2]);
    expect(joinFiles([file("a", h2), file("b", odd)]).levels).toEqual([1, 3]);
    // Two H1s: neither is the title, so both start slides, and H1 stands in the list once.
    const parts = "# One\n\ntext\n\n# Two\n\n## S\n\ntext\n";
    expect(joinFiles([file("a", parts), file("b", note)]).levels).toEqual([1]);
  });

  test("a file that opens with no H1 gets its name, so its text never continues the file before it", () => {
    const d = deck(
      file("a.md", "# A\n\n## A one\n\na\n"),
      file("rollout-plan.md", "First, a pilot.\n\n## Pilot\n\np\n"),
    );
    expect(titles(d)).toEqual(["A", "A one", "rollout-plan", "Pilot"]);
    expect(titles(deck(file("v1.2.md", "x"), file(".md", "x")))).toEqual(["v1.2", ".md"]);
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
    expect([...speakerNotes(d.plan)]).toEqual([["b~b", ["for b"]]]);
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

describe("front matter (decision 217)", () => {
  const madr = (title: string) =>
    `---\nstatus: accepted\ndate: 2026-01-02\n---\n\n# ${title}\n\n## Context\n\nc\n`;

  test("no file's block turns into slides, and each file opens on its own title", () => {
    const d = deck(file("1.md", madr("One")), file("2.md", madr("Two")));
    expect(titles(d)).toEqual(["One", "Context", "Two", "Context"]);
    expect(d.levels).toEqual([1, 2]);
    expect(d.plan.sections.map((s) => s.id)).toEqual(["1~one", "1~context", "2~two", "2~context"]);
    expect(d.markdown).not.toContain("accepted");
    expect(d.plan.frontMatter).toEqual([]);
  });

  test("the start line of each file still marks its slides, though its block is gone", () => {
    const d = deck(file("1.md", madr("One")), file("2.md", madr("Two")), file("3.md", "# Three\n"));
    const at = (line: number) => d.lines.findLastIndex((start) => start <= line);
    expect(d.plan.sections.map((s) => at(s.line))).toEqual([0, 0, 1, 1, 2]);
  });

  test("the block's title opens a file that has no H1 at its top, and only such a file", () => {
    const front = (title: string, text: string) => `---\ntitle: ${title}\n---\n${text}`;
    const d = deck(
      file("1.md", front('"A *plan*: #1"', "## Context\n\nc\n")),
      file("2.md", front("Not this", "# The heading\n")),
      file("3.md", front('""', "text\n")),
      file("4.md", front("|\n  Two\n  lines", "text\n")),
      file("5.md", "---\nstatus: draft\n---\ntext\n"),
    );
    expect(titles(d)).toEqual(["A *plan*: #1", "Context", "The heading", "3", "Two lines", "5"]);
    // A link to the file goes to that title.
    const linked = deck(file("a.md", "# A\n\n[b](b.md)\n"), file("b.md", front("My title", "x")));
    expect(links(linked.root)).toEqual([["b", "#b~my-title"]]);
  });

  test("only the first block is metadata: a second one is text, as in the file alone", () => {
    const text = "---\na: 1\n---\n---\nb: 2\n---\n\n[x][x]\n\n[x]: /x\n";
    const d = deck(file("1.md", text));
    const alone = parseMarkdown(text).children.map((n) => n.type);
    expect(d.root.children.map((n) => n.type)).toEqual(["html", "heading", ...alone]);
    expect(links(d.root)).toEqual([["x", "/x"]]);
  });

  test("a block an unfinished file never closes stays text", () => {
    const d = deck(file("1.md", "---\na: 1\n\n# One\n"), file("2.md", "# Two\n"));
    expect(titles(d).at(-1)).toBe("Two");
    expect(d.markdown).toContain("a: 1");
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

  test("a text that holds labels like the deck's keeps them as text", () => {
    const taken = Array.from({ length: 10 }, (_, i) => `[doc${i + 1}-2-1]`).join(" ");
    const d = deck(file("a.md", `# A\n\n${taken}\n`), file("b.md", "# B\n\n[x]\n\n[x]: /x\n"));
    expect(links(d.root)).toEqual([["x", "/x"]]);
  });

  test("a link and a footnote may share a label", () => {
    const d = deck(file("a.md", "# A\n\n[1] and[^1]\n\n[1]: /one\n[^1]: note\n"));
    expect(links(d.root)).toEqual([["1", "/one"]]);
    expect(documentHtml(d.root)).toContain("note");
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
  const b = fileAnchor(second.name);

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
      ["a", "#0001-a~one"],
      ["b", `#${b}~why`],
      // Another folder's file: docwalk cannot know that `adr` is this folder.
      ["c", "../adr/0002 b.md"],
      // As on GitHub, a missing anchor opens the file at its top.
      ["d", "#0001-a~one"],
      ["e", "#0001-a~why"],
      ["f", "0003.md"],
      ["g", "https://x.example/0001-a.md"],
      ["h", "0001-a.md?raw=1"],
      ["i", "sub/0001-a.md"],
    ]);
  });

  test("a file's link to its own heading stays in the file when headings repeat", () => {
    const d = deck(first, second);
    expect(links(d.root)).toEqual([
      ["up", "#0001-a~one"],
      ["here", "#0001-a~why"],
      ["here", `#${b}~why`],
      ["nowhere", "#gone"],
    ]);
    // Every target is a slide.
    const ids = d.plan.sections.map((s) => s.id);
    expect(ids).toEqual(["0001-a~one", "0001-a~why", `${b}~two`, `${b}~why`]);
    const titled: (string | null | undefined)[] = [];
    visit(d.root, "link", (n) => void titled.push(n.title));
    expect(titled).toContain("t");
  });

  test("a repeated heading keeps the number its own file's links use", () => {
    const text = "# T\n\n## A\n\nx\n\n## A\n\n[second](#a-1)\n";
    const d = deck(file("1.md", text), file("2.md", text));
    expect(links(d.root)).toEqual([
      ["second", "#1~a-1"],
      ["second", "#2~a-1"],
    ]);
  });
});

describe("links the deck must follow or leave alone", () => {
  const target = file("why.md", "# Why\n\n## Context\n\nx\n\n## 🚀\n\ny\n");

  test("a dead anchor stays dead: it reaches no heading of another file", () => {
    const d = deck(file("a.md", "# A\n\n[1](#context) [2](#why) [3](#context/2)\n"), target);
    const ids = new Set(headingIds(d.root).values());
    expect(links(d.root).map(([, url]) => url)).toEqual(["#context", "#why", "#context/2"]);
    for (const [, url] of links(d.root)) expect(ids).not.toContain(url.slice(1).split("/")[0]);
  });

  test("a slide address goes to the same page of the same section", () => {
    const d = deck(
      file("a.md", "# A\n\n[own](#a/2) [other](why.md#context/13) [odd](why.md#context/x)\n"),
      target,
    );
    expect(links(d.root)).toEqual([
      ["own", "#a~a/2"],
      ["other", "#why~context/13"],
      // No page of that name: the file at its top, as for any anchor it lacks.
      ["odd", "#why~why"],
    ]);
  });

  test("a link without text, and a title on two lines, keep their form", () => {
    const d = deck(file("a.md", "# A\n\n[](why.md) [t](why.md 'one\n  two')\n"), target);
    expect(links(d.root)).toEqual([
      ["", "#why~why"],
      ["t", "#why~why"],
    ]);
    const given: (string | null | undefined)[] = [];
    visit(d.root, "link", (n) => void given.push(n.title));
    expect(given).toEqual([null, "one two"]);
  });

  test("an image with a short label keeps its place as the text of a link", () => {
    // Both edits stand where the image ends, and the wrong order wrote the end of the link twice.
    const d = deck(file("a.md", "# A\n\n[![i]](b.md)\n\n[i]: i.png\n"), file("b.md", "# B\n"));
    expect(d.markdown).toContain("[![i][doc1-1-1]](#b~b)\n");
  });

  test("a percent-encoded anchor finds its heading", () => {
    const d = deck(
      file("a.md", "# Größe\n\n[1](#gr%C3%B6%C3%9Fe) [2](#größe) [3](#%) [4](%.md)\n"),
    );
    expect(links(d.root).map(([, url]) => url)).toEqual(["#a~größe", "#a~größe", "#%", "%.md"]);
  });

  test("a link between two dollar signs is a link here as in the file", () => {
    const d = deck(
      file(
        "a.md",
        "# A\n\n- from $5 [why](why.md#context) and\n  [up](#a 'x') to $10\n\n[in $5 *and* $6 all](why.md) [$5 or $6](why.md)\n",
      ),
      target,
    );
    expect(links(d.root)).toEqual([
      ["why", "#why~context"],
      ["up", "#a~a"],
      ["in $5 and $6 all", "#why~why"],
      ["$5 or $6", "#why~why"],
    ]);
  });

  test("a file name macOS keeps decomposed is the one a link writes composed, and the other way", () => {
    const [composed, decomposed] = ["caf\u00e9.md", "cafe\u0301.md"];
    const link = (name: string) =>
      file("a.md", `# A\n\n[c](${encodeURIComponent(name)}) [d](${name})\n`);
    for (const [name, written] of [
      [decomposed, composed],
      [composed, decomposed],
    ] as const) {
      const d = deck(link(written), file(name, "# C\n"));
      expect(links(d.root).map(([, url]) => url)).toEqual(["#caf\u00e9~c", "#caf\u00e9~c"]);
    }
  });

  test("a link to a file without an H1 goes to the title made from its name", () => {
    const d = deck(
      file("a.md", "# A\n\n[b](b.md) [c](b.md#gone)\n"),
      file("b.md", "## Part\n\nx\n"),
    );
    expect(links(d.root).map(([, url]) => url)).toEqual(["#b~b", "#b~b"]);
  });

  test("definitions and comments before the H1 leave it the title, and links to the file find it", () => {
    const d = deck(
      file("a.md", "# A\n\n[b](b.md)\n"),
      file(
        "b.md",
        "[x]: https://x.example/\n[^n]: note\n\n<!-- c -->\n\n# The title\n\n## S\n\n[x]\n",
      ),
    );
    expect(titles(d)).toEqual(["A", "The title", "S"]);
    expect(links(d.root)[0]).toEqual(["b", "#b~the-title"]);
  });
});

describe("the deck's name (decision 265)", () => {
  // A follower and a share link have the text alone, so the folder's name travels in it.
  const files = [nygard(1, "Record decisions"), nygard(2, "Use Postgres")];
  const titled = (markdown: string) => {
    const root = parseMarkdown(markdown);
    return documentTitle(root, sectionize(root, joinFiles(files).levels));
  };
  const shown = (name: string) => [...name].slice(0, 100).join("").trim();

  test("titles the deck wherever the text goes, and without one the first file does", () => {
    expect(titled(joinFiles(files, "adr").markdown)).toBe("adr");
    expect(titled(joinFiles(files).markdown)).toBe("1. Record decisions");
    expect(titled(joinFiles(files, "  ").markdown)).toBe("1. Record decisions");
  });

  test("changes no slide, address, note, file start or rendered word", () => {
    const [plain, named] = [joinFiles(files), joinFiles(files, "adr")];
    expect(named.markdown.replace(/^<!-- docwalk:deck adr -->\r?\n\r?\n/, "")).toBe(plain.markdown);
    expect(named.lines).toEqual(plain.lines.map((line) => line + 2));
    const slides = (markdown: string) => {
      const root = parseMarkdown(markdown);
      const plan = sectionize(root, plain.levels);
      return [
        plan.sections.map((s) => [s.id, s.title]),
        [...speakerNotes(plan)],
        documentHtml(root),
      ];
    };
    expect(slides(named.markdown)).toEqual(slides(plain.markdown));
  });

  test("any name arrives as it is, however long, and stays a comment", () => {
    const names = fc.string({ unit: "grapheme", minLength: 1, maxLength: 150 });
    const hostile = [
      "a --> b",
      "x--!>y",
      "100% sure",
      "%3E",
      "<!-- c -->",
      "two\r\nlines",
      "Tasarım",
    ];
    fc.assert(
      fc.property(fc.oneof(names, fc.constantFrom(...hostile)), (name) => {
        fc.pre(shown(name) !== "");
        const { markdown } = joinFiles(files, name);
        expect(titled(markdown)).toBe(shown(name));
        const [mark, next] = parseMarkdown(markdown).children;
        expect([mark!.type, next!.type]).toEqual(["html", "html"]);
      }),
    );
  });
});

const adr = (name: string) => file(name, `# T\n\n## Context\n\n${name}\n\n## 🚀\n\n---\n\npart\n`);
/** Each address of the deck and the text it shows. */
const addresses = (...files: SourceFile[]) =>
  new Map(
    deck(...files).plan.sections.map((s) => [
      s.id,
      toString({ ...s, type: "root", children: s.nodes }),
    ]),
  );

describe("addresses while the folder changes", () => {
  const names = [
    "README.md",
    "a-b.md",
    "a.md",
    "B.md",
    "b.md",
    "x.markdown",
    "x.md",
    "My plan.md",
    "my-plan.md",
    "é.md",
    `${"long-".repeat(40)}1.md`,
    `${"long-".repeat(40)}2.md`,
  ];

  test("a file that comes or goes moves no other file's address", () => {
    // The presenter, a follower, a link, a mark and a map place all hold an address. With anchors
    // counted over the whole deck, `context-1` became another file's slide when one was added.
    const all = addresses(...names.map(adr));
    expect(all.size).toBe(names.length * 4);
    for (const name of names) {
      const alone = addresses(adr(name));
      expect(alone.size).toBe(4);
      for (const [id, shown] of alone) expect([id, all.get(id)]).toEqual([id, shown]);
    }
  });

  test("a link can carry every one of them", () => {
    for (const id of addresses(...names.map(adr)).keys()) {
      const url = formatViewerUrl(new URL("https://docwalk.example/"), {
        address: `${id}/2`,
        sections: [id],
      });
      const back = parseViewerUrl(new URL(url.href));
      expect([back.address, back.sections]).toEqual([`${id}/2`, [id]]);
    }
  });

  test("a file name stands in an address whole when it can, else cut and with a hash", () => {
    expect(fileAnchor("0003-Read_replica.md")).toBe("0003-Read_replica");
    expect(fileAnchor("My  plan (v1.2).md")).toMatch(/^My-plan-v1-2-~[0-9a-z]+$/);
    expect(fileAnchor("x.markdown")).toMatch(/^x-markdown~[0-9a-z]+$/);
    expect(fileAnchor("x.md.md")).toMatch(/^x-md~[0-9a-z]+$/);
    expect(fileAnchor(`${"a".repeat(60)}.md`)).toBe("a".repeat(60));
    expect(fileAnchor(`${"a".repeat(61)}.md`)).toMatch(/^a{60}~[0-9a-z]+$/);
  });

  // Linux and Git keep a name's bytes, so one folder can hold both spellings of an accent.
  const spellings = ["caf\u00e9.md", "cafe\u0301.md"] as const;
  const [composed, decomposed] = spellings;

  test("two names that differ only in how Unicode writes an accent have different addresses", () => {
    const own = (name: string) => file(name, `# T\n\n## Context\n\n${name}\n\n[up](#context)\n`);
    // In either order, the composed name keeps the address it had alone.
    for (const files of [spellings, spellings.toReversed()]) {
      const d = deck(...files.map(own));
      const ids = d.plan.sections.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.filter((id) => id.startsWith("caf\u00e9~") && !/~.*~/.test(id))).toHaveLength(2);
      expect(ids).toContain("caf\u00e9~context");
      // Each file's links stay in the file.
      const targets = links(d.root).map(([, url]) => url);
      expect(new Set(targets).size).toBe(2);
      for (const [i, target] of targets.entries()) {
        const slide = d.plan.sections.find((s) => `#${s.id}` === target)!;
        expect(toString({ type: "root", children: slide.nodes })).toContain(files[i]!);
      }
    }
  });

  test("the address of the second spelling depends on the two names alone", () => {
    const ids = (...names: string[]) => deck(...names.map(adr)).plan.sections.map((s) => s.id);
    const pair = ids(composed, decomposed);
    expect(ids(composed, decomposed, "other.md").slice(0, pair.length)).toEqual(pair);
    // Alone, either spelling has the address a link writes, as before.
    expect(ids(decomposed)).toEqual(ids(composed));
    expect(pair.slice(0, 4)).toEqual(ids(composed));
    // With other characters than an anchor may have, both had a hash already, of one string.
    const spaced = spellings.map((name) => `my ${name}`);
    expect(new Set(ids(...spaced)).size).toBe(8);
  });

  test("a link names the file it spells, and the composed one when it spells neither", () => {
    const names = ["a\u0302\u0323.md", "a\u0323\u0302.md", "\u1ead.md"];
    const written = names.map((name) => `[x](${encodeURIComponent(name)})`);
    const d = deck(
      file("index.md", `# I\n\n${written.join(" ")} [y](\u00e2\u0323.md)\n`),
      ...names.map((name) => file(name, "# T\n")),
    );
    const ids = d.plan.sections.slice(1).map((s) => `#${s.id}`);
    expect(new Set(ids).size).toBe(3);
    expect(links(d.root).map(([, url]) => url)).toEqual([...ids, ids[2]]);
  });

  test("a file saved from a deck's text keeps to its own place in the next deck", () => {
    // Its comments name the files it was joined from, `b` among them.
    const saved = joinFiles([file("b.md", "# Old\n\n## Context\n\n[up](#old)\n")]).markdown;
    const b = file("b.md", "# New\n\n## Context\n\nx\n");
    const d = deck(file("a.md", saved), b);
    expect(d.plan.sections.map((s) => s.id)).toEqual(["a~old", "a~context", "b~new", "b~context"]);
    expect(links(d.root)).toEqual([["up", "#a~old"]]);
    // A mark still parts the two lists it stood between.
    const lists = deck(file("a.md", "# A\n\n- a\n<!-- docwalk:file b -->\n- b\n")).root.children;
    expect(lists.map((n) => n.type)).toEqual(["html", "heading", "list", "html", "list"]);
  });
});

describe("addresses within the 200 code points a link may carry (decision 265)", () => {
  // Past the limit a link opened the first slide: the file's part gives way, never the heading's.
  const length = (id: string) => [...id].length;
  /** A heading whose anchor is `chars` code points. */
  const heading = (chars: number, letter = "h") => letter.repeat(chars);
  const long = (tail: string) => `${"a-very-long-file-name-".repeat(4)}${tail}.md`;
  const doc = (...chars: number[]) =>
    `# T\n\n${chars.map((n) => `## ${heading(n)}\n\ntext\n\n---\n\nmore\n`).join("\n")}`;
  const ids = (...files: SourceFile[]) => deck(...files).plan.sections.map((s) => s.id);

  function carried(all: readonly string[]) {
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) {
      expect(length(id)).toBeLessThanOrEqual(MAX_SECTION_ID);
      expect(id).toMatch(SECTION_ID);
      const url = formatViewerUrl(new URL("https://docwalk.example/"), { address: `${id}/2` });
      expect(parseViewerUrl(new URL(url.href)).address).toBe(`${id}/2`);
    }
  }

  test("an address within the limit is as it was, to the last code point", () => {
    const name = long("one");
    const file_ = fileAnchor(name);
    // Exactly 200 with the file's part and `~`.
    const room = MAX_SECTION_ID - length(file_) - 1;
    const all = ids(file(name, `# T\n\n## ${heading(room)}\n\ntext\n`));
    expect(all).toEqual([`${file_}~t`, `${file_}~${heading(room)}`]);
  });

  test("past it, the file's part is cut and keeps its hash, and the heading stays whole", () => {
    const name = long("one");
    // 131 code points and the file's 68 and the `~` make 200.
    const all = ids(file(name, doc(150, 131)));
    carried(all);
    // The heading is still the end of its address, its part after the break included.
    expect(all[1]!.endsWith(`~${heading(150)}`)).toBe(true);
    expect(all[2]!.endsWith(`~${heading(150)}-part-2`)).toBe(true);
    expect(all[1]!.startsWith("a-very-long")).toBe(true);
    // A part that fits beside its heading is left alone.
    expect(all[3]).toBe(`${fileAnchor(name)}~${heading(131)}`);
  });

  test("two long names that are cut to one still have two addresses, whatever else is there", () => {
    const [one, two] = [file(long("one"), doc(180)), file(long("two"), doc(180))];
    const all = ids(one, two);
    carried(all);
    expect(ids(one)).toEqual(all.slice(0, ids(one).length));
    expect(ids(file("0.md", doc(3)), one, two).slice(-all.length)).toEqual(all);
  });

  test("a link inside the deck reaches the cut address", () => {
    const name = long("one");
    const d = deck(
      file("a.md", `# A\n\n[there](${name}#${heading(170)})\n`),
      file(name, `${doc(170)}\n[here](#${heading(170)})\n`),
    );
    const target = d.plan.sections.find((s) => s.title === heading(170))!;
    expect(links(d.root).map(([, url]) => url)).toEqual([`#${target.id}`, `#${target.id}`]);
  });

  test("whatever the names and headings, every address fits and no two are one", () => {
    const name = fc
      .tuple(fc.constantFrom("a", "é ", "\u{1D49C}", "plan-"), fc.integer({ min: 1, max: 90 }))
      .map(([unit, times]) => `${unit.repeat(times)}.md`);
    const files = fc.uniqueArray(
      fc.tuple(name, fc.array(fc.integer({ min: 1, max: 260 }), { maxLength: 3 })),
      { minLength: 1, maxLength: 3, selector: ([n]) => n.normalize("NFC") },
    );
    fc.assert(
      fc.property(files, (list) => {
        const all = ids(...list.map(([n, chars]) => file(n, doc(...chars, ...chars.slice(0, 1)))));
        expect(all.length).toBeGreaterThanOrEqual(list.length);
        carried(all);
      }),
    );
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
    "an open template": "<template>\n\nhidden",
    "an open select": "<select>\n\nx",
    "plain text to the end of the page": "<plaintext>\n\nx",
    "a text area the parser takes for a block": "<div>\n<textarea>\nx\n\ny",
    "an open table cell": "<table><tr><td>\n\nx",
    "a list": "- a\n- b",
    "an address the parser gives no place": "[www.b.example",
    "a paragraph": "text",
    "a footnote": "x[^1]\n\n[^1]: note\n    more",
    "an open link": "[a](b",
    "a backslash": "text\\",
    "a fence after more text": "x\n\ny\n\n```js\nz",
    "a script that holds a fence": "<script>\n```\nx",
    "a preformatted block that holds a comment": "<pre>\n<!-- x",
    "a preformatted block that holds an instruction": "<pre>\n<?x",
    "a preformatted block that holds character data": "<pre>\n<![CDATA[x",
    "a preformatted block that holds a declaration": "<pre>\n<!X",
    "a table": "| a |\n| - |\n| b |",
  };

  test.each(Object.entries(endings))("%s", (_, ending) => {
    const d = deck(file("a.md", `# A\n\n${ending}`), file("b.md", "# B\n\nafter\n"));
    const last = d.plan.sections.at(-1)!;
    expect([last.title, toString({ type: "root", children: last.nodes })]).toEqual(["B", "after"]);
    // The document view shows every file of the deck, one below the other.
    const alone = documentHtml(parseMarkdown(joinFiles([file("b.md", "# B\n\nafter\n")]).markdown));
    const html = documentHtml(d.root);
    expect(html.slice(html.indexOf('<h1 id="user-content-b~b"'))).toBe(alone);
  });
});

test("the footnotes of two files have headings of their own in the document view", () => {
  const d = deck(
    file("a.md", "# A\n\nx[^1]\n\n[^1]: a\n"),
    file("b.md", "# B\n\nx[^1]\n\n[^1]: b\n"),
  );
  const ids = [...documentHtml(d.root).matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  expect(new Set(ids).size).toBe(ids.length);
});

test("only a comment that stands alone names a file", () => {
  const root = parseMarkdown("<div><!-- docwalk:file b -->\n\n# A\n");
  expect([...headingIds(root).values()]).toEqual(["a"]);
  const spaced = parseMarkdown("<b></b><!-- docwalk:file b -->\n\n# A\n");
  expect([...headingIds(spaced).values()]).toEqual(["a"]);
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
  // A plain name, without the seed `fcTest` puts in it: Stryker finds a test by its name. 300
  // folders take 2 s, and longer than the 5 s limit beside other suites.
  test(
    "the joined text parses to the files' own trees, one after another",
    { timeout: 30_000 },
    () => {
      const folders = fc.array(text, { minLength: 1, maxLength: 4 });
      fc.assert(fc.property(folders, readsAsAlone), { numRuns: 300 });
    },
  );
});

function readsAsAlone(texts: string[]) {
  const files = texts.map((t, i) => file(`f${i}.md`, t));
  const { markdown, lines } = joinFiles(files);
  const joined = parseMarkdown(markdown);
  const ids = headingIds(joined);
  const urls = definedUrls(joined);
  for (const [i, { text: own }] of files.entries()) {
    const alone = parseMarkdown(own);
    const ownUrls = definedUrls(alone);
    const expected = alone.children.map((c) => shape(c, ownUrls));
    const part = joined.children.filter((node) => {
      const line = node.position!.start.line;
      return line >= lines[i]! && line < (lines[i + 1] ?? Infinity) && markedFile(node) === null;
    });
    // The join's own nodes: a title from the file's name before it, a break after it.
    const last = i + 1 === files.length ? [] : ["thematicBreak"];
    // The title is the front matter's, which the join cuts off, or the file's name.
    const title = alone.data?.frontMatter?.find(({ key }) => key === "title")?.value ?? `f${i}`;
    const added = part.length - last.length > expected.length ? [["heading", title]] : [];
    const kept = part.slice(added.length, part.length - last.length);
    expect(part.slice(kept.length + added.length).map((n) => n.type)).toEqual(last);
    expect(part.slice(0, added.length).map((n) => [n.type, toString(n)])).toEqual(added);
    expect(kept.map((c) => shape(c, urls))).toEqual(expected);
    // No piece has the title a file's name gives, so each heading keeps its own anchor.
    const headings = anchoredHeadings({ type: "root", children: kept });
    expect(headings.map((n) => ids.get(n))).toEqual(
      [...headingIds(alone).values()].map((id) => `f${i}~${id}`),
    );
  }
}
