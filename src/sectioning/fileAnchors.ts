import type { RootContent } from "mdast";

/**
 * The file a heading comes from, in the text of a folder deck (decision 215).
 * A comment at the head of each file names it, and `headingIds` puts that
 * name before the anchors that follow: `0003-read-replica~context`. An
 * address so depends on its own file only, whatever comes into the folder.
 */

/** Between the file's name and the heading's anchor. No GitHub anchor holds it. */
export const FILE_SEPARATOR = "~";

/** Longest name that stands in an address whole: 200 code points must fit the anchor too. */
const MAX_NAME = 60;

/** What a GitHub anchor is made of (src/url/sectionId.ts). */
const LETTERS = "\\p{Alphabetic}\\p{M}\\p{N}\\p{Pc}-";
const WHOLE = new RegExp(`^[${LETTERS}]{1,${MAX_NAME}}$`, "u");
const OTHERS = new RegExp(`[^${LETTERS}]+`, "gu");
const MARK = new RegExp(`^<!-- docwalk:file ([~${LETTERS}]{1,80}) -->$`, "u");

/** The comment that says which file the text after it is from. */
export const fileMark = (file: string): string => `<!-- docwalk:file ${file} -->`;

/** The file `fileMark` names, or `null` for any other node. */
export function markedFile(node: RootContent): string | null {
  return node.type === "html" ? (MARK.exec(node.value)?.[1] ?? null) : null;
}

/**
 * How addresses spell the file `name`: without its `.md`, when that is an
 * anchor as it stands. Any other name keeps what an anchor may hold and gets a
 * hash of the whole, since `My plan.md` and `my-plan.md` are two files.
 * It depends on this name alone, so no other file can change it.
 */
export function fileAnchor(name: string): string {
  // macOS keeps names decomposed (`e` and an accent), Git and links composed.
  const composed = name.normalize("NFC");
  const stem = composed.replace(/\.md$/, "");
  if (stem !== composed && WHOLE.test(stem)) return stem;
  const kept = [...stem.replace(OTHERS, "-")].slice(0, MAX_NAME).join("");
  return `${kept}${FILE_SEPARATOR}${hash(composed)}`;
}

/** 32-bit FNV-1a, as src/annotate/markKeys.ts: it tells names apart and guards nothing. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
