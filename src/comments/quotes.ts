/**
 * Finding a comment's words again (decision 208). The text is the rendered text
 * under a heading on one line (`quoteText.ts`); this module stays free of the DOM.
 *
 * A quote is found where both its sides match, else at the only place where one
 * side does, else at the only place its words stand when they are long. Two
 * places, or short words with other text on both sides, are no answer: a
 * comment is orphaned before it points at the wrong words (decision 96's rule).
 */
import { MAX_CONTEXT_CHARS, MAX_QUOTE_CHARS, MIN_CONTEXT_CHARS, type Quote } from "./types";

/** Words this long that stand in a section once are the same words, whatever is around them. */
const LONG_QUOTE_CHARS = 32;

export interface Span {
  start: number;
  end: number;
}

/** Where `needle` starts in `text`; two are enough to know there is more than one. */
function places(text: string, needle: string): number[] {
  const first = text.indexOf(needle);
  if (first === -1) return [];
  const second = text.indexOf(needle, first + 1);
  return second === -1 ? [first] : [first, second];
}

/**
 * Where `before + words + after` stands, as the places of `words`. A side
 * shorter than the minimum reached the edge of the text when it was taken, so
 * it holds only there; an undefined side is not asked for.
 */
function placesWith(
  text: string,
  words: string,
  before: string | undefined,
  after: string | undefined,
): number[] {
  const needle = `${before ?? ""}${words}${after ?? ""}`;
  const atStart = before !== undefined && before.length < MIN_CONTEXT_CHARS;
  const atEnd = after !== undefined && after.length < MIN_CONTEXT_CHARS;
  const found =
    atStart || atEnd
      ? [atStart ? 0 : text.length - needle.length].filter(
          (at) =>
            at >= 0 &&
            text.startsWith(needle, at) &&
            (!atEnd || at + needle.length === text.length),
        )
      : places(text, needle);
  return found.map((at) => at + (before ?? "").length);
}

/** Where the quoted words are in `text`, or `null` when they are gone or the place would be a guess. */
export function findQuote(text: string, { text: words, before, after }: Quote): Span | null {
  const only = (found: readonly number[]): Span | null =>
    found.length === 1 ? { start: found[0]!, end: found[0]! + words.length } : null;
  const both = placesWith(text, words, before, after);
  if (both.length > 0) return only(both);
  const either = new Set([
    ...placesWith(text, words, before, undefined),
    ...placesWith(text, words, undefined, after),
  ]);
  if (either.size > 0) return only([...either]);
  return words.length < LONG_QUOTE_CHARS ? null : only(places(text, words));
}

/** Cuts words that are too long at the last space that fits, or between two characters when there is none. */
function cut(words: string): string {
  if (words.length <= MAX_QUOTE_CHARS) return words;
  const space = words.lastIndexOf(" ", MAX_QUOTE_CHARS);
  if (space > 0) return words.slice(0, space);
  const head = words.slice(0, MAX_QUOTE_CHARS);
  return head.isWellFormed() ? head : head.slice(0, -1);
}

/**
 * The quote for the characters from `start` to `end` of `text`, or `null` when
 * they are blank or nothing within reach tells their place from another. Each
 * side grows until it names the place alone, so an edit on the other side does
 * not make the words ambiguous.
 */
export function quoteAt(text: string, start: number, end: number): Quote | null {
  const picked = text.slice(start, end);
  const words = cut(picked.trim());
  if (words === "") return null;
  const from = start + picked.length - picked.trimStart().length;
  const to = from + words.length;
  const grow = (side: (size: number) => string, found: (context: string) => number[]): string => {
    let context = "";
    for (let size = MIN_CONTEXT_CHARS; size <= MAX_CONTEXT_CHARS; size += MIN_CONTEXT_CHARS) {
      context = side(size);
      if (found(context).length === 1) break;
    }
    return context;
  };
  const quote: Quote = {
    text: words,
    before: grow(
      (size) => text.slice(Math.max(0, from - size), from),
      (context) => placesWith(text, words, context, undefined),
    ),
    after: grow(
      (size) => text.slice(to, to + size),
      (context) => placesWith(text, words, undefined, context),
    ),
  };
  return findQuote(text, quote)?.start === from ? quote : null;
}
