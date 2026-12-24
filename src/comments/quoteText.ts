/**
 * The words under each heading as a reader sees them (decision 208), and the way
 * from a selection to a quote and back to the page. Slides, the document view and
 * the Markdown itself all go through `readText`, so words commented on in one are
 * found in the others. It only reads: no element is added to a page, so
 * pagination, saved marks and exports never meet a comment's words.
 */
import type { Root, RootContent } from "mdast";
import { purifyHtml } from "../deck/purify";
import { BLOCK } from "../deck/slideText";
import { renderEmojiWith, type EmojiNames } from "../render/emoji";
import { CLOBBER_PREFIX } from "../render/fragments";
import { nodesToHtml } from "../render/toHtml";
import type { SectionPlan } from "../sectioning/sectionize";
import type { AnchorIndex } from "./anchors";
import { findQuote, quoteAt, search, searchBudget, type Span } from "./quotes";
import { MAX_CONTEXT_CHARS, type Anchor } from "./types";

type HeadingAnchor = Extract<Anchor, { kind: "heading" }>;
/** What reading needs of the index: which headings comments attach to. */
type Headings = Pick<AnchorIndex, "headings" | "bySlug">;

/** Drawn from source on some surfaces and not yet on others: one sign stands for each. */
const DRAWN =
  ".docwalk-diagram, .docwalk-math-display, math, code.language-math, code.language-mermaid";
const SIGN = "…";
/**
 * What docwalk writes on a page: titles of continued pages, comment counts, alert titles in the
 * UI language, and footnotes, whose numbers and place differ between a slide and the document.
 */
const SKIPPED =
  ".docwalk-part-title, .docwalk-comment-marker, .markdown-alert-title, [data-footnote-ref], [data-footnotes], script, style, template";

/** Characters `at` to `at + length` of the text: those of `node` from `offset`, or no node's. */
interface Piece {
  at: number;
  length: number;
  node: Text | null;
  offset: number;
}

interface RenderedText {
  /**
   * One line: every run of whitespace, and every edge of a block, is one space. So is a control
   * character (terminal output has them): the schema refuses one, and with it the whole link.
   */
  text: string;
  pieces: Piece[];
}

/** Builds one heading's text; `space` waits for the next word, so the text never starts or ends with one. */
class Line {
  text = "";
  pieces: Piece[] = [];
  private space: { node: Text | null; offset: number } | null = null;

  gap(node: Text | null = null, offset = 0): void {
    if (this.text !== "") this.space ??= { node, offset };
  }

  put(chars: string, node: Text | null, offset: number): void {
    if (this.space) {
      this.add(" ", this.space.node, this.space.offset);
      this.space = null;
    }
    this.add(chars, node, offset);
  }

  private add(chars: string, node: Text | null, offset: number): void {
    const last = this.pieces.at(-1);
    if (node && last?.node === node && last.offset + last.length === offset)
      last.length += chars.length;
    else this.pieces.push({ at: this.text.length, length: chars.length, node, offset });
    this.text += chars;
  }
}

/** The page bodies of the deck's stage in document order, or the document view itself. */
function bodiesOf(surface: ParentNode): ParentNode[] {
  const pages = surface.querySelectorAll<HTMLElement>(":scope > section[data-docwalk-id]");
  if (pages.length === 0) return [surface];
  return [...pages]
    .filter((page) => page.dataset["kind"] !== "agenda")
    .map((page) => page.querySelector(".docwalk-slide-body") ?? page);
}

/** The header a table that goes on from the page before repeats (decision 18): it is in the text once. */
function repeatedHeader(body: ParentNode, before: ParentNode | undefined): Element | null {
  const first = body.querySelector(":scope > .docwalk-part-title + table > thead");
  const last = [...(before?.querySelectorAll(":scope > table > thead") ?? [])].at(-1);
  return first && last?.textContent === first.textContent ? first : null;
}

/** The text under each heading comments attach to; text above the first one counts under it. */
export function readText(surface: ParentNode, { headings, bySlug }: Headings) {
  const lines = new Map<string, Line>();
  const under = (slug: string) => {
    const line = lines.get(slug) ?? new Line();
    lines.set(slug, line);
    return line;
  };
  // Without a heading there is nothing to keep the words under: they go nowhere.
  let line = headings[0] ? under(headings[0].slug) : new Line();

  let skip: Element | null = null;
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const { data } = node as Text;
      for (const { 0: run, index } of data.matchAll(/[\s\p{Cc}]+|[^\s\p{Cc}]+/gu)) {
        if (/^[\s\p{Cc}]/u.test(run)) line.gap(node as Text, index);
        else line.put(run, node as Text, index);
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el === skip || el.matches(SKIPPED)) return;
    if (/^H[1-6]$/.test(el.tagName) && el.id.startsWith(CLOBBER_PREFIX)) {
      const slug = el.id.slice(CLOBBER_PREFIX.length);
      if (bySlug.has(slug)) line = under(slug);
    }
    const block = BLOCK.has(el.tagName);
    if (block) line.gap();
    if (el.matches(DRAWN)) line.put(SIGN, null, 0);
    else for (const child of el.childNodes) walk(child);
    if (block) line.gap();
  };
  const bodies = bodiesOf(surface);
  for (const [i, body] of bodies.entries()) {
    skip = repeatedHeader(body, bodies[i - 1]);
    line.gap();
    for (const child of body.childNodes) walk(child);
  }
  return lines as ReadonlyMap<string, RenderedText>;
}

/**
 * The texts read from the last version of a document, by the Markdown under each
 * heading: an edit renders the heading it is under again, not all of them.
 */
export interface KeptTexts {
  /** What else a text depends on: the emoji list and the link and footnote definitions. */
  emoji: EmojiNames | null;
  definitions: string;
  texts: Map<string, string>;
}

export const keptTexts = (): KeptTexts => ({ emoji: null, definitions: "", texts: new Map() });

/**
 * The text under a heading, read from the Markdown the way both surfaces render
 * it: the deck may leave the section out, and the document view may be closed.
 * Each heading is rendered when it is first asked for, so a document without
 * comments on words pays nothing. `emoji` is the list the pages drew their
 * shortcodes with, once they have one. `kept` belongs to the caller, who passes
 * it again with the next version; `markdown` is what `root` was parsed from.
 */
export function textUnderHeadings(
  root: Root,
  plan: SectionPlan,
  emoji: EmojiNames | null,
  markdown: string,
  kept = keptTexts(),
): (slug: string) => string {
  const sourceOf = (part: readonly RootContent[]) =>
    markdown.slice(part[0]?.position?.start.offset, part.at(-1)?.position?.end.offset);
  const definitions = plan.definitions.map((node) => sourceOf([node])).join("\n");
  const before =
    kept.emoji === emoji && kept.definitions === definitions
      ? kept.texts
      : new Map<string, string>();
  const now = new Map<string, string>();
  Object.assign(kept, { emoji, definitions, texts: now });
  const texts = new Map<string, string>();
  const nodes = new Map<string, RootContent[]>();
  let first: string | null = null;
  let current: RootContent[] = [];
  for (const node of root.children) {
    if (node.type === "heading") {
      const slug = plan.headingIds.get(node) ?? "";
      // What stands above the first heading joins it.
      if (first !== null) current = [];
      first ??= slug;
      nodes.set(slug, current);
    }
    current.push(node);
  }
  return (slug) => {
    let text = texts.get(slug);
    if (text !== undefined) return text;
    const under = nodes.get(slug);
    if (!under) return "";
    const source = sourceOf(under);
    text = before.get(source);
    if (text === undefined) {
      const part = purifyHtml(
        nodesToHtml(under, {
          headingIds: plan.headingIds,
          definitions: plan.definitions,
        }),
      );
      if (emoji) renderEmojiWith(part, emoji);
      const heading = { slug, title: "", depth: 1, sectionId: null } as const;
      const only = { headings: [heading], bySlug: new Map([[slug, heading]]) };
      text = readText(part, only).get(slug)?.text ?? "";
    }
    now.set(source, text);
    texts.set(slug, text);
    return text;
  };
}

const around = (text: string, { start, end }: Span) =>
  text.slice(Math.max(0, start - MAX_CONTEXT_CHARS), end + MAX_CONTEXT_CHARS);

/**
 * Finds comments' words in the text `texts` read from a page. The document
 * decides which place it is; a page that lacks it (a deck of chosen sections)
 * must not offer another, so the text around both has to agree.
 */
function placesOn(texts: ReadonlyMap<string, RenderedText>, { textUnder, budget }: AnchorIndex) {
  const pageBudget = searchBudget();
  // Compared once for each heading: most pages hold the whole text.
  const same = new Map<string, boolean>();
  return ({ slug, quote }: HeadingAnchor): Span | null => {
    const shown = texts.get(slug)?.text;
    const whole = textUnder?.(slug) ?? "";
    const there = shown && quote ? findQuote(whole, quote, budget) : null;
    if (!shown || !quote || !there) return null;
    if (!same.has(slug)) same.set(slug, shown === whole);
    if (same.get(slug)) return there;
    const here = pageBudget.left > 0 ? search(shown, quote, pageBudget) : null;
    return here && around(shown, here) === around(whole, there) ? here : null;
  };
}

/**
 * The anchor for the words `range` selects on `surface`, or `null` when there is
 * nothing to comment on there: no words of the document, or none docwalk could
 * find again. A selection over two headings keeps the part under the first.
 */
export function quoteOf(
  range: Range,
  surface: ParentNode,
  index: AnchorIndex,
): HeadingAnchor | null {
  const texts = readText(surface, index);
  for (const [slug, shown] of texts) {
    let start = -1;
    let end = -1;
    for (const { at, length, node, offset } of shown.pieces) {
      if (!node || !range.intersectsNode(node)) continue;
      // A drag past the slide's edge runs over the slides after it, which nobody sees.
      if (node.parentElement?.closest("[hidden], [inert]")) continue;
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.length;
      const low = Math.max(offset, from);
      const high = Math.min(offset + length, to);
      if (low >= high) continue;
      if (start === -1) start = at + low - offset;
      end = at + high - offset;
    }
    if (start === -1) continue;
    const quote = quoteAt(shown.text, start, end);
    if (!quote) return null;
    const anchor: HeadingAnchor = { kind: "heading", slug, quote };
    return placesOn(texts, { ...index, budget: searchBudget() })(anchor) ? anchor : null;
  }
  return null;
}

/** The index of the piece that holds character `at`: a long text has too many to pass for each comment. */
function pieceAt(pieces: readonly Piece[], at: number): number {
  let low = 0;
  let high = pieces.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (pieces[middle]!.at <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The live ranges of each anchor's words on `surface`, one for each text node, so
 * nothing between two pages or two blocks is in them. Empty for an anchor that
 * has no words, or whose words are not on this surface.
 */
export function quoteRanges(
  surface: ParentNode,
  index: AnchorIndex,
  anchors: readonly Anchor[],
): Range[][] {
  if (!anchors.some((a) => a.kind === "heading" && a.quote)) return anchors.map(() => []);
  const texts = readText(surface, index);
  const placeOf = placesOn(texts, index);
  return anchors.map((anchor) => {
    const place = anchor.kind === "heading" && placeOf(anchor);
    if (!place) return [];
    const { pieces } = texts.get(anchor.slug)!;
    const out: Range[] = [];
    for (let i = pieceAt(pieces, place.start); pieces[i] && pieces[i]!.at < place.end; i++) {
      const { at, length, node, offset } = pieces[i]!;
      const low = Math.max(at, place.start);
      const high = Math.min(at + length, place.end);
      if (!node) continue;
      const last = out.at(-1);
      const range = last?.startContainer === node ? last : new Range();
      if (range !== last) {
        range.setStart(node, offset + low - at);
        out.push(range);
      }
      range.setEnd(node, offset + high - at);
    }
    return out;
  });
}
