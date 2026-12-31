import DOMPurify, { type Config } from "dompurify";
import { isBoardAddress } from "../annotate/board";
import { marksOverlay } from "../annotate/markSvg";
import { SHOWN_PICTURE } from "../deck/controller";
import { unmarkFocusTargets } from "../deck/focusTargets";
import { inTime, unfillPicture, unframeLoading } from "../deck/measure";
import { rewriteCssUrls } from "./cssText";
import { openHere } from "../render/externalLinks";
import { SOURCE_LINE_ATTR } from "../render/sourceLine";
import { m } from "../paraglide/messages.js";
import {
  FORBIDDEN_MATH_ELEMENTS,
  MATHML_NS,
  mathAttributeAllowed,
  mathClasses,
} from "../render/mathAllow";
import rawPageCss from "./page.css?raw";
import type { ExportOptions, ExportSlide } from "./types";

/** Whether an export may keep a reference to this (absolute) URL. */
type ResourcePolicy = (url: URL) => boolean;

/** Nothing outside the file: only `data:` URLs and local fragments survive. */
export const offline: ResourcePolicy = () => false;

/** Only the app's own origin (and `blob:` URLs it created). */
export const sameOrigin: ResourcePolicy = (url) => url.origin === location.origin;

/** Attributes whose value the browser fetches or follows. `href` on `<a>` is a link, handled apart. */
const URL_ATTRS = new Set([
  "src",
  "srcset",
  "href",
  "xlink:href",
  "poster",
  "background",
  "action",
  "formaction",
  "cite",
  "longdesc",
  "data-src",
  // A blocked image's remote URL (src/render/toHtml.ts); nothing loads it in an export.
  "data-docwalk-src",
]);

// A private instance: hooks on the shared DOMPurify would leak into the deck's sanitizer.
const purifier = DOMPurify(window);
let activePolicy: ResourcePolicy = offline;

purifier.addHook("afterSanitizeAttributes", (node) => {
  // A formula is the app's own MathML (decision 101). The profile below lets MathML through, so
  // this keeps to the lists the builder used: no `href`, `style`, `id` or handler on any of it.
  if (node.namespaceURI === MATHML_NS) {
    for (const { name, value } of Array.from(node.attributes)) {
      if (name === "class") {
        const kept = mathClasses(value, node.localName === "math").join(" ");
        if (kept) node.setAttribute(name, kept);
        else node.removeAttribute(name);
      } else if (!mathAttributeAllowed(name, value)) node.removeAttribute(name);
    }
    return;
  }
  // A copy: removing from the live NamedNodeMap while iterating it would skip attributes.
  for (const { name, value } of Array.from(node.attributes)) {
    const lower = name.toLowerCase();
    // Namespace declarations carry http URLs and mean nothing to the HTML parser.
    if (lower === "xmlns" || lower.startsWith("xmlns:")) {
      node.removeAttribute(name);
    } else if (lower === "style") {
      const rewritten = rewriteCssUrls(value, document.baseURI, activePolicy);
      if (rewritten !== value) node.setAttribute(name, rewritten);
    } else if (node.localName === "a" && lower === "href") {
      // A link is the document's own words; it fetches nothing until clicked.
      if (/^\s*(?:https?:|mailto:|#)/i.test(value)) node.setAttribute("rel", "noopener noreferrer");
      else node.removeAttribute(name);
    } else if (URL_ATTRS.has(lower) && !resourceAllowed(value, activePolicy)) {
      node.removeAttribute(name);
    }
  }
});

function resourceAllowed(value: string, policy: ResourcePolicy): boolean {
  const v = value.trim();
  if (v.startsWith("#")) return true;
  if (/^data:(?:image|font)\//i.test(v)) return true;
  if (v === "" || /^data:/i.test(v)) return false;
  try {
    return policy(new URL(v, document.baseURI));
  } catch {
    return false;
  }
}

const PURIFY_CONFIG: Config & { RETURN_DOM_FRAGMENT: true } = {
  RETURN_DOM_FRAGMENT: true,
  USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
  // Mermaid styles each diagram with one <style> inside its SVG.
  ADD_TAGS: ["style"],
  FORBID_TAGS: [
    ...FORBIDDEN_MATH_ELEMENTS,
    "script",
    "foreignObject",
    "image",
    "iframe",
    "object",
    "embed",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "link",
    "meta",
    "base",
  ],
};

// Pages are assembled in an inert document, so no image starts loading before it is checked.
const inert = document.implementation.createHTMLDocument("");

/**
 * Undo what the live deck added to a slide and what makes no sense on a
 * static page: reveal.js's inline styles and state, the diagram host's
 * button role (nothing opens it in an export), elements that are hidden
 * anyway, and image sources the policy does not allow. A blocked image
 * stays a blocked placeholder; its remote URL is not carried along.
 */
export function prepareSlide(el: HTMLElement, policy: ResourcePolicy): HTMLElement {
  for (const attr of ["style", "hidden", "aria-hidden", "inert"]) el.removeAttribute(attr);
  el.classList.remove("present", "past", "future");
  for (const hidden of el.querySelectorAll("[hidden]")) hidden.remove();
  // Code, tables and images open in the focus view on a slide; a static page has none (decision 87).
  unmarkFocusTargets(el);
  openHere(el);
  // Source lines are for docwalk-check (decision 261): a saved file has no use for them.
  for (const block of el.querySelectorAll(`[${SOURCE_LINE_ATTR}]`))
    block.removeAttribute(SOURCE_LINE_ATTR);
  for (const host of el.querySelectorAll<HTMLElement>(".docwalk-diagram")) {
    for (const attr of ["tabindex", "role", "aria-label", "data-source"])
      host.removeAttribute(attr);
  }
  // A blocked picture's placeholder words name its host, and only the app's CSS reads them.
  for (const frame of el.querySelectorAll("[data-docwalk-label]"))
    frame.removeAttribute("data-docwalk-label");
  for (const img of el.querySelectorAll("img")) {
    // The export waits for the image itself and says what did not come (decision 221).
    unframeLoading(img);
    img.removeAttribute("srcset");
    img.removeAttribute("data-docwalk-src");
    // Nothing loads a blocked image in an export, so it stops being a button.
    if (img.classList.contains("docwalk-blocked-image")) {
      for (const attr of ["role", "tabindex", "aria-label", "title"]) img.removeAttribute(attr);
    }
    // A lazy image outside the (zero-size) print frame would never load.
    img.removeAttribute("loading");
    const src = img.getAttribute("src");
    if (src !== null && !resourceAllowed(src, policy)) {
      img.removeAttribute("src");
      img.classList.add("docwalk-blocked-image");
    }
    if (!img.hasAttribute("src")) unfillPicture(img);
  }
  for (const style of el.querySelectorAll("style")) {
    style.textContent = rewriteCssUrls(style.textContent ?? "", document.baseURI, policy);
  }
  // A PDF outline built from headings lists each section once (decision 181): a "· continued"
  // title repeats its section's, and the hidden "Footnotes" label would be an entry on every
  // slide that cites one. Both still show; they are only no headings.
  for (const repeat of el.querySelectorAll(
    ".docwalk-part-title, [data-footnotes] > :is(h1, h2, h3, h4, h5, h6)",
  )) {
    repeat.setAttribute("role", "none");
  }
  return el;
}

/** A slide page's place among the exported slides, as the deck's counter gives it. */
export interface SlidePlace {
  current: number;
  total: number;
}

/**
 * Each page's place among the slides (decision 181). A whiteboard page is no
 * slide in the deck (decision 110), so it gets `null` and the total leaves it out.
 */
export function slidePlaces(slides: readonly ExportSlide[]): (SlidePlace | null)[] {
  const total = slides.filter((s) => !isBoardAddress(s.address)).length;
  let current = 0;
  return slides.map((s) => (isBoardAddress(s.address) ? null : { current: ++current, total }));
}

/**
 * One slide on its own page box, with its saved marks over it, prepared and
 * sanitized again (DOMPurify) for a document `doc`. A page with a `place`
 * is labelled with it, a whiteboard page with its title. With `footer`, a
 * slide page also prints its number, and the document title when the
 * options ask for it (decision 181); only printed pages have one.
 */
export function buildPage(
  doc: Document,
  slide: ExportSlide,
  place: SlidePlace | null,
  options: ExportOptions,
  policy: ResourcePolicy,
  { footer = false }: { footer?: boolean } = {},
): HTMLElement {
  const page = inert.createElement("article");
  page.className = "docwalk-export-page";
  page.setAttribute("aria-label", place ? m.export_page_label(place) : slide.title);
  page.style.width = `${options.size.width}px`;
  page.style.height = `${options.size.height}px`;
  const content = prepareSlide(slide.element, policy);
  // The policy has just taken its source: the file lacks a picture the deck shows.
  if (content.querySelector(`img[${SHOWN_PICTURE}]:not([src])`)) options.onLeftOut?.();
  page.append(content);
  if (footer && place) page.append(pageFooter(place, options));
  // Built from numbers (markSvg.ts) and sanitized with the page all the same.
  if (slide.marks?.length) page.append(marksOverlay(inert, slide.marks));
  return sanitized(doc, page, policy, "a slide");
}

/**
 * The line in a slide page's bottom padding: the document title when the
 * options ask for it, and `n / total` as the deck's counter writes it. The
 * title is set as text. Screen readers skip it: the page's label says the
 * same, and the document title is the file's own.
 */
function pageFooter({ current, total }: SlidePlace, options: ExportOptions): HTMLElement {
  const footer = inert.createElement("footer");
  footer.className = "docwalk-export-footer";
  footer.setAttribute("aria-hidden", "true");
  if (options.footer && options.title) {
    const title = inert.createElement("span");
    title.className = "docwalk-export-title";
    title.dir = "auto";
    title.textContent = options.title;
    footer.append(title);
  }
  const number = inert.createElement("span");
  number.className = "docwalk-export-number";
  number.textContent = `${current} / ${total}`;
  footer.append(number);
  return footer;
}

/** `el` sanitized with DOMPurify under `policy` and imported into `doc`. */
function sanitized(doc: Document, el: HTMLElement, policy: ResourcePolicy, what: string) {
  activePolicy = policy;
  let clean: DocumentFragment | null;
  try {
    clean = purifier.sanitize(el, PURIFY_CONFIG);
  } finally {
    activePolicy = offline;
  }
  // Null when DOMPurify built nothing (src/deck/purify.ts): the export fails, not the page.
  const result = clean?.firstElementChild;
  if (!(result instanceof Element)) throw new Error(`docwalk: ${what} was empty after sanitizing`);
  return doc.importNode(result, true) as HTMLElement;
}

/**
 * A section's speaker notes (decision 114) on a block as wide as a slide:
 * the slide's title, then one paragraph per comment. The strings are set as
 * `textContent`, so Markdown and HTML in a note print as typed, and the block
 * is sanitized like a slide page. Its height grows with its text and print
 * breaks it across pages (`page.css`), so a long note loses nothing.
 */
export function buildNotes(
  doc: Document,
  slide: ExportSlide,
  options: ExportOptions,
  policy: ResourcePolicy,
): HTMLElement {
  const block = inert.createElement("section");
  block.className = "docwalk-export-notes";
  block.setAttribute("aria-label", m.export_notes_label({ title: slide.title }));
  block.style.width = `${options.size.width}px`;
  const heading = inert.createElement("h2");
  heading.dir = "auto";
  heading.textContent = slide.title;
  // The slide before it carries the section's heading; a PDF outline lists it once (decision 181).
  heading.setAttribute("role", "none");
  block.append(heading);
  for (const note of slide.notes ?? []) {
    const paragraph = inert.createElement("p");
    paragraph.textContent = note;
    block.append(paragraph);
  }
  return sanitized(doc, block, policy, "a notes page");
}

/**
 * The deck's cover page: the first page of the document title's section. It
 * shows the title whole, so it prints no footer; it still counts as slide 1,
 * as the deck's counter counts it (decisions 181, 188 and 195).
 */
export function isCoverPage(slide: ExportSlide): boolean {
  const { kind, page = "1" } = slide.element.dataset;
  return kind === "cover" && page === "1";
}

/**
 * Every slide, in order, inside `<main class="docwalk-export">`, each slide
 * page but the cover with its footer (decision 181). With `withNotes`, a slide that carries
 * notes is followed by its notes block; without it, notes are ignored (the
 * HTML file passes false, decision 114).
 */
export function buildPages(
  doc: Document,
  options: ExportOptions,
  policy: ResourcePolicy,
  { withNotes = false }: { withNotes?: boolean } = {},
): HTMLElement {
  const main = doc.createElement("main");
  main.className = "docwalk-export";
  const places = slidePlaces(options.slides);
  options.slides.forEach((slide, i) => {
    const footer = !isCoverPage(slide);
    main.append(buildPage(doc, slide, places[i] ?? null, options, policy, { footer }));
    if (withNotes && slide.notes?.length) main.append(buildNotes(doc, slide, options, policy));
  });
  return main;
}

/** Layout CSS for a standalone export document: the page size first, then `page.css`. */
export function pageCss(size: ExportOptions["size"]): string {
  return `@page { size: ${size.width}px ${size.height}px; margin: 0; }\n${rawPageCss}`;
}

/** Build the `<head>` shared by the print view and the HTML file. */
export function writeHead(doc: Document, title: string, css: string, csp?: string): void {
  const head = doc.head;
  head.replaceChildren();
  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  head.append(charset);
  if (csp) {
    const policy = doc.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = csp;
    head.append(policy);
  }
  const referrer = doc.createElement("meta");
  referrer.name = "referrer";
  referrer.content = "no-referrer";
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  const titleEl = doc.createElement("title");
  titleEl.textContent = title;
  const style = doc.createElement("style");
  style.textContent = css;
  head.append(referrer, viewport, titleEl, style);
  doc.documentElement.lang = document.documentElement.lang || "en";
  // The slide is white in both themes; pin the light semantic colours (links) to match.
  doc.documentElement.dataset["theme"] = "light";
}

/**
 * Waits until the images in `root` can be printed or captured. One that does
 * not come in time, or that the deck shows and that fails here, becomes a
 * placeholder with its alt text, as a blocked image is, and the answer is
 * false (decision 221).
 */
export async function imagesReady(root: HTMLElement): Promise<boolean> {
  const came = await Promise.all(
    [...root.querySelectorAll("img")].map(async (img) => {
      const ended = await inTime(img.decode());
      // A broken picture that the deck shows as broken too is not missing.
      const failed =
        img.hasAttribute(SHOWN_PICTURE) && img.hasAttribute("src") && img.naturalWidth === 0;
      if (ended && !failed) return true;
      img.removeAttribute("src");
      unfillPicture(img);
      img.classList.add("docwalk-blocked-image");
      return false;
    }),
  );
  return !came.includes(false);
}
