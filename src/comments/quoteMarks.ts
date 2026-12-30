/**
 * The tint on commented words (decision 208), drawn with the CSS Custom
 * Highlight API: the browser paints live ranges by name and no element is
 * added, so pages, saved marks and exports stay as they are. A browser without
 * the API shows no tint; the heading's marker (94) leads to the comments there.
 */
import type { DocComment } from "./types";

/** The highlight names `controls.css` colours: open comments' words, and the words in hand. */
const WORDS = "docwalk-comment-words";
const ACTIVE = "docwalk-comment-words-active";

/** One comment's words on one surface. */
export interface MarkedWords {
  comment: DocComment;
  ranges: Range[];
}

export function paintWords(marked: readonly MarkedWords[], active: readonly Range[]): void {
  if (!("highlights" in CSS)) return;
  const set = (name: string, ranges: readonly Range[], priority: number) => {
    if (ranges.length === 0) return CSS.highlights.delete(name);
    const highlight = new Highlight(...ranges);
    highlight.priority = priority;
    return CSS.highlights.set(name, highlight);
  };
  set(
    WORDS,
    marked.flatMap((m) => m.ranges),
    0,
  );
  set(ACTIVE, active, 1);
}

/** False on a slide that is not the current one: reveal.js hides it but leaves its boxes in place. */
export function isShown(range: Range): boolean {
  const start = range.startContainer;
  const el = start instanceof Element ? start : start.parentElement;
  return el?.closest("[hidden], [inert]") === null && range.getClientRects().length > 0;
}

/** The comment whose words are at a point of the window, the shortest words when several overlap. */
export function commentAt(marked: readonly MarkedWords[], x: number, y: number): DocComment | null {
  const hit = marked
    .filter((m) =>
      m.ranges.some(
        (range) =>
          isShown(range) &&
          [...range.getClientRects()].some(
            (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
          ),
      ),
    )
    .map((m) => ({ ...m, length: m.ranges.reduce((n, r) => n + r.toString().length, 0) }))
    .toSorted((a, b) => a.length - b.length);
  return hit[0]?.comment ?? null;
}
