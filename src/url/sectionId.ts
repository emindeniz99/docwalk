/** Longest section id, in code points, that a link or a room's state may carry. */
export const MAX_SECTION_ID = 200;

/**
 * A GitHub heading anchor as github-slugger produces it: alphabetic
 * characters (which include circled letters such as `ⓐ`), marks, digits,
 * connector punctuation (`_`, `‿`) and `-`. It never contains `/`, so the
 * first `/` separates the page, and never `=`, so it cannot collide with a
 * share fragment. One pattern for the link (`state.ts`) and for the map
 * frame in a room's state (`remote/crypto.ts`), so the two cannot drift.
 */
export const SECTION_ID = new RegExp(
  `^[\\p{Alphabetic}\\p{M}\\p{N}\\p{Pc}-]{1,${MAX_SECTION_ID}}$`,
  "u",
);
