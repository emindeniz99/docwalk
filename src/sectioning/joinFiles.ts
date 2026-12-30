import type { Definition, FootnoteDefinition, Heading, Root, RootContent } from "mdast";
import { visit } from "unist-util-visit";
import { deckMark, fileAnchors, fileMark, markedFile } from "./fileAnchors";
import { frontMatter } from "./frontMatter";
import { onlyComments } from "./notes";
import {
  autoSlideLevel,
  headingIds,
  headingText,
  parseMarkdown,
  type HeadingDepth,
} from "./sectionize";

/**
 * The files of one folder as one Markdown text (decision 215). The deck, the
 * presenter window, followers, exports and the share link all read a text, so
 * a joined text serves them without a new format.
 *
 * Markdown has state that covers a whole document, so files set end to end
 * would change each other: a definition reaches every reference, anchors are
 * numbered over all headings, and an open fence or comment runs to the end.
 * Each file is therefore parsed alone, and every edit below is made at an
 * offset the tree gives (rule 2). The result parses to the files' own trees,
 * one after another, each after a comment that names its file for the anchors
 * (`fileAnchors.ts`).
 */

export interface SourceFile {
  /** The file's name in its folder, with the extension. */
  name: string;
  text: string;
}

export interface JoinedFiles {
  markdown: string;
  /** The 1-based line of `markdown` where each file starts, in the order of the files. */
  lines: number[];
  /** The slide levels: H1, which opens every file, and the level most files use. */
  levels: HeadingDepth[];
}

/** One replacement in a file's text; `start` equals `end` for an insertion. */
interface Edit {
  start: number;
  end: number;
  text: string;
}

interface Part {
  file: SourceFile;
  root: Root;
  /** Where the file's Markdown starts: after its front matter, which no other place in a text can hold (217). */
  from: number;
  /** A title from the front matter or the file's name, for a file that does not open with an H1. */
  title: Heading | null;
  /** The heading a link to the file goes to. */
  top: Heading;
}

const SEPARATOR = "\n\n---\n\n";

/** `name` is the folder's, the deck's title wherever its text goes (decision 265). */
export function joinFiles(files: readonly SourceFile[], name = ""): JoinedFiles {
  const parts = files.map(parsePart);
  const label = freshLabels(files);
  const marks = fileAnchors(files.map((f) => f.name)).map(fileMark);
  const ids = headingIds({
    type: "root",
    children: parts.flatMap(({ root, title }, i): RootContent[] => [
      { type: "html", value: marks[i]! },
      ...(title ? [title] : []),
      ...root.children.filter((n) => markedFile(n) === null),
    ]),
  });
  // Each file's own anchors, as its links spell them.
  const anchors = parts.map(
    ({ root }) => new Map([...headingIds(root)].map(([heading, id]) => [id, heading])),
  );
  // macOS keeps an accent apart from its letter (NFD), links mostly do not: both forms find a file.
  // Where two files differ in that alone, a link finds the one it spells, else the composed one.
  const byName = new Map(files.map((f, i) => [f.name, i]));
  const byForm = new Map<string, number>();
  files.forEach(({ name }, i) => {
    const composed = name.normalize("NFC");
    if (name === composed || !byForm.has(composed)) byForm.set(composed, i);
  });

  /** Where a link of file `from` goes inside the deck, or `null` when the link stays as it is. */
  const inDeck = (from: number, url: string): string | null => {
    const [path = "", anchor] = splitOnce(url, "#");
    const name = decoded(path.replace(/^\.\//, ""));
    const to = path === "" ? from : (byName.get(name) ?? byForm.get(name.normalize("NFC")));
    if (to === undefined) return null;
    // `#why/2` is a slide's address, as the deck writes it: the second page of `why` (rule 7).
    const [, slug, page = ""] = /([^]*?)(\/[1-9]\d*)?$/.exec(decoded(anchor ?? ""))!;
    const heading = anchors[to]!.get(slug!);
    // GitHub opens a file at its top when the anchor is missing; within one file it stays put.
    const target = heading ?? (path === "" ? null : parts[to]!.top);
    return target && `#${ids.get(target)}${heading ? page : ""}`;
  };

  let markdown = "";
  const lines: number[] = [];
  let line = 1;
  const append = (text: string) => {
    // A `\r` that ends one piece and the `\n` that starts the next are one line end.
    if (markdown.endsWith("\r") && text.startsWith("\n")) line--;
    markdown += text;
    line += text.match(/\r\n|\r|\n/g)?.length ?? 0;
  };
  const named = deckMark(name);
  if (named) append(`${named}\n\n`);
  for (const [i, { file, root, from, title }] of parts.entries()) {
    if (i > 0) append(SEPARATOR);
    append(`${marks[i]!}\n\n`);
    lines.push(line);
    if (title) append(`# ${escaped(headingText(title))}\n\n`);
    append(
      applyEdits(
        file.text,
        from,
        edits(
          file.text,
          root,
          (n) => label(i, n),
          (url) => inDeck(i, url),
        ),
      ),
    );
    append(closing(file.text, root));
  }
  return { markdown: `${markdown}\n`, lines, levels: slideLevels(parts) };
}

function parsePart(file: SourceFile): Part {
  const root = parseMarkdown(file.text);
  const front = frontMatter(file.text);
  const from = front?.end ?? 0;
  const first = root.children.find(
    (n) => n.type !== "definition" && n.type !== "footnoteDefinition" && !onlyComments([n]),
  );
  if (first?.type === "heading" && first.depth === 1)
    return { file, root, from, title: null, top: first };
  const named = front?.entries.find(({ key }) => key === "title")?.value.trim();
  const title: Heading = {
    type: "heading",
    depth: 1,
    children: [{ type: "text", value: named || stem(file.name) }],
  };
  return { file, root, from, title, top: title };
}

/**
 * Every file opens with an H1, so H1 starts slides. Under it goes the level
 * most files would pick by Pandoc's rule (decision 14) with their title
 * skipped; a file that is a title and text has no say. A tie takes the deeper
 * level, which keeps the slides of both.
 */
function slideLevels(parts: readonly Part[]): HeadingDepth[] {
  const votes = new Map<HeadingDepth, number>();
  for (const { root, top } of parts) {
    const h1s = root.children.filter((n) => n.type === "heading" && n.depth === 1);
    const level = autoSlideLevel(root, h1s.length === 1 ? top : null);
    if (level !== null) votes.set(level, (votes.get(level) ?? 0) + 1);
  }
  const [most] = [...votes].toSorted(([a, x], [b, y]) => y - x || b - a);
  return most && most[0] > 1 ? [1, most[0]] : [1];
}

/**
 * Names for definitions that no file's text holds, so no bracketed text anywhere can match one.
 * They stay short whatever the texts hold: Markdown reads no label over 999 characters, and every
 * reference repeats its own.
 */
function freshLabels(files: readonly SourceFile[]): (file: number, n: number) => string {
  const taken = new Set<string>();
  for (const { text } of files) {
    for (const [, n = ""] of text.matchAll(/doc(\d+)-/gi)) taken.add(n);
  }
  let free = 1;
  while (taken.has(String(free))) free++;
  return (file, n) => `doc${free}-${file + 1}-${n}`;
}

/** The edits that keep a file's definitions to itself and its links inside the deck. */
function edits(
  text: string,
  root: Root,
  label: (n: number) => string,
  inDeck: (url: string) => string | null,
): Edit[] {
  const out: Edit[] = [];
  const renamed = new Map<string, string>();
  visit(root, ["definition", "footnoteDefinition"], (node) => {
    const { identifier } = node as Definition | FootnoteDefinition;
    if (!renamed.has(identifier)) renamed.set(identifier, label(renamed.size + 1));
  });
  visit(root, (node) => {
    // Only an address GFM finds in the text (`a@b.example`) has no place, and it names no file.
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? 0;
    if (node.type === "link") {
      const url = inDeck(node.url);
      if (url === null) return;
      // `[text](url "title")`: a link to a file has no other form.
      const tail = node.children.at(-1)?.position?.end.offset ?? start + 1;
      out.push({ start: tail, end, text: `](${url}${titleOf(node.title)})` });
      return;
    }
    // A file saved from a deck's text: its headings are this file's now.
    if (node.type === "html" && markedFile(node) !== null) {
      out.push({ start, end, text: "<!-- -->" });
      return;
    }
    if (!("identifier" in node)) return;
    // Markdown reads a reference only where the file defines its label.
    const name = renamed.get(node.identifier)!;
    switch (node.type) {
      case "definition": {
        const url = inDeck(node.url);
        if (url === null)
          out.push({ start, end: bracket(text, start, end, "]") + 1, text: `[${name}]` });
        else out.push({ start, end, text: `[${name}]: ${url}${titleOf(node.title)}` });
        break;
      }
      case "footnoteDefinition":
        out.push({ start, end: bracket(text, start, end, "]") + 1, text: `[^${name}]` });
        break;
      case "footnoteReference":
        out.push({ start, end, text: `[^${name}]` });
        break;
      case "linkReference":
      case "imageReference": {
        // `[text][label]`, `[text][]` or `[text]`: the text stays, the label follows it.
        const from =
          node.referenceType === "shortcut" ? end : bracket(text, start, end, "[", "last");
        out.push({ start: from, end, text: `[${name}]` });
        break;
      }
    }
  });
  return out;
}

/** The offset of the first or last `which` in `text` from `start` to `end` that no backslash escapes. */
function bracket(
  text: string,
  start: number,
  end: number,
  which: "[" | "]",
  side: "first" | "last" = "first",
): number {
  let found = start;
  for (let i = start; i < end; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === which) {
      found = i;
      if (side === "first") break;
    }
  }
  return found;
}

/** `text` from the offset `from` on, with the edits made. */
function applyEdits(text: string, from: number, list: Edit[]): string {
  let out = "";
  // An insertion goes before what replaces the text after it: `[![a]](b.md)` has both at one place.
  for (const edit of list.toSorted((a, b) => a.start - b.start || a.end - b.end)) {
    out += text.slice(from, edit.start) + edit.text;
    from = edit.end;
  }
  return out + text.slice(from);
}

/** What ends a block that runs to the end of the file, by how it starts. */
const ENDS: [RegExp, (opener: string) => string][] = [
  // A code fence or a formula block ends with the marks it starts with.
  [/^(?:`+|~+|\$+)/, (marks) => marks],
  [/^<!--/, () => "-->"],
  [/^<\?/, () => "?>"],
  [/^<!\[CDATA\[/, () => "]]>"],
  [/^<!/, () => ">"],
  [/^<(?:script|pre|style|textarea)/i, (tag) => `</${tag.slice(1)}>`],
];

/** The text that closes what a file leaves open, so the next file is not part of it. */
function closing(text: string, root: Root): string {
  const last = root.children.at(-1);
  if (!last || !runsOn(text, last)) return "";
  // An HTML block starts at its indentation, a fence after it.
  const source = text.slice(last.position!.start.offset).trimStart();
  const [start, end] = ENDS.find(([opens]) => opens.test(source))!;
  return `${/[\r\n]$/.test(text) ? "" : "\n"}${end(start.exec(source)![0])}`;
}

/** Whether a file's last block would take in the text after it: only these three can. */
function runsOn(text: string, node: RootContent): boolean {
  if (node.type !== "code" && node.type !== "math" && node.type !== "html") return false;
  return parseMarkdown(`${text.slice(node.position!.start.offset)}\n\nnext`).children.length === 1;
}

/** A link title as Markdown, on one line. */
function titleOf(title: string | null | undefined): string {
  return title ? ` "${escaped(title.replace(/\s+/g, " "))}"` : "";
}

/** `text` as Markdown that reads as `text`: every ASCII punctuation mark takes a backslash. */
function escaped(text: string): string {
  return text.replace(/[!-/:-@[-`{-~]/g, "\\$&");
}

/** A file's name without its extension. */
function stem(name: string): string {
  return name.replace(/(?<=.)\.[^.]+$/, "");
}

function splitOnce(text: string, at: string): [string, string?] {
  const i = text.indexOf(at);
  return i < 0 ? [text] : [text.slice(0, i), text.slice(i + 1)];
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
