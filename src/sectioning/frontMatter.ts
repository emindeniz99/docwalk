/**
 * YAML front matter (decision 217): the metadata block some files start with.
 * GitHub cuts it off before it reads the Markdown and shows it as a table. The
 * rules here are what its renderer did with the files of
 * docs/research/2026-12-24-front-matter.md.
 *
 * No YAML engine: the block is read line by line for its top-level keys, and a
 * value that is more than a word or a sentence is shown as its source lines.
 */

export interface FrontMatterEntry {
  key: string;
  value: string;
}

export interface FrontMatter {
  entries: FrontMatterEntry[];
  /** The offset in the document after the closing fence and its line ending. */
  end: number;
}

const FENCE = /^---[ \t]*$/;
const LINE = /([^\r\n]*)(\r\n|\n|\r|$)/y;
const DOUBLE_QUOTED = /^"[^"\\]*(?:\\.[^"\\]*)*"/;
const SINGLE_QUOTED = /^'[^']*(?:''[^']*)*'/;
/** What a plain key cannot start with: YAML gives these characters another meaning. */
const INDICATOR = /^(?:[-?:](?:[ \t]|$)|[,[\]{}#&*!|>'"%@`])/;
const COMMENT = /(?:^|[ \t])#/;
/** The head of a block of text (`|`, `>-`), whose lines follow. */
const BLOCK_HEAD = /^[|>][-+\d]*(?:[ \t]+#.*)?$/;

interface Raw {
  key: string;
  /** What follows the colon on the key's own line. */
  inline: string;
  /** The lines under it that belong to its value. */
  lines: string[];
}

/**
 * The front matter `markdown` opens with, or `null` when it opens with none.
 * Every unindented line of the block has to be a key, a comment, or part of the
 * value above it. One that is not (a sentence, a heading's text) leaves the
 * block to Markdown, so no text goes missing from the slides on a guess.
 */
export function frontMatter(markdown: string): FrontMatter | null {
  LINE.lastIndex = 0;
  const next = (): string | null => {
    if (LINE.lastIndex >= markdown.length) return null;
    return LINE.exec(markdown)?.[1] ?? null;
  };
  if (!FENCE.test(next() ?? "")) return null;
  const found: Raw[] = [];
  for (let line = next(); line !== null; line = next()) {
    if (FENCE.test(line)) {
      if (found.length === 0) return null;
      return { entries: found.map(entryOf), end: LINE.lastIndex };
    }
    const open = found.at(-1);
    if (line.startsWith("#")) continue;
    if (line.trim() === "" || (open && continues(open, line))) {
      open?.lines.push(line);
      continue;
    }
    const raw = keyLine(line);
    if (!raw) return null;
    found.push(raw);
  }
  return null;
}

/** An indented line, and the two YAML allows at the margin: a list's items and a bracket's end. */
function continues({ inline }: Raw, line: string): boolean {
  if (/^[ \t]/.test(line)) return true;
  if (/^-(?:[ \t]|$)/.test(line)) return withoutComment(inline) === "";
  return /^[\]}]/.test(line) && /^[[{]/.test(inline);
}

/** `key: value`, the key plain or quoted; `null` for a line that is no key. */
function keyLine(line: string): Raw | null {
  const quoted = (DOUBLE_QUOTED.exec(line) ?? SINGLE_QUOTED.exec(line))?.[0];
  if (quoted === undefined && INDICATOR.test(line)) return null;
  const from = quoted?.length ?? 0;
  const colon = line.slice(from).search(/:(?:[ \t]|$)/);
  if (colon === -1) return null;
  const between = line.slice(from, from + colon);
  if (quoted === undefined ? COMMENT.test(between) : between.trim() !== "") return null;
  const key = quoted === undefined ? between.trim() : unquoted(quoted);
  return { key, inline: line.slice(from + colon + 1).trim(), lines: [] };
}

function entryOf({ key, inline, lines }: Raw): FrontMatterEntry {
  const block = dedent(lines);
  if (BLOCK_HEAD.test(inline)) return { key, value: block };
  if (block !== "") {
    const first = /^["'[{]/.test(inline) ? inline : withoutComment(inline);
    return { key, value: first === "" ? block : `${first}\n${block}` };
  }
  return { key, value: scalar(inline) };
}

/** One line's value as a reader wants it: no quotes, no comment, and nothing for YAML's null. */
function scalar(text: string): string {
  const quoted = (DOUBLE_QUOTED.exec(text) ?? SINGLE_QUOTED.exec(text))?.[0];
  if (quoted !== undefined && withoutComment(text.slice(quoted.length)) === "")
    return unquoted(quoted);
  if (/^["'[{]/.test(text)) return text;
  const plain = withoutComment(text);
  return /^(?:~|null|Null|NULL)$/.test(plain) ? "" : plain;
}

function withoutComment(text: string): string {
  const at = text.search(COMMENT);
  return (at === -1 ? text : text.slice(0, at)).trim();
}

function unquoted(text: string): string {
  if (text.startsWith("'")) return text.slice(1, -1).replaceAll("''", "'");
  try {
    return JSON.parse(text) as string;
  } catch {
    // An escape YAML has and JSON does not: shown as written.
    return text;
  }
}

/** The lines without the indent they share, and without the blank ones at the end. */
function dedent(lines: readonly string[]): string {
  let shared = Infinity;
  for (const line of lines)
    if (line.trim() !== "") shared = Math.min(shared, line.search(/[^ \t]/));
  return lines
    .map((line) => line.slice(shared))
    .join("\n")
    .trimEnd();
}
