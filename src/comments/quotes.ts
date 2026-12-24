/**
 * Finding a comment's words again (decision 208). The text is the rendered text
 * under a heading on one line (`quoteText.ts`); this module stays free of the DOM.
 *
 * A quote is found where both its sides match, else at the only place where one
 * side does, else at the only place its words stand when they are long. Words
 * that had a copy when they were taken are found by what told them from it: by
 * a side only when it did so alone, and never by themselves. Two places, or
 * short words with other text on both sides, are no answer: a comment is
 * orphaned before it points at the wrong words (decision 96's rule).
 */
import {
  MAX_CONTEXT_CHARS,
  MAX_QUOTE_CHARS,
  MIN_CONTEXT_CHARS,
  type Quote,
  type Repeated,
} from "./types";

/** Words this long that stand in a section once are the same words, whatever is around them. */
const LONG_QUOTE_CHARS = 32;

export interface Span {
  start: number;
  end: number;
}

/**
 * How much text may still be searched, in characters. A link can carry 500 quotes and a text of
 * 2 MB under one heading, which even a linear search reads for many seconds.
 */
export interface SearchBudget {
  left: number;
}

/**
 * Enough for 500 comments on sections of 100,000 characters each, and under half a second of
 * searching at worst.
 */
export const searchBudget = (): SearchBudget => ({ left: 50_000_000 });

/**
 * Where `needle` starts in `text`; two are enough to know there is more than one.
 * Knuth-Morris-Pratt, because a link chooses both strings: `indexOf` compares the
 * whole needle again at every character of a text like `aaaa…`.
 */
function places(text: string, needle: string): number[] {
  const m = needle.length;
  // Fallback lengths: the longest proper prefix of the needle that ends at each character.
  const back = new Uint16Array(m);
  for (let i = 1, k = 0; i < m; i++) {
    while (k > 0 && needle.charCodeAt(i) !== needle.charCodeAt(k)) k = back[k - 1]!;
    if (needle.charCodeAt(i) === needle.charCodeAt(k)) k++;
    back[i] = k;
  }
  const found: number[] = [];
  for (let i = 0, k = 0; i < text.length && found.length < 2; i++) {
    const char = text.charCodeAt(i);
    while (k > 0 && char !== needle.charCodeAt(k)) k = back[k - 1]!;
    if (char === needle.charCodeAt(k)) k++;
    if (k === m) {
      found.push(i - m + 1);
      k = back[k - 1]!;
    }
  }
  return found;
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

/** Each quote's last answer: counts, markers, the panel and the tint all ask, for every comment. */
const answers = new WeakMap<Quote, { text: string; span: Span | null }>();

/**
 * Where the quoted words are in `text`, or `null` when they are gone or the place would be a
 * guess. `null` too, and not remembered, once `budget` is spent: the next budget asks again.
 */
export function findQuote(text: string, quote: Quote, budget = searchBudget()): Span | null {
  let answer = answers.get(quote);
  if (answer?.text === text) return answer.span;
  if (budget.left <= 0) return null;
  answer = { text, span: search(text, quote, budget) };
  answers.set(quote, answer);
  return answer.span;
}

/** `findQuote` for a page's text: not remembered, so it does not push out the document's answer. */
export function search(
  text: string,
  { text: words, before, after, repeated }: Quote,
  budget: SearchBudget,
): Span | null {
  budget.left -= text.length;
  const only = (found: readonly number[]): Span | null =>
    found.length === 1 ? { start: found[0]!, end: found[0]! + words.length } : null;
  const both = placesWith(text, words, before, after);
  if (both.length > 0) return only(both);
  budget.left -= 3 * text.length;
  const alone = (side: Repeated) => [undefined, "either", side].includes(repeated);
  const either = new Set([
    ...(alone("before") ? placesWith(text, words, before, undefined) : []),
    ...(alone("after") ? placesWith(text, words, undefined, after) : []),
  ]);
  if (either.size > 0) return only([...either]);
  return repeated || words.length < LONG_QUOTE_CHARS ? null : only(places(text, words));
}

/** Cuts words that are too long at the last space that fits, or between two characters when there is none. */
export function cutQuote(words: string): string {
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
  const words = cutQuote(picked.trim());
  if (words === "") return null;
  const from = start + picked.length - picked.trimStart().length;
  const to = from + words.length;
  const grow = (side: (size: number) => string, found: (context: string) => number[]) => {
    let context = "";
    for (let size = MIN_CONTEXT_CHARS; size <= MAX_CONTEXT_CHARS; size += MIN_CONTEXT_CHARS) {
      context = side(size);
      if (found(context).length === 1) return { context, alone: true };
    }
    return { context, alone: false };
  };
  const before = grow(
    (size) => text.slice(Math.max(0, from - size), from),
    (context) => placesWith(text, words, context, undefined),
  );
  const after = grow(
    (size) => text.slice(to, to + size),
    (context) => placesWith(text, words, undefined, context),
  );
  const quote: Quote = { text: words, before: before.context, after: after.context };
  if (places(text, words).length > 1)
    quote.repeated =
      before.alone && after.alone
        ? "either"
        : before.alone
          ? "before"
          : after.alone
            ? "after"
            : "neither";
  return findQuote(text, quote)?.start === from ? quote : null;
}
