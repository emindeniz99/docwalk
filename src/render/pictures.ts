/**
 * A picture wider than the place it stands in is scaled to it (decision 246):
 * `max-width: 100%` in content.css, as on GitHub. CSS alone gets two cases
 * wrong, which this puts right once the picture has a size:
 *
 * - raw HTML that names a height would keep it while the width shrinks, so the
 *   shape the picture had is written as its aspect ratio and its height follows;
 * - a table column counts a picture with `max-width: 100%` as nothing wide, so
 *   an icon beside a long text shrank. A picture keeps `TABLE_FLOOR` of its width.
 *
 * A document cannot name these styles: the sanitizers take `style` off.
 */

/** As wide as icons and badges get: up to here a table never shrinks a picture. */
const TABLE_FLOOR = 160;

/** A `width` or `height` attribute in pixels, or null for none and for a percentage. */
function pixels(img: HTMLImageElement, name: "width" | "height"): number | null {
  const value = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(img.getAttribute(name) ?? "")?.[1];
  return value === undefined ? null : Number(value);
}

/** `loaded` is the image itself, or an earlier one from the same address while this one loads. */
export function fitPicture(img: HTMLImageElement, loaded: HTMLImageElement = img): void {
  const { naturalWidth, naturalHeight } = loaded;
  if (naturalWidth === 0 || naturalHeight === 0) return;
  // A percentage follows its container already.
  if (img.getAttribute("width")?.includes("%")) return;
  const width = pixels(img, "width");
  const height = pixels(img, "height");
  // A height of nothing stays nothing: a ratio with it would be ignored.
  if (height === 0) return;
  const shown = width ?? (height === null ? naturalWidth : (height * naturalWidth) / naturalHeight);
  if (height !== null) {
    if (width === null) img.style.width = `${shown}px`;
    img.style.aspectRatio = `${shown} / ${height}`;
    img.style.height = "auto";
  }
  if (img.closest("td, th")) img.style.minWidth = `${Math.min(shown, TABLE_FLOOR)}px`;
}

function onLoad(event: Event): void {
  const img = event.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.closest(".docwalk-slide-body, .docwalk-document")) fitPicture(img);
}

/**
 * Fits each picture of a page as it loads. On the document, because most pages
 * of a split slide are copies, and a picture loaded by a click comes late.
 */
export function watchPictures(): void {
  document.addEventListener("load", onLoad, true);
}
