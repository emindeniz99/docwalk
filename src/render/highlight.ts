/**
 * Language-aware colours for fenced code blocks (decision 76).
 *
 * Runs on the DOM after both sanitizers, never on HTML strings: it reads a
 * block's text with `textContent` and writes it back as text nodes and
 * `<span class="dw-code-…">` elements built with DOM APIs, so nothing in a
 * code block can become markup. A block keeps exactly the text it had (the
 * spans are checked against it), and the colour classes change no font
 * metric, so line breaks and heights stay what pagination measured.
 *
 * Shiki and the grammars are a lazy chunk (`./shiki.ts`), loaded only when a
 * document has a block in one of `CODE_LANGUAGES`; Shiki tokenizes in a Web
 * Worker, so Mermaid renders beside it on this thread. A block in any other
 * language, or one whose grammar fails to load, stays plain. A grammar that
 * lands after the timeout colours its blocks in place (decision 115), and the
 * views that hold copies of them hear of it (`onCodeColoured`, decision 278).
 */

/** The grammars docwalk loads, by Shiki's name for them. */
const CODE_LANGUAGES = [
  "c",
  "cpp",
  "csharp",
  "css",
  "diff",
  "docker",
  "go",
  "graphql",
  "html",
  "java",
  "javascript",
  "json",
  "jsx",
  "kotlin",
  "markdown",
  "python",
  "rust",
  "shellscript",
  "sql",
  "swift",
  "toml",
  "tsx",
  "typescript",
  "yaml",
] as const;

export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

/**
 * Info-string names (GitHub's, lowercased) that mean one of the grammars. A
 * `Map`, so a name such as `constructor` or `__proto__` finds nothing.
 */
const ALIASES = new Map<string, CodeLanguage>([
  ...CODE_LANGUAGES.map((name): [string, CodeLanguage] => [name, name]),
  ["h", "c"],
  ["c++", "cpp"],
  ["cc", "cpp"],
  ["cxx", "cpp"],
  ["hpp", "cpp"],
  ["cs", "csharp"],
  ["c#", "csharp"],
  ["patch", "diff"],
  ["dockerfile", "docker"],
  ["golang", "go"],
  ["gql", "graphql"],
  ["htm", "html"],
  ["js", "javascript"],
  ["mjs", "javascript"],
  ["cjs", "javascript"],
  ["kt", "kotlin"],
  ["kts", "kotlin"],
  ["md", "markdown"],
  ["py", "python"],
  ["rs", "rust"],
  ["sh", "shellscript"],
  ["bash", "shellscript"],
  ["shell", "shellscript"],
  ["zsh", "shellscript"],
  ["ts", "typescript"],
  ["mts", "typescript"],
  ["cts", "typescript"],
  ["yml", "yaml"],
]);

/** The grammar for a fence's info string, or null when docwalk has none for it. */
export function codeLanguage(name: string): CodeLanguage | null {
  return ALIASES.get(name.toLowerCase()) ?? null;
}

/** The grammar a rendered `<code>` element asks for through its `language-…` class. */
function languageOf(code: Element): CodeLanguage | null {
  for (const name of code.classList) {
    if (name.startsWith("language-")) return codeLanguage(name.slice("language-".length));
  }
  return null;
}

/** One coloured run of a code block; `kind` null means the block's own text colour. */
export interface CodeToken {
  text: string;
  kind: TokenKind | null;
}

/** The colour classes a token can get; content.css maps each onto the design tokens. */
export const TOKEN_KINDS = [
  "keyword",
  "string",
  "comment",
  "constant",
  "function",
  "parameter",
  "inserted",
  "deleted",
] as const;

export type TokenKind = (typeof TOKEN_KINDS)[number];

/**
 * What the lazy chunk hands back: the lines of `text` as tokens, or null when
 * `language` is not loaded. The chunk's answers come from its worker, so they
 * arrive later.
 */
export type Tokenize = (
  text: string,
  language: CodeLanguage,
) => CodeToken[][] | null | Promise<CodeToken[][] | null>;

const KIND_NAMES: ReadonlySet<string> = new Set(TOKEN_KINDS);

/**
 * `value` as lines of tokens, or null when it is anything else. Tokens come
 * from the highlighting worker as data: only text and one of `TOKEN_KINDS`
 * (or none) pass, so no other class reaches the page and colouring never
 * throws on what it got.
 */
export function tokenLines(value: unknown): CodeToken[][] | null {
  if (!Array.isArray(value)) return null;
  for (const line of value as unknown[]) {
    if (!Array.isArray(line)) return null;
    for (const token of line as unknown[]) {
      if (typeof token !== "object" || token === null) return null;
      const { text, kind } = token as Record<string, unknown>;
      if (typeof text !== "string") return null;
      if (kind !== null && !(typeof kind === "string" && KIND_NAMES.has(kind))) return null;
    }
  }
  return value as CodeToken[][];
}

/**
 * How long a deck waits for Shiki and the grammars before it measures with
 * plain blocks. A failed load (offline, a never-cached grammar) ends sooner;
 * this bounds a load that hangs.
 */
export const HIGHLIGHT_TIMEOUT_MS = 5000;

/**
 * How much longer after the timeout a grammar may take and still colour the
 * blocks already on the page (decision 115). Past this a hung load is
 * dropped; the next rebuild asks again.
 */
export const LATE_HIGHLIGHT_MS = 60_000;

let loader: Promise<typeof import("./shiki")> | null = null;

/**
 * Loads Shiki and the grammars `languages` need. `tokenize` is null when
 * that fails or takes longer than `timeoutMs`; after a timeout `late` is the
 * load still running, which settles to null if it fails.
 */
async function tokenizerFor(
  languages: ReadonlySet<CodeLanguage>,
  timeoutMs: number,
): Promise<{ tokenize: Tokenize | null; late: Promise<Tokenize | null> | null }> {
  loader ??= import("./shiki");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, timeoutMs);
  });
  const load = loader
    .then((shiki) => shiki.loadTokenizer([...languages]))
    .catch((): null => {
      // A chunk that failed to load is asked for again by the next render.
      loader = null;
      return null;
    });
  try {
    const tokenize = await Promise.race([load, timeout]);
    return { tokenize, late: timedOut ? load : null };
  } finally {
    clearTimeout(timer);
  }
}

interface HighlightOptions {
  /** Checked once the grammars are in: a stale build leaves its blocks alone. */
  stop?: () => boolean;
  timeoutMs?: number;
  /** Where the late pass looks for blocks, when `root` no longer holds them all. */
  lateRoots?: () => Iterable<ParentNode>;
}

/**
 * Colours every fenced code block under `root` whose language docwalk knows.
 * Resolves once every such block is coloured or left plain, or at the
 * timeout; it never rejects, so a deck always goes on to measure. A grammar
 * that lands after the timeout (within `LATE_HIGHLIGHT_MS`, and only while
 * `stop()` is false) colours the blocks then under `root`, in place: colour
 * changes no metric (decision 76), so nothing is measured again (115).
 */
export async function highlightCode(
  root: ParentNode,
  { stop = () => false, timeoutMs = HIGHLIGHT_TIMEOUT_MS, lateRoots }: HighlightOptions = {},
): Promise<void> {
  const blocks = plainBlocks(root);
  if (blocks.length === 0) return;
  const { tokenize, late } = await tokenizerFor(new Set(blocks.map((b) => b.language)), timeoutMs);
  if (tokenize) {
    if (!stop()) await colourAll(blocks, tokenize, stop);
    return;
  }
  if (late) void colourLate(lateRoots ?? (() => [root]), late, stop);
}

/** The blocks under `root` that a known grammar could colour and nothing has yet. */
function plainBlocks(root: ParentNode): { code: HTMLElement; language: CodeLanguage }[] {
  const blocks: { code: HTMLElement; language: CodeLanguage }[] = [];
  for (const code of root.querySelectorAll<HTMLElement>("pre > code")) {
    const language = languageOf(code);
    // Element children mean the block is coloured already (a copy of a page).
    if (language && code.children.length === 0) blocks.push({ code, language });
  }
  return blocks;
}

/**
 * The late pass (decision 115). It asks `roots` for their blocks again, because
 * pagination replaces a split section's elements with copies after the
 * timeout.
 */
async function colourLate(
  roots: () => Iterable<ParentNode>,
  late: Promise<Tokenize | null>,
  stop: () => boolean,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cutoff = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LATE_HIGHLIGHT_MS);
  });
  try {
    const tokenize = await Promise.race([late, cutoff]);
    if (!tokenize || stop()) return;
    await colourAll([...roots()].flatMap(plainBlocks), tokenize, stop);
  } finally {
    clearTimeout(timer);
  }
}

/** Asks for every block's tokens at once, so the worker never waits on the page between blocks. */
async function colourAll(
  blocks: { code: HTMLElement; language: CodeLanguage }[],
  tokenize: Tokenize,
  stop: () => boolean,
): Promise<void> {
  await Promise.all(blocks.map(({ code, language }) => colour(code, language, tokenize, stop)));
  // Also after a pass that was on time: a view opened while it ran copied plain blocks.
  for (const listener of listeners) listener();
}

const listeners = new Set<() => void>();

/**
 * Calls `listener` each time a pass has coloured blocks, so a view that shows
 * copies of them can catch up with `copyColours` (decision 278). The listener
 * runs inside the pass and must not throw.
 */
export function onCodeColoured(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Colours the plain blocks under `to` as their originals under `from` are by
 * now. `to` is a copy of `from`: the same blocks in the same order, with the
 * same text, though a block may be cut into lines. Only text nodes are
 * replaced, so lines, their marks and the focus stay, and a selection is put
 * back over the same characters. Colour changes no metric (decision 76), so
 * nothing moves or is measured again.
 */
export function copyColours(from: ParentNode, to: ParentNode): void {
  const originals = from.querySelectorAll("pre > code");
  to.querySelectorAll("pre > code").forEach((code, i) => {
    const original = originals[i];
    if (original) paint(original, code);
  });
}

const COLOURED = "[class^='dw-code-']";

function paint(from: Element, to: Element): void {
  // A coloured block is text and spans (`colour`); each node is one run of one colour.
  if (!from.querySelector(COLOURED) || to.querySelector(COLOURED)) return;
  if (from.textContent !== to.textContent) return;
  const runs = [...from.childNodes].map((node) => ({
    length: node.textContent?.length ?? 0,
    className: node instanceof Element ? node.className : "",
  }));
  const doc = to.ownerDocument;
  const restore = keepSelection(to);
  let run = 0;
  let used = 0;
  for (const node of textNodes(to)) {
    const text = node.data;
    const out = doc.createDocumentFragment();
    for (let at = 0; at < text.length && run < runs.length;) {
      const { length, className } = runs[run]!;
      const part = text.slice(at, at + length - used);
      at += part.length;
      used += part.length;
      if (used === length) {
        run++;
        used = 0;
      }
      if (!className) out.append(part);
      else {
        const span = doc.createElement("span");
        span.className = className;
        span.textContent = part;
        out.append(span);
      }
    }
    node.replaceWith(out);
  }
  restore();
}

/** The text nodes under `root`, in order, read before any of them is replaced. */
function textNodes(root: Node): Text[] {
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

/**
 * Remembers the ends of a selection that are inside `root` as counts of
 * characters, and gives a function that sets them again.
 */
function keepSelection(root: Element): () => void {
  const doc = root.ownerDocument;
  const selection = doc.getSelection();
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {};
  const offset = (node: Node | null | undefined, at: number | undefined) => {
    if (!node || !root.contains(node)) return null;
    const range = doc.createRange();
    range.setStart(root, 0);
    range.setEnd(node, at ?? 0);
    return range.toString().length;
  };
  const anchor = offset(anchorNode, anchorOffset);
  const focus = offset(focusNode, focusOffset);
  if (!selection || (anchor === null && focus === null)) return () => {};
  const point = (count: number): [Node, number] => {
    let left = count;
    for (const node of textNodes(root)) {
      if (left <= node.length) return [node, left];
      left -= node.length;
    }
    return [root, root.childNodes.length];
  };
  return () => {
    const [a, i] = anchor === null ? [anchorNode!, anchorOffset!] : point(anchor);
    const [f, j] = focus === null ? [focusNode!, focusOffset!] : point(focus);
    selection.setBaseAndExtent(a, i, f, j);
  };
}

async function colour(
  code: HTMLElement,
  language: CodeLanguage,
  tokenize: Tokenize,
  stop: () => boolean,
): Promise<void> {
  const text = code.textContent ?? "";
  let lines: CodeToken[][] | null;
  try {
    lines = tokenLines(await tokenize(text, language));
  } catch {
    return;
  }
  // A stale build leaves its blocks alone, and a block that changed while
  // its tokens were on the way (coloured by another pass) is not coloured twice.
  if (!lines || stop() || code.children.length > 0 || code.textContent !== text) return;
  // The spans must spell the block's text exactly, or copy, search and the
  // measured layout would change; anything else leaves the block plain.
  if (lines.map((line) => line.map((t) => t.text).join("")).join("\n") !== text) return;
  const doc = code.ownerDocument;
  const out = doc.createDocumentFragment();
  lines.forEach((line, i) => {
    if (i > 0) out.append("\n");
    for (const token of line) {
      if (!token.kind) {
        out.append(token.text);
        continue;
      }
      const span = doc.createElement("span");
      span.className = `dw-code-${token.kind}`;
      span.textContent = token.text;
      out.append(span);
    }
  });
  code.replaceChildren(out);
}
