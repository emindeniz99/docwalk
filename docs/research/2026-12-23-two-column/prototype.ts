/**
 * Prototype for decision 203, not production code: `run.mjs` serves
 * src/deck/paginate.ts with three hooks patched in, and they call this module.
 * With `options.on` false, pagination is today's.
 */
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../../../src/styles.css";
import "./prototype.css";
import { fitDiagrams, releaseImageSizes, settled, slideBodySize } from "../../../src/deck/measure";
import { renderDiagrams } from "../../../src/deck/mermaid";
import { flagPages, SLIDE_SIZE, slideAddress } from "../../../src/deck/pages";
import { paginateSlide } from "../../../src/deck/paginate";
import { buildSlides } from "../../../src/deck/slides";
import { m } from "../../../src/paraglide/messages.js";
import { highlightCode } from "../../../src/render/highlight";
import { renderMath } from "../../../src/render/math";
import { parseMarkdown, sectionize } from "../../../src/sectioning/sectionize";

interface Options {
  on: boolean;
  /** The most of the body's width the diagram may take. */
  share: number;
  /** How much larger the diagram must get when no page is saved. */
  gain: number;
}

interface Columns {
  lead: number;
  rest: number;
  visual: "first" | "last";
  width: number;
  scale: number;
}

type Fits = (body: HTMLElement) => boolean;
type Lay = (blocks: Element[]) => void;

/** The figure's 8 px margins, which do not collapse in a grid. */
const FIGURE_MARGIN = 16;
/** As in src/deck/measure.ts. */
const READABLE_SCALE = 0.65;
const options: Options = { on: false, share: 0.5, gain: 1.2 };
let skipped: string[] = [];
let tries = 0;

const isHeading = (b: Element) => /^H[1-6]$/.test(b.tagName);
const isDiagram = (b: Element) =>
  b.matches("figure.docwalk-diagram:not(.docwalk-diagram-error)[data-natural-width]");
const HEAVY = "pre, table, img, .docwalk-diagram, .docwalk-math-display, details";

const plain = (b: Element) =>
  b.matches("p, ul, ol, blockquote, .markdown-alert, [data-footnotes]") &&
  !b.matches(HEAVY) &&
  !b.querySelector(HEAVY);

/** The one diagram and its text, or why the blocks do not qualify. */
function shape(blocks: Element[]): { lead: number; at: number; rest: number } | string {
  const diagrams = blocks.filter(isDiagram);
  if (diagrams.length !== 1) return diagrams.length === 0 ? "no diagram" : "several diagrams";
  const at = blocks.indexOf(diagrams[0] as Element);
  let lead = 0;
  while (lead < blocks.length && isHeading(blocks[lead] as Element)) lead++;
  const rest = blocks.filter((b, i) => i >= lead && i !== at);
  if (rest.length === 0) return "diagram alone";
  if (rest.some(isHeading)) return "sub-heading beside it";
  if (!rest.every(plain)) return "code, table, math or another block";
  return { lead, at, rest: rest.length };
}

function sizeDiagram(figure: Element, scale: number): void {
  const host = figure as HTMLElement;
  const svg = host.querySelector("svg") as SVGSVGElement;
  svg.style.width = `${Math.floor(Number(host.dataset["naturalWidth"]) * scale)}px`;
  svg.style.height = `${Math.floor(Number(host.dataset["naturalHeight"]) * scale)}px`;
  host.dataset["scale"] = scale.toFixed(3);
}

function show(body: HTMLElement, c: Columns): void {
  body.dataset["columns"] = c.visual;
  body.style.setProperty("--lead", String(c.lead));
  body.style.setProperty("--rows", String(c.lead + c.rest));
  body.style.setProperty("--visual", `${c.width}px`);
  const visual = [...body.children].find(isDiagram) as HTMLElement;
  visual.dataset["visual"] = "";
  sizeDiagram(visual, c.scale);
}

/** Leaves the probe as one column, with the diagram at the size it had. */
function hide(body: HTMLElement, scale: number): void {
  delete body.dataset["columns"];
  body.removeAttribute("style");
  const visual = body.querySelector<HTMLElement>(":scope > [data-visual]");
  if (!visual) return;
  delete visual.dataset["visual"];
  sizeDiagram(visual, scale);
}

/** The columns `blocks` would take, or `null` when they do not fit side by side. */
function tryColumns(
  body: HTMLElement,
  blocks: Element[],
  lay: Lay,
  fits: Fits,
): (Columns & { was: number }) | null {
  const s = shape(blocks);
  if (typeof s === "string") {
    skipped.push(s);
    return null;
  }
  const visual = blocks[s.at] as HTMLElement;
  const w = Number(visual.dataset["naturalWidth"]);
  const h = Number(visual.dataset["naturalHeight"]);
  const was = Number(visual.dataset["scale"]);
  // Never smaller than one column shows it. The width alone rules out a wide
  // diagram, before anything is laid out.
  const widest = Math.min(1, (body.clientWidth * options.share) / w);
  if (widest < was) {
    skipped.push("diagram would shrink");
    return null;
  }
  tries++;
  lay(blocks);
  const columns: Columns = {
    lead: s.lead,
    rest: s.rest,
    visual: s.at === s.lead ? "first" : "last",
    width: 0,
    scale: was,
  };
  // Titles span both columns, so their height does not depend on the split.
  // Read it in the grid: there the margins of an H2 and an H3 do not collapse.
  show(body, columns);
  const title = s.lead > 0 ? (body.children[s.lead - 1] as HTMLElement) : null;
  const top = title
    ? title.getBoundingClientRect().bottom -
      body.getBoundingClientRect().top +
      parseFloat(getComputedStyle(title).marginBottom)
    : 0;
  // The probe may still show one column's "too small" note, which takes its
  // height from the body: measure without it, and with it only when the
  // diagram stays too small side by side.
  const note = body.parentElement?.querySelector<HTMLElement>(":scope > .docwalk-overflow");
  const fit = () => {
    const room = body.clientHeight - top - FIGURE_MARGIN;
    return Math.min(widest, room / h);
  };
  if (note) note.hidden = true;
  let scale = fit();
  if (note && scale < READABLE_SCALE) {
    note.hidden = false;
    note.textContent = m.deck_too_small({ count: 1 });
    scale = fit();
  }
  if (scale < was) {
    hide(body, was);
    skipped.push("diagram would shrink");
    return null;
  }
  Object.assign(columns, { width: Math.floor(w * scale), scale });
  show(body, columns);
  const ok = fits(body);
  hide(body, was);
  if (!ok) skipped.push("text taller than its column");
  return ok ? { ...columns, was } : null;
}

const worth = (c: { scale: number; was: number } | null): c is Columns & { was: number } => {
  if (!c) return false;
  if (c.scale >= c.was * options.gain) return true;
  skipped.push("no page saved, diagram not much larger");
  return false;
};

Object.assign(globalThis, {
  docwalkColumns: {
    /** A slide that fits one page: columns only for a larger diagram. */
    fitting(slide: HTMLElement, body: HTMLElement, fits: Fits): HTMLElement {
      if (!options.on) return slide;
      const c = tryColumns(body, [...body.children], () => undefined, fits);
      if (!worth(c)) return slide;
      const page = slide.cloneNode(true) as HTMLElement;
      show(page.querySelector(".docwalk-slide-body") as HTMLElement, c);
      return page;
    },
    /** One sub-heading group: all of it side by side when that saves its later pages, else page by page. */
    group(
      group: Element[],
      pages: Element[][],
      body: HTMLElement,
      lay: Lay,
      fits: Fits,
    ): { blocks: Element[]; columns: Columns | null }[] {
      if (options.on && pages.length > 1) {
        const c = tryColumns(body, group, lay, fits);
        if (c) return [{ blocks: group, columns: c }];
      }
      return pages.map((blocks) => {
        const c = options.on ? tryColumns(body, blocks, lay, fits) : null;
        return { blocks, columns: worth(c) ? c : null };
      });
    },
    show,
    on(value: boolean): void {
      options.on = value;
    },
  },
});

let slides: HTMLElement[] = [];

const bodyOf = (page: HTMLElement) => page.querySelector(".docwalk-slide-body") as HTMLElement;

/** Builds a document's slides as Deck.tsx does, up to pagination. */
export async function build(markdown: string): Promise<number> {
  slides = buildSlides(sectionize(parseMarkdown(markdown)));
  const host = document.createElement("div");
  host.hidden = true;
  host.append(...slides);
  document.body.replaceChildren(host);
  await Promise.all([highlightCode(host), renderMath(host), renderDiagrams(host)]);
  fitDiagrams(host, slideBodySize(SLIDE_SIZE));
  await settled(host);
  return slides.length;
}

export interface PageReport {
  address: string;
  columns: boolean;
  /** The scale of the page's only diagram, if it holds exactly one. */
  scale: number | null;
  /** The scale it could have by growing into the page's free height, in one column. */
  grown: number | null;
  flagged: string;
}

let pages: HTMLElement[] = [];

/**
 * Paginates one slide with a clean note. `flagPages` writes on the slide
 * itself when it fits one page, and the deck paginates a slide only once.
 */
function paginateAgain(slide: HTMLElement): HTMLElement[] {
  const note = slide.querySelector<HTMLElement>(".docwalk-overflow");
  if (note) {
    note.hidden = true;
    note.textContent = "";
    delete note.dataset["kinds"];
  }
  return paginateSlide(slide, { size: SLIDE_SIZE });
}

const paginate = () => slides.flatMap(paginateAgain);

/** Free height under the last block of a page, laid out at the slide's size. */
function freeHeight(page: HTMLElement): number {
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:-99999px;top:0;width:${SLIDE_SIZE.width}px;height:${SLIDE_SIZE.height}px`;
  const copy = page.cloneNode(true) as HTMLElement;
  box.append(copy);
  document.body.append(box);
  copy.querySelector<HTMLElement>(".docwalk-overflow")?.remove();
  const body = bodyOf(copy);
  const last = body.lastElementChild;
  const used = last
    ? last.getBoundingClientRect().bottom -
      body.getBoundingClientRect().top +
      parseFloat(getComputedStyle(last).marginBottom)
    : 0;
  const free = body.clientHeight - used;
  box.remove();
  return free;
}

/** Paginates the built document under `set` and reports every page. */
export function run(set: Partial<Options>): {
  pages: PageReport[];
  skipped: string[];
  tries: number;
} {
  Object.assign(options, set);
  skipped = [];
  tries = 0;
  pages = paginate();
  flagPages(pages, SLIDE_SIZE);
  return {
    skipped,
    tries,
    pages: pages.map((page) => {
      const body = bodyOf(page);
      const hosts = [...body.querySelectorAll<HTMLElement>("figure.docwalk-diagram")];
      const host = hosts.length === 1 ? hosts[0] : undefined;
      const scale = host?.dataset["scale"] ? Number(host.dataset["scale"]) : null;
      const w = Number(host?.dataset["naturalWidth"]);
      const h = Number(host?.dataset["naturalHeight"]);
      const columns = Boolean(body.dataset["columns"]);
      return {
        address: slideAddress(page),
        columns,
        scale,
        grown:
          scale === null || columns
            ? null
            : Number(
                Math.max(scale, Math.min(1, 1152 / w, (h * scale + freeHeight(page)) / h)).toFixed(
                  3,
                ),
              ),
        flagged: page.querySelector<HTMLElement>(".docwalk-overflow")?.dataset["kinds"] ?? "",
      };
    }),
  };
}

/** Pagination and the overflow notes, timed on the slides `build` made. */
export function time(set: Partial<Options>): number {
  Object.assign(options, set);
  const start = performance.now();
  flagPages(paginate(), SLIDE_SIZE);
  return performance.now() - start;
}

/** Shows page `address` of the last `run` alone, at the slide's size. */
export function stage(address: string): boolean {
  const page = pages.find((p) => slideAddress(p) === address);
  document.body.replaceChildren();
  if (!page) return false;
  releaseImageSizes([page]);
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;inset:0 auto auto 0;width:${SLIDE_SIZE.width}px;height:${SLIDE_SIZE.height}px`;
  box.append(page.cloneNode(true));
  document.body.append(box);
  return true;
}

/** A slide from `markdown`, each ```mermaid block replaced by a figure of the size its text names. */
function fakeSlide(markdown: string): HTMLElement {
  const [slide] = buildSlides(sectionize(parseMarkdown(markdown), 2));
  for (const code of (slide as HTMLElement).querySelectorAll("code.language-mermaid")) {
    const [w, h] = (code.textContent ?? "").trim().split("x");
    const figure = document.createElement("figure");
    figure.className = "docwalk-diagram";
    figure.dataset["naturalWidth"] = w;
    figure.dataset["naturalHeight"] = h;
    figure.innerHTML = `<svg viewBox="0 0 ${w} ${h}"></svg>`;
    code.parentElement?.replaceWith(figure);
  }
  fitDiagrams(slide as HTMLElement, slideBodySize(SLIDE_SIZE));
  return slide as HTMLElement;
}

/** The properties of decision 203 on `runs` random slides; every failure is returned. */
export function check(runs: number): { columns: number; saved: number; failures: string[] } {
  let seed = 1;
  // xorshift32: the low bits of an LCG repeat.
  const int = (min: number, max: number) => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return min + ((seed >>> 0) % (max - min + 1));
  };
  const result = { columns: 0, saved: 0, failures: [] as string[] };
  for (let r = 0; r < runs; r++) {
    let t = 0;
    const words = (n: number) => `t${t++} ${"word ".repeat(n)}`.trim();
    const parts = ["## Slide"];
    for (let i = int(1, 5); i > 0; i--) {
      const kind = int(0, 9);
      if (kind < 4) parts.push(words(int(1, 60)));
      else if (kind < 6)
        parts.push(Array.from({ length: int(1, 9) }, () => `- ${words(int(1, 20))}`).join("\n"));
      else if (kind === 6) parts.push(`### ${words(1)}`, words(8));
      else if (kind === 7) parts.push(`| a |\n|---|\n| ${words(1)} |`);
      else parts.push(`${words(5)}[^n]`);
    }
    const at = int(1, parts.length);
    parts.splice(at, 0, `\`\`\`mermaid\n${int(80, 1600)}x${int(80, 1600)}\n\`\`\``);
    const md = `${parts.join("\n\n")}\n\n[^n]: A note.\n`;
    const slide = fakeSlide(md);
    const report = (on: boolean) => {
      options.on = on;
      const list = paginateAgain(slide);
      const flags = flagPages(list, SLIDE_SIZE);
      const order = list
        .flatMap((p) => [...bodyOf(p).querySelectorAll("p, li, h3, td, figure")])
        .map((e) => (e.tagName === "FIGURE" ? "figure" : /^t\d+/.exec(e.textContent ?? "")?.[0]))
        .filter(Boolean)
        .join(" ");
      const scale = Number(
        list.map((p) => p.querySelector<HTMLElement>("figure")).find(Boolean)?.dataset["scale"],
      );
      return { list, order, scale, overflows: flags.filter((f) => f.overflows).length };
    };
    const one = report(false);
    const two = report(true);
    const columns = two.list.filter((p) => bodyOf(p).dataset["columns"]);
    result.columns += columns.length;
    result.saved += one.list.length - two.list.length;
    const fail = (why: string) => result.failures.push(`${why}: ${JSON.stringify(md)}`);
    if (one.order !== two.order) fail("content lost, repeated or moved");
    if (two.list.length > one.list.length) fail("more pages");
    if (two.scale < one.scale) fail("smaller diagram");
    if (two.overflows > one.overflows) fail("new overflow");
  }
  options.on = false;
  return result;
}
