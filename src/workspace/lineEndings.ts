/**
 * Line endings and the byte order mark of a workspace file (decision 228).
 * docwalk works in `\n`, as both editors report their text; the file keeps
 * the form it has on disk.
 */

const BOM = "\uFEFF";

/** `text` with `\n` for every line break. */
export const toLineFeeds = (text: string) => text.replace(/\r\n?/g, "\n");

/** The largest table two runs of lines are compared in; past it their endings go by position. */
const MAX_CELLS = 4_000_000;

/**
 * For each line of `next`, the line of `old` it is, by the longest run of lines
 * the two have in common; `-1` for a line that is new or changed.
 */
function matchLines(old: readonly string[], next: readonly string[]): Int32Array {
  const match = new Int32Array(next.length).fill(-1);
  let from = 0;
  while (from < old.length && from < next.length && old[from] === next[from]) {
    match[from] = from;
    from++;
  }
  let oldEnd = old.length;
  let nextEnd = next.length;
  while (oldEnd > from && nextEnd > from && old[oldEnd - 1] === next[nextEnd - 1]) {
    match[--nextEnd] = --oldEnd;
  }
  const width = nextEnd - from + 1;
  const height = oldEnd - from + 1;
  if (width * height > MAX_CELLS) return match;
  // The longest common subsequence of the lines in between, from their ends.
  const longest = new Uint16Array(width * height);
  for (let i = height - 2; i >= 0; i--) {
    for (let j = width - 2; j >= 0; j--) {
      longest[i * width + j] =
        old[from + i] === next[from + j]
          ? longest[(i + 1) * width + j + 1]! + 1
          : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < height - 1 && j < width - 1;) {
    if (old[from + i] === next[from + j]) match[from + j++] = from + i++;
    else if (longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!) i++;
    else j++;
  }
  return match;
}

/**
 * `text` as the file whose text is `before` would hold it: with its byte order
 * mark and its line endings. In a file that mixes endings, a line the edit left
 * alone keeps its own, a changed line that of the line it replaces, and an added
 * line that of the line above it.
 */
export function inFormOf(before: string, text: string): string {
  const mark = before.startsWith(BOM) ? BOM : "";
  const old = before.slice(mark.length);
  const endings = old.match(/\r\n?|\n/g) ?? [];
  const plain = toLineFeeds(text);
  const usual = endings[0] ?? "\n";
  if (endings.every((ending) => ending === usual)) {
    return mark + (usual === "\n" ? plain : plain.replaceAll("\n", usual));
  }
  const oldLines = toLineFeeds(old).split("\n");
  const lines = plain.split("\n");
  const match = matchLines(oldLines, lines);
  /** The matched old line at or after each line: up to there, old lines were changed or removed. */
  const limit = Int32Array.from(match);
  for (let i = lines.length - 1, next = oldLines.length; i >= 0; i--) {
    if (match[i]! < 0) limit[i] = next;
    else next = match[i]!;
  }
  let out = mark;
  let ending: string = usual;
  /** The old line after the last one used: what a changed line at this place replaces. */
  let place = 0;
  lines.forEach((line, i) => {
    out += line;
    if (i === lines.length - 1) return;
    const same = match[i]! >= 0 ? match[i]! : place < limit[i]! ? place : -1;
    if (same >= 0) {
      place = same + 1;
      ending = endings[same] ?? ending;
    }
    // A "\r" and an empty line's "\n" would read as one line break.
    out += ending === "\n" && out.endsWith("\r") ? "\r" : ending;
  });
  return out;
}
