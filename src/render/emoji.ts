/**
 * Emoji shortcodes, as GitHub shows them: `:rocket:` is 🚀 (decision 101).
 *
 * Runs on the DOM after both sanitizers and changes text nodes only, so the
 * result is text and never markup; ids, links and titles are not touched.
 * Code, preformatted text, keys, diagrams and formulas keep what they say.
 * The shortcode list is a lazy chunk (`./emojiMap.ts`), loaded only when a
 * text node holds something shaped like `:name:`. An unknown name stays text,
 * and so does everything when the chunk does not load in time. `renderEmoji`
 * never rejects, so a deck always goes on to measure (rule 4).
 */
import { loadWithin } from "./lazy";

/** GitHub's names: lowercase letters, digits, `_`, `-`, and `+` for `:+1:`. */
const SHORTCODE = /:([a-z0-9_+-]+):/g;
/** gemoji's only names without a letter. */
const LETTERLESS = new Set(["100", "1234", "+1", "-1"]);

/**
 * Whether `text` holds a name worth loading the list for: one with a letter,
 * or one of the four without. So `14:03:00` loads nothing. Two steps, not
 * one regex: a single pattern that demands a letter backtracks quadratically
 * on a long run of name characters (40,000 took most of a second).
 */
function hasCandidate(text: string): boolean {
  for (const [, name = ""] of text.matchAll(SHORTCODE)) {
    if (/[a-z]/.test(name) || LETTERLESS.has(name)) return true;
  }
  return false;
}

/** Where a shortcode is only text the author wrote about the shortcode. */
const KEPT = "code, pre, kbd, samp, script, style, textarea, math, .docwalk-diagram";

/** How long a deck waits for the list before it measures with the shortcodes as text. */
const EMOJI_TIMEOUT_MS = 5000;

export type EmojiNames = ReadonlyMap<string, string>;

interface EmojiOptions {
  /** Checked once the list is in: a stale build leaves its text alone. */
  stop?: () => boolean;
  timeoutMs?: number;
  /** Where the list comes from; tests replace it to count loads and to simulate a failure. */
  load?: () => Promise<EmojiNames>;
}

/** The list, once a render has loaded it, for `replaceLoadedEmoji`. */
let loaded: EmojiNames | null = null;

const loadNames = async (): Promise<EmojiNames> =>
  (loaded = (await import("./emojiMap")).emojiByName);

/** The text nodes under `root` that hold a shortcode candidate and are not code. */
function candidates(root: ParentNode): Text[] {
  const doc = root instanceof Document ? root : (root as Node).ownerDocument;
  if (!doc) return [];
  const walker = doc.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (hasCandidate(text.data) && !text.parentElement?.closest(KEPT)) found.push(text);
  }
  return found;
}

/** Replaces every known shortcode in the text under `root`. Resolves once done; never rejects. */
export async function renderEmoji(
  root: ParentNode,
  { stop = () => false, timeoutMs = EMOJI_TIMEOUT_MS, load = loadNames }: EmojiOptions = {},
): Promise<void> {
  const found = candidates(root);
  if (found.length === 0) return;
  const names = await loadWithin(load, timeoutMs);
  if (!names || stop()) return;
  replaceIn(found, names);
}

function replaceIn(found: readonly Text[], names: EmojiNames): void {
  for (const text of found) {
    text.data = text.data.replace(SHORTCODE, (whole, name: string) => names.get(name) ?? whole);
  }
}

/**
 * `renderEmoji` at once, with the list a finished page already loaded; without
 * one, shortcodes stay. For reading a document's text as its pages show it
 * (decision 208).
 */
export function replaceLoadedEmoji(root: ParentNode): void {
  if (loaded) replaceIn(candidates(root), loaded);
}
