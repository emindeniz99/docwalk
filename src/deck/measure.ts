import { m } from "../paraglide/messages.js";
import { MATH_DISPLAY_CLASS } from "../render/math";
import { fitPicture } from "../render/pictures";
import { SOURCE_LINE_ATTR } from "../render/sourceLine";
import { SHRUNK_LABEL } from "./svgOnly";

/** Pixels of overflow ignored, so sub-pixel rounding never raises a diagnostic. */
export const OVERFLOW_TOLERANCE_PX = 4;

interface Overflow {
  x: number;
  y: number;
}

export interface SlideMeasurement {
  /** Overflow of the slide body as a whole. */
  body: Overflow;
  /** Overflow of each diagram host, in document order. Hosts clip their own content, so the body check alone misses them. */
  diagrams: Overflow[];
  /** Overflow of each code block, in document order. A slide's `<pre>` scrolls inside itself, so the body check alone misses a line wider than the slide. */
  code: Overflow[];
  /** Overflow of each display equation, in document order. A block scrolls its own equation (decision 101), so the body check alone misses one wider than the slide. */
  math: Overflow[];
  /** Diagrams with text too small to read, scaled to fit the slide (`tooSmallDiagrams`). */
  tooSmall: number;
  overflows: boolean;
  /** The source line of the block a note about this page is about, or `null` when no one block is (decision 261). */
  line: number | null;
}

/**
 * Below this scale, Mermaid's 16 px labels render under ~10 px: too small to
 * read from across a room. A design choice, not a sourced standard.
 */
const READABLE_SCALE = 0.65;
/** The same limit for a label that was set smaller than Mermaid's 16 px (decision 255). */
const READABLE_PX = 16 * READABLE_SCALE;

/** Share of the slide body a diagram may take, so the text around it stays on the slide. */
const DIAGRAM_HEIGHT_SHARE = 0.6;

function overflowOf(el: HTMLElement): Overflow {
  const x = el.scrollWidth - el.clientWidth;
  const y = el.scrollHeight - el.clientHeight;
  return {
    x: x > OVERFLOW_TOLERANCE_PX ? x : 0,
    y: y > OVERFLOW_TOLERANCE_PX ? y : 0,
  };
}

function unreadable(host: HTMLElement): boolean {
  const scale = Number(host.dataset["scale"] ?? 1);
  if (scale < READABLE_SCALE) return true;
  return [...host.querySelectorAll(`[${SHRUNK_LABEL}]`)].some(
    (label) => Number(label.getAttribute(SHRUNK_LABEL)) * scale < READABLE_PX,
  );
}

/**
 * Diagrams under `root` that `fitDiagrams` scaled below `READABLE_SCALE`, and those with a
 * label that was set smaller to fit its box and now shows below `READABLE_PX`. Needs no layout.
 */
export function tooSmallDiagrams(root: ParentNode): number {
  return [...root.querySelectorAll<HTMLElement>(".docwalk-diagram")].filter(unreadable).length;
}

const clipped = (o: Overflow) => o.x > 0 || o.y > 0;

/** Measure a slide body that is laid out (not `display: none`). */
export function measureBody(body: HTMLElement): SlideMeasurement {
  const bodyOverflow = overflowOf(body);
  const diagrams = [...body.querySelectorAll<HTMLElement>(".docwalk-diagram")].map(overflowOf);
  const code = [...body.querySelectorAll<HTMLElement>("pre")].map(overflowOf);
  const math = [...body.querySelectorAll<HTMLElement>(`.${MATH_DISPLAY_CLASS}`)].map(overflowOf);
  const tooSmall = tooSmallDiagrams(body);
  const overflows =
    clipped(bodyOverflow) || diagrams.some(clipped) || code.some(clipped) || math.some(clipped);
  const measured = { body: bodyOverflow, diagrams, code, math, tooSmall, overflows };
  return { ...measured, line: blamedLine(body, measured) };
}

/**
 * The line of the one block to look at: for content that does not fit, the block that sticks out of
 * the slide, else the first diagram, code block or equation that clips its own; for a note that only
 * says a diagram is too small, that diagram.
 */
function blamedLine(body: HTMLElement, m: Omit<SlideMeasurement, "line">): number | null {
  const nth = (selector: string, of: Overflow[]) =>
    body.querySelectorAll(selector)[of.findIndex(clipped)];
  const culprit = m.overflows
    ? ((clipped(m.body) ? stickingOut(body) : null) ??
      nth(".docwalk-diagram", m.diagrams) ??
      nth("pre", m.code) ??
      nth(`.${MATH_DISPLAY_CLASS}`, m.math))
    : [...body.querySelectorAll<HTMLElement>(".docwalk-diagram")].find(unreadable);
  const line = culprit?.closest(`[${SOURCE_LINE_ATTR}]`)?.getAttribute(SOURCE_LINE_ATTR);
  return line ? Number(line) : null;
}

/**
 * The first block that reaches past the slide's body, and inside it the first block that does, as
 * deep as they go: of a list, the item; of a table, the row.
 */
function stickingOut(body: HTMLElement): Element | null {
  const box = body.getBoundingClientRect();
  const left = box.left + body.clientLeft;
  const right = left + body.clientWidth + OVERFLOW_TOLERANCE_PX;
  const bottom = box.top + body.clientTop + body.clientHeight + OVERFLOW_TOLERANCE_PX;
  const reaches = (el: Element) => {
    const r = el.getBoundingClientRect();
    return (
      r.bottom > bottom ||
      r.right > right ||
      r.left < left - OVERFLOW_TOLERANCE_PX ||
      // A long word keeps the block's box and runs out of it.
      (el.scrollWidth - el.clientWidth > OVERFLOW_TOLERANCE_PX &&
        getComputedStyle(el).overflowX === "visible")
    );
  };
  let found: Element | null = null;
  for (;;) {
    const scope: Element = found ?? body;
    const next: Element | undefined = [...scope.querySelectorAll(`[${SOURCE_LINE_ATTR}]`)].find(
      reaches,
    );
    if (!next) return found;
    found = next;
  }
}

/** The content box of an empty slide body at `size`, measured off-screen. */
export function slideBodySize(size: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const slide = document.createElement("div");
  slide.className = "docwalk-slide";
  const body = document.createElement("div");
  body.className = "docwalk-slide-body";
  slide.append(body);
  const [result] = withOffscreenBox(size, (box) => {
    box.replaceChildren(slide);
    return [{ width: body.clientWidth, height: body.clientHeight }];
  });
  return result ?? size;
}

/**
 * Scale every rendered diagram to fit the slide body: never wider than the
 * body, never taller than `DIAGRAM_HEIGHT_SHARE` of it, never enlarged. The
 * scale is recorded in `data-scale` so measurement can flag diagrams that
 * became too small to read. Works on hidden slides: it needs only the
 * viewBox, not layout.
 */
export function fitDiagrams(root: ParentNode, body: { width: number; height: number }): void {
  for (const host of root.querySelectorAll<HTMLElement>(".docwalk-diagram")) {
    const svg = host.querySelector("svg");
    const width = Number(host.dataset["naturalWidth"]);
    const height = Number(host.dataset["naturalHeight"]);
    if (!svg || !width || !height) continue;
    const scale = Math.min(1, body.width / width, (body.height * DIAGRAM_HEIGHT_SHARE) / height);
    svg.style.width = `${Math.floor(width * scale)}px`;
    svg.style.height = `${Math.floor(height * scale)}px`;
    svg.style.maxWidth = "none";
    host.dataset["scale"] = scale.toFixed(3);
  }
}

function withOffscreenBox<T>(
  size: { width: number; height: number },
  run: (box: HTMLElement) => T[],
): T[] {
  const box = document.createElement("div");
  box.className = "docwalk-measure";
  Object.assign(box.style, {
    position: "fixed",
    left: "-100000px",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    width: `${size.width}px`,
    height: `${size.height}px`,
    contain: "strict",
  });
  document.body.append(box);
  try {
    return run(box);
  } finally {
    box.remove();
  }
}

/** How long the slides' fonts may hold a deck back, as for code colours, formulas and emoji. */
export const FONT_TIMEOUT_MS = 5000;

/** Whether `work` ended, well or badly, before that time was up; past it, a caller goes on without it (decision 221). */
export function inTime(work: Promise<unknown>): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), FONT_TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    work.then(done, done);
  });
}

/** The DESIGN.md type levels that name every font family a slide's stylesheet uses. */
export const SLIDE_TYPE = ["slide-title", "slide-body", "mono"];

/** Runs while fonts hold a deck back: later waits share it, so a hanging font costs one timeout. */
let patience: Promise<boolean> | null = null;

const loadedFaces = () => [...document.fonts].filter((face) => face.status === "loaded").length;

/**
 * Loads the font files that the text under `root` needs, and waits for them
 * (decision 211). `document.fonts.ready` alone waits for what a layout has
 * asked for, and reveal.js hides slides until it starts, so nothing had asked.
 * A font that fails leaves its text in the fallback; one that is still loading
 * after `FONT_TIMEOUT_MS` does too, and `onLate` runs when it arrives.
 */
export async function slideFonts(root: ParentNode & Node, onLate?: () => void): Promise<void> {
  const type = getComputedStyle(document.documentElement);
  const families = SLIDE_TYPE.map((level) => type.getPropertyValue(`--dw-type-${level}-family`));
  // Temml's stylesheet sets script letters and primes in a font of its own.
  if (root.querySelector(".mathscr, .tml-prime")) families.push("Temml");
  // The text picks the files: a face's `unicode-range` says which characters it holds.
  const text = root.textContent ?? "";
  const all = Promise.allSettled(
    families.map((family) => document.fonts.load(`16px ${family}`, text)),
  );
  if (!patience) {
    let timer: ReturnType<typeof setTimeout>;
    patience = new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), FONT_TIMEOUT_MS);
    });
    void all.then(() => {
      clearTimeout(timer);
      patience = null;
    });
  }
  if (await Promise.race([all.then(() => true), patience])) return;
  const before = loadedFaces();
  // Only for a file that arrived: a rebuild for each wait that ends would never stop.
  void all.then(() => {
    if (loadedFaces() > before) onLate?.();
  });
}

/**
 * Images that a view stopped waiting for, or that the reader loaded with a click, by address
 * (decisions 223 and 268): the image once one has come, and `null` until then. A later build
 * waits for none of them again, and one that has come gives its size, so each can ask for one
 * new build and no more.
 */
const lateImages = new Map<string, HTMLImageElement | null>();
const addressOf = (img: HTMLImageElement) => img.currentSrc || img.src;

/** An image that came after a click: the build it asks for takes its size from it (decision 268). */
export function imageArrived(img: HTMLImageElement): void {
  lateImages.set(addressOf(img), img);
}

/** Each image's wait, so that its time runs from the first call and not once per slide. */
const imageWaits = new WeakMap<HTMLImageElement, Promise<boolean>>();

/** Waits until every image under `root` is decoded, has failed or has had `FONT_TIMEOUT_MS`. */
export async function imagesInTime(root: ParentNode): Promise<void> {
  const waits = [...root.querySelectorAll<HTMLImageElement>("img[src]")].map((img) => {
    if (lateImages.has(addressOf(img))) return true;
    const wait = imageWaits.get(img) ?? inTime(img.decode());
    imageWaits.set(img, wait);
    return wait;
  });
  await Promise.all(waits);
}

const LOADING_FRAME = "docwalk-loading-frame";

/** Puts a frame round an image that is still loading, which says so; `imageEnded` takes it off. */
function frameLoading(img: HTMLImageElement): void {
  const frame = document.createElement("span");
  frame.className = LOADING_FRAME;
  frame.dataset["docwalkLabel"] = m.render_image_loading();
  if (img.alt) frame.dataset["docwalkAlt"] = img.alt;
  // A <picture> chooses the source for an <img> that is its own child.
  const picture = img.closest("picture") ?? img;
  picture.replaceWith(frame);
  frame.append(picture);
  // On the document, for the copies too: pages, previews and thumbnails.
  document.addEventListener("load", imageEnded, true);
  document.addEventListener("error", imageEnded, true);
}

function imageEnded(event: Event): void {
  if (event.target instanceof HTMLImageElement) unframeLoading(event.target);
}

/** Takes the "loading" frame off an image that has one. */
export function unframeLoading(img: HTMLImageElement): void {
  const frame = img.closest(`.${LOADING_FRAME}`);
  frame?.replaceWith(...frame.childNodes);
}

/**
 * Wait until measurements mean something (decision 22): fonts loaded, every
 * image under `root` decoded (or failed) and its size pinned for the copies
 * pagination measures, then one animation frame so layout has run. Diagrams
 * must already be rendered by the caller; `releaseImageSizes` follows the
 * last measurement. `onLate` runs when a font or an image arrives after
 * `FONT_TIMEOUT_MS`: what was measured was in the fallback font, or without
 * the image (decisions 211 and 223).
 */
export async function settled(root: ParentNode & Node, onLate?: () => void): Promise<void> {
  await slideFonts(root, onLate);
  await imagesInTime(root);
  for (const img of root.querySelectorAll<HTMLImageElement>("img[src]")) {
    const address = addressOf(img);
    const arrived = img.complete ? img : lateImages.get(address);
    if (arrived) {
      fitPicture(img, arrived);
      pinSize(img, arrived);
      continue;
    }
    lateImages.set(address, null);
    frameLoading(img);
    img.decode().then(
      () => {
        lateImages.set(address, img);
        onLate?.();
      },
      () => undefined,
    );
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Whether a loaded image has a shape but no size, as an SVG with only a `viewBox` has: it is as
 * wide as its container. Its natural size then reads as the largest that fits 300 by 150
 * (Firefox: 300 wide), and only a layout tells, so the image itself is laid out for a moment.
 */
function fillsWidth(img: HTMLImageElement): boolean {
  const { naturalWidth: width, naturalHeight: height } = img;
  // Leaving a <picture> would make the browser choose and load the source again.
  if ((width !== 300 && height !== 150) || img.closest("picture")) return false;
  // On a slide that shows, it is laid out where it stands, and moving it would take its focus.
  if (img.offsetWidth > 0) return img.offsetWidth > width;
  const place = document.createComment("");
  img.replaceWith(place);
  const [fills] = withOffscreenBox({ width: 1000, height: 1000 }, (box) => {
    box.append(img);
    return [img.offsetWidth > width];
  });
  place.replaceWith(img);
  return fills === true;
}

/** What `pinSize` set on an image: "ratio", or "size" for the ratio and both attributes. */
const PINNED = "data-docwalk-pinned";

/**
 * Pagination and the overflow note measure copies of a slide at once, and a
 * copy of an image may have to load it again: Firefox does when its cache will
 * not answer. Until then the copy has no size, so a page could take the
 * blocks that the image pushes off it. A loaded image therefore keeps its size
 * where a copy reads it before loading: its ratio, and its width and height
 * (or the whole width, `fillsWidth`) when the author set neither. `releaseImageSizes` takes the pin off again.
 * `loaded` is the image itself, or an earlier one from the same address while
 * this one is still loading.
 */
function pinSize(img: HTMLImageElement, loaded: HTMLImageElement): void {
  const { naturalWidth: width, naturalHeight: height } = loaded;
  // One that names its height has its shape and follows its width already (`fitPicture`).
  if (width === 0 || height === 0 || img.style.height === "auto") return;
  // Before the ratio: one without a shape of its own (no `viewBox` either) would then fill it too.
  const fills = fillsWidth(loaded);
  img.style.aspectRatio = `auto ${width} / ${height}`;
  if (img.hasAttribute("width") || img.hasAttribute("height")) {
    img.setAttribute(PINNED, "ratio");
    return;
  }
  if (fills) {
    img.setAttribute("width", "100%");
  } else {
    img.setAttribute("width", String(width));
    img.setAttribute("height", String(height));
    // A copy narrower than that keeps the shape (decision 246).
    img.style.height = "auto";
  }
  img.setAttribute(PINNED, "size");
}

/**
 * Takes the pins `settled` put on images off the pages under `roots`, once
 * pagination and the overflow note have measured their copies. A fixed width
 * and height would outlive the image: in an HTML export, which blocks every
 * image, the placeholder took the image's full size.
 */
export function releaseImageSizes(roots: Iterable<ParentNode>): void {
  for (const root of roots) {
    for (const img of root.querySelectorAll<HTMLImageElement>(`img[${PINNED}]`)) {
      if (img.getAttribute(PINNED) === "size") {
        img.removeAttribute("width");
        img.removeAttribute("height");
        img.style.removeProperty("height");
      }
      img.style.removeProperty("aspect-ratio");
      if (!img.getAttribute("style")) img.removeAttribute("style");
      img.removeAttribute(PINNED);
    }
  }
}

/**
 * Measure slide bodies that reveal.js may be hiding: clone each into an
 * off-screen box with the slide's size, so hidden slides measure like
 * visible ones. `visibility: hidden` keeps layout; `display: none` would
 * measure every slide as empty.
 */
export function measureOffscreen(
  bodies: HTMLElement[],
  size: { width: number; height: number },
): SlideMeasurement[] {
  return withOffscreenBox(size, (box) =>
    bodies.map((body) => {
      const slide = body.closest(".docwalk-slide") ?? body;
      const clone = slide.cloneNode(true) as HTMLElement;
      box.replaceChildren(clone);
      const cloneBody = clone.matches(".docwalk-slide-body")
        ? clone
        : (clone.querySelector<HTMLElement>(".docwalk-slide-body") ?? clone);
      return measureBody(cloneBody);
    }),
  );
}

/** On an `<img>` that `fillLonePictures` enlarged, whose width an export takes off if it has no picture. */
const FILLED = "data-docwalk-filled";
/** Smaller in either direction and a picture is an icon or a badge, which keeps its size. */
const FILL_FROM_PX = 160;
/** How far past its natural size a picture is enlarged: further and it shows its pixels. */
const FILL_SCALE = 2;

const hasText = (el: Element) =>
  [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());

/**
 * The picture that is all a slide body holds, headings aside: alone, or wrapped in a paragraph,
 * a `<div>`, a link or a `<picture>` that hold nothing else.
 */
function lonePicture(body: Element): HTMLImageElement | null {
  const rest = [...body.children].filter((el) => !el.matches("h1, h2, h3, h4, h5, h6"));
  if (rest.length !== 1 || hasText(body)) return null;
  let el = rest[0]!;
  while (el.matches("p, div, a, picture")) {
    const [only, ...more] = [...el.children].filter((child) => child.localName !== "source");
    if (!only || more.length > 0 || hasText(el)) return null;
    el = only;
  }
  return el instanceof HTMLImageElement ? el : null;
}

/** The width that takes `img` to the edge of the room under it, or `null` to leave it as it is. */
function filledWidth(body: HTMLElement, img: HTMLImageElement): number | null {
  // `pinSize` pins both sides on a loaded picture whose author named none: the natural size.
  if (img.getAttribute(PINNED) !== "size") return null;
  const width = Number(img.getAttribute("width"));
  const height = Number(img.getAttribute("height"));
  // A picture that fills its width already has "100%" there.
  if (!(width >= FILL_FROM_PX && height >= FILL_FROM_PX)) return null;
  // A slide that overflows already would only overflow more.
  if (measureBody(body).overflows) return null;
  const last = body.lastElementChild!;
  const used =
    last.getBoundingClientRect().bottom +
    Number.parseFloat(getComputedStyle(last).marginBottom) -
    body.getBoundingClientRect().top;
  const room = img.offsetHeight + Math.floor(body.clientHeight - used);
  const holder = img.closest<HTMLElement>("p, div") ?? body;
  const scale = Math.min(FILL_SCALE, holder.clientWidth / width, room / height);
  const filled = Math.floor(width * scale);
  return filled > img.offsetWidth ? filled : null;
}

/**
 * A picture that is all a slide holds is enlarged until it meets the free width or height, at
 * most twice its natural size (decision 269). Runs on finished pages, so it changes no page
 * break, while `settled`'s pins still give each picture its size.
 */
export function fillLonePictures(
  pages: HTMLElement[],
  size: { width: number; height: number },
): void {
  withOffscreenBox(size, (box) => {
    for (const page of pages) {
      const body = page.querySelector(".docwalk-slide-body");
      const img = body && lonePicture(body);
      if (!img) continue;
      const copy = (page.querySelector(".docwalk-slide") ?? page).cloneNode(true) as HTMLElement;
      box.replaceChildren(copy);
      const copyBody = copy.querySelector<HTMLElement>(".docwalk-slide-body")!;
      const shown = lonePicture(copyBody)!;
      const width = filledWidth(copyBody, shown);
      if (width === null) continue;
      shown.style.width = `${width}px`;
      // Rounding must never cost a note.
      if (measureBody(copyBody).overflows) continue;
      img.style.width = `${width}px`;
      img.setAttribute(FILLED, "");
    }
    return [];
  });
}

/** Takes the enlarged width off a picture that an export cannot show, so its box stays small. */
export function unfillPicture(img: HTMLImageElement): void {
  if (!img.hasAttribute(FILLED)) return;
  img.removeAttribute(FILLED);
  img.style.removeProperty("width");
  if (!img.getAttribute("style")) img.removeAttribute("style");
}
