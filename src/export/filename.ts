/**
 * File names for exports. A slide address is `<section-id>/<page>`
 * (decision 21); section ids come from the document's headings, so they may
 * hold any letter. Letters with their marks and digits survive in every script, everything
 * else (slashes, dots, quotes, characters Windows forbids) becomes a dash.
 */

const MAX_SLUG = 60;

export function slugify(text: string): string {
  const slug = text
    .normalize("NFKC")
    .toLowerCase()
    // "İ" in lower case is an "i" and a combining dot, which adds nothing to it.
    .replaceAll("i\u0307", "i")
    // A mark (a vowel sign, an accent with no composed letter) belongs to the letter before it.
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^[-\p{M}]+|-+$/gu, "");
  return [...slug].slice(0, MAX_SLUG).join("").replace(/-+$/, "");
}

/**
 * `<index>-<address-slug>.png`, the index 1-based and zero-padded to the
 * width of the slide count, so a file browser lists the slides in deck order.
 */
export function slideFileName(index: number, total: number, address: string): string {
  const width = String(Math.max(total, index)).length;
  const slug = slugify(address) || "slide";
  return `${String(index).padStart(width, "0")}-${slug}.png`;
}

export function htmlFileName(title: string): string {
  return `${slugify(title) || "docwalk"}.html`;
}

export function pptxFileName(title: string): string {
  return `${slugify(title) || "docwalk"}.pptx`;
}

export function recordingFileName(title: string, extension: "mp4" | "webm"): string {
  return `${slugify(title) || "docwalk"}.${extension}`;
}
