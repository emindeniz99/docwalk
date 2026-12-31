import type { Root, RootContent } from "mdast";
import { MAX_SECTION_ID } from "../url/sectionId";

/**
 * The file a heading comes from, in the text of a folder deck (decision 215).
 * A comment at the head of each file names it, and `headingIds` puts that
 * name before the anchors that follow: `0003-read-replica~context`. An
 * address so depends on its own file only, whatever comes into the folder.
 */

/** Between the file's name and the heading's anchor. No GitHub anchor holds it. */
const SEPARATOR = "~";

/** Longest name that stands in an address whole: 200 code points must fit the anchor too (`fitAddress`). */
const MAX_NAME = 60;

/** What a GitHub anchor is made of (src/url/sectionId.ts). */
const LETTERS = "\\p{Alphabetic}\\p{M}\\p{N}\\p{Pc}-";
const WHOLE = new RegExp(`^[${LETTERS}]{1,${MAX_NAME}}$`, "u");
const OTHERS = new RegExp(`[^${LETTERS}]+`, "gu");
const MARK = new RegExp(`^<!-- docwalk:file ([~${LETTERS}]{1,80}) -->$`, "u");

/** The comment that says which file the text after it is from. */
export const fileMark = (file: string): string => `<!-- docwalk:file ${file} -->`;

/** Longest name of a deck, in code points, that its text carries. */
const MAX_TITLE = 100;
const DECK = /^<!-- docwalk:deck ([^>\r\n]+) -->$/;

/**
 * The comment at the head of a folder deck's text that names the folder (decision 265). A follower
 * and a share link have that text alone, and title the deck after it. `null` for an empty name.
 * `>` would end the comment and `%` marks what was taken out, so both are written as in an address.
 */
export function deckMark(name: string): string | null {
  const title = [...name].slice(0, MAX_TITLE).join("").trim();
  if (title === "") return null;
  return `<!-- docwalk:deck ${title.replace(/[%>\p{Cc}]/gu, encodeURIComponent)} -->`;
}

/** The name `deckMark` carries, or `null` for any other node. */
export function markedDeck(node: RootContent | undefined): string | null {
  const written = node?.type === "html" ? (DECK.exec(node.value)?.[1] ?? null) : null;
  if (written === null) return null;
  try {
    return decodeURIComponent(written);
  } catch {
    return written;
  }
}

/** The file `fileMark` names, or `null` for any other node. */
export function markedFile(node: RootContent): string | null {
  return node.type === "html" ? (MARK.exec(node.value)?.[1] ?? null) : null;
}

interface FileNodes {
  /** What stands before the file's anchors; empty for text no mark comes before. */
  before: string;
  nodes: RootContent[];
}

/** The top-level nodes of `root` by the file they are from, without the marks. */
export function filesOf(root: Root): FileNodes[] {
  let last: FileNodes = { before: "", nodes: [] };
  const files = [last];
  for (const node of root.children) {
    const file = markedFile(node);
    if (file === null) last.nodes.push(node);
    else files.push((last = { before: `${file}${SEPARATOR}`, nodes: [] }));
  }
  return files;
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
  return WHOLE.test(stem) ? stem : hashed(composed, composed);
}

/**
 * `fileAnchor` of each name of one deck. Names that differ only in how Unicode writes an accent,
 * which Linux and Git keep apart, have one such spelling (decision 265): the composed name keeps
 * it (the first by code units, when none is composed), and each other takes a hash of its own.
 */
export function fileAnchors(names: readonly string[]): string[] {
  const keepers = new Map<string, string>();
  for (const name of names) {
    const composed = name.normalize("NFC");
    const held = keepers.get(composed);
    if (held === undefined || name === composed || (held !== composed && name < held))
      keepers.set(composed, name);
  }
  return names.map((name) => {
    const composed = name.normalize("NFC");
    return keepers.get(composed) === name ? fileAnchor(name) : hashed(composed, name);
  });
}

/** What an anchor may hold of the name `composed`, cut to size, and a hash of `whole`. */
function hashed(composed: string, whole: string): string {
  const stem = composed.replace(/\.md$/, "");
  const kept = [...stem.replace(OTHERS, "-")].slice(0, MAX_NAME).join("");
  return `${kept}${SEPARATOR}${hash(whole)}`;
}

/** The most code points `hash` takes in an address, its `~` included. */
const HASHED = 8;

const cut = (text: string, points: number) => [...text].slice(0, points).join("");

/**
 * A folder deck's address within the 200 code points a link may carry (decision 265): past that, the
 * link opened the first slide. The file's part gives way, to the start of it and a hash of all of
 * it, and the heading's anchor after the last `~` stays whole. Where the heading alone leaves no
 * room, the end goes, with a hash of the whole address. An address within the limit, and one of a
 * document that is no folder deck (no `~`), is unchanged.
 */
export function fitAddress(id: string): string {
  const at = id.lastIndexOf(SEPARATOR);
  if (at === -1 || [...id].length <= MAX_SECTION_ID) return id;
  const file = id.slice(0, at);
  const anchor = id.slice(at + 1);
  const room = MAX_SECTION_ID - [...anchor].length - 1 - HASHED;
  if (room < 0) return `${cut(id, MAX_SECTION_ID - HASHED)}${SEPARATOR}${hash(id)}`;
  return `${cut(file, room)}${SEPARATOR}${hash(file)}${SEPARATOR}${anchor}`;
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
