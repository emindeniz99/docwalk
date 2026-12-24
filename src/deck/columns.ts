import { OVERFLOW_TOLERANCE_PX, sizeDiagram } from "./measure";

/**
 * Text beside a diagram (decision 203). One column holds a diagram to 60% of
 * the slide's height, so a tall one shrinks at the left edge or moves to a
 * "· continued" page while the right half of the slide stays empty. A page
 * that holds its opening headings, one drawn diagram and nothing else but
 * text can show the two side by side instead. The columns are a CSS grid on
 * the body: no block moves and none gets a wrapper, so the reading order and
 * the Tab order stay the document's.
 */
export interface Columns {
  /** The diagram's side: the start when it opens the page, the end when text does. */
  side: "start" | "end";
  scale: number;
}

/** The most of the body's width a diagram takes. At 60% the text beside it has about 30 characters a line. */
const WIDTH_SHARE = 0.5;

const HEADING = "h1, h2, h3, h4, h5, h6";
const DIAGRAM = "figure.docwalk-diagram[data-natural-width]:not(.docwalk-diagram-error)";
/** Mermaid draws these to the width of the window or the screen, so two screens would lay the page out differently. */
const WINDOW_SIZED = 'svg:is([aria-roledescription="gantt"], [aria-roledescription="c4"])';
const TEXT = "p, ul, ol, blockquote, .markdown-alert, [data-footnotes]";
/** What text must not hold: these keep the slide's full width, and an image has no size until it loads. */
const NOT_TEXT = "pre, table, img, details, .docwalk-diagram, .docwalk-math-display";

const isDiagram = (block: Element) =>
  block.matches(DIAGRAM) && !block.querySelector(`:scope > ${WINDOW_SIZED}`);

/** The side the diagram among `blocks` takes, or `null` when they do not qualify. */
function sideOf(blocks: Element[]): Columns["side"] | null {
  const content = blocks.slice(titlesOf(blocks));
  const text = content.filter((b) => !isDiagram(b));
  if (content.length - text.length !== 1) return null;
  // An `<a name>` or an empty paragraph is nothing to stand beside: the diagram would keep one half empty.
  if (!text.some((b) => b.textContent?.trim())) return null;
  if (!text.every((b) => b.matches(TEXT) && !b.matches(NOT_TEXT))) return null;
  if (blocks.some((b) => !isDiagram(b) && b.querySelector(NOT_TEXT))) return null;
  return isDiagram(content[0] as Element) ? "start" : "end";
}

/** How many headings open the page; they span both columns. */
function titlesOf(blocks: Element[]): number {
  const first = blocks.findIndex((b) => !b.matches(HEADING));
  return first < 0 ? blocks.length : first;
}

/** Sets the blocks in `body`, which `tryColumns` accepted, side by side. */
export function showColumns(body: HTMLElement, { side, scale }: Columns): void {
  const blocks = [...body.children] as HTMLElement[];
  body.dataset["columns"] = side;
  body.style.setProperty("--titles", String(titlesOf(blocks)));
  // Every block has a row of its own but the diagram, which spans the text's rows.
  body.style.setProperty("--rows", String(blocks.length - 1));
  sizeDiagram(blocks.find(isDiagram) as HTMLElement, scale);
}

/**
 * The columns for `blocks` when all of them fit side by side with the diagram
 * at least `gain` times as large as in one column, else `null`. `lay` puts the
 * blocks in the probe's `body`, and `fits` checks it, with the "too small"
 * note in place when the diagram needs one. Leaves the body as one column.
 */
export function tryColumns(
  body: HTMLElement,
  blocks: Element[],
  gain: number,
  lay: (blocks: Element[]) => void,
  fits: (body: HTMLElement) => boolean,
): Columns | null {
  const side = sideOf(blocks);
  if (!side) return null;
  const { naturalWidth, scale: was } = (blocks.find(isDiagram) as HTMLElement).dataset;
  const least = Number(was) * gain;
  // The width rules out a wide diagram before anything is laid out (decision 43).
  let scale = Math.min(1, (body.offsetWidth * WIDTH_SHARE) / Number(naturalWidth));
  if (scale < least) return null;

  lay(blocks);
  // The body now also holds the footnotes the blocks cite, and one can hold code.
  if (!sideOf([...body.children])) return null;
  showColumns(body, { side, scale });
  // Content may break a word at the end of its line (content.css). A column that would have to
  // break one is too narrow: the whole width may show it in one piece.
  body.style.overflowWrap = "normal";
  const figure = [...body.children].find(isDiagram) as HTMLElement;
  // The height is read in the grid, where the margins of an H2 and an H3 add up.
  scale = fillHeight(body, figure, scale, least, fits);
  const ok = scale >= least && fits(body) && !spills(body);

  delete body.dataset["columns"];
  body.style.removeProperty("overflow-wrap");
  body.style.removeProperty("--titles");
  body.style.removeProperty("--rows");
  sizeDiagram(figure, Number(was));
  return ok ? { side, scale } : null;
}

/**
 * Sizes `figure` to fill the height below its top, at `scale` at most, and
 * returns the scale; it stops early below `least`. The probe may still show the
 * note of the page as it was, which takes its height from the body: `fits`
 * first hides it for a diagram this scale would make readable, and the second
 * pass brings it back, and measures with it, when the height leaves the diagram
 * too small after all.
 */
function fillHeight(
  body: HTMLElement,
  figure: HTMLElement,
  scale: number,
  least: number,
  fits: (body: HTMLElement) => boolean,
): number {
  for (let pass = 0; pass < 2 && scale >= least; pass++) {
    sizeDiagram(figure, scale);
    fits(body);
    const top = figure.getBoundingClientRect().top - body.getBoundingClientRect().top;
    const room = body.clientHeight - top - parseFloat(getComputedStyle(figure).marginBottom);
    scale = Math.min(scale, room / Number(figure.dataset["naturalHeight"]));
  }
  sizeDiagram(figure, scale);
  return scale;
}

/** The size of Mermaid's labels at scale 1. */
const LABEL_PX = 16;

/** Sizes the diagram that ends the page in `body`, which `tryGrowth` accepted, and marks the page. */
export function showGrown(body: HTMLElement, scale: number): void {
  body.dataset["grown"] = "";
  sizeDiagram(body.lastElementChild as HTMLElement, scale);
}

/**
 * The scale at which the diagram that ends `blocks` fills the page's free
 * height (decision 214), when that makes it at least `gain` times as large, else
 * `null`. Only headings and text stand above it, so everything keeps its place.
 * Its labels stop at the size of the slide's text. Takes what `tryColumns`
 * takes, and leaves the body as it found it.
 */
export function tryGrowth(
  body: HTMLElement,
  blocks: Element[],
  gain: number,
  lay: (blocks: Element[]) => void,
  fits: (body: HTMLElement) => boolean,
): number | null {
  const last = blocks.at(-1) as HTMLElement | undefined;
  if (!last || !isDiagram(last)) return null;
  const above = blocks.slice(0, -1);
  if (!above.every((b) => b.matches(HEADING) || b.matches(TEXT))) return null;
  if (above.some((b) => b.matches(NOT_TEXT) || b.querySelector(NOT_TEXT))) return null;
  const was = Number(last.dataset["scale"]);
  const least = was * gain;
  const largest = parseFloat(getComputedStyle(body).fontSize) / LABEL_PX;
  const widest = Math.min(largest, body.offsetWidth / Number(last.dataset["naturalWidth"]));
  // Most diagrams are too wide, and nothing is laid out for them (decision 43).
  if (widest < least) return null;

  lay(blocks);
  // The footnotes the blocks cite would move down.
  const figure = body.lastElementChild as HTMLElement;
  if (!isDiagram(figure)) return null;
  const scale = fillHeight(body, figure, widest, least, fits);
  const ok = scale >= least && fits(body);
  sizeDiagram(figure, was);
  return ok ? scale : null;
}

/** Whether a word wider than its column runs over the diagram: the body check sees only its own edges. */
function spills(body: HTMLElement): boolean {
  return [...body.children].some((b) => b.scrollWidth - b.clientWidth > OVERFLOW_TOLERANCE_PX);
}
