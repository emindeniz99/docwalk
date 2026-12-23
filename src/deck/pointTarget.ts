/**
 * The place on a slide that an agent points at (decision 212), found in the
 * rendered deck from what the agent can read in the Markdown: a heading's
 * anchor, and the number of a diagram or code block under that heading.
 * Everything an agent sends is compared with the page and never written to
 * it or used to build a selector (rule 5).
 */
import type { AnchorIndex } from "../comments/anchors";
import { matchDiagramHosts, sourceNodeId } from "../comments/diagramNodes";
import { MIRROR_HEIGHT, MIRROR_WIDTH, quantize } from "../annotate/mirrorTypes";
import type { AgentPlace } from "../remote/types";
import { CLOBBER_PREFIX } from "../render/fragments";
import { slideAddress } from "./pages";

/** Slide px between the place and its box, so the line does not cross the letters. */
const PAD = 8;
/** Longest name read out for a place. */
const MAX_LABEL_CHARS = 200;

export type PlaceKind = "heading" | "diagram" | "node" | "code" | "line";
export interface PointTarget {
  kind: PlaceKind;
  /** The heading's or the node's text; empty for the others. */
  label: string;
  /** The slide that shows the place. */
  address: string;
  /** The box around it on the mirror's grid, two corners; null while its slide is not laid out. */
  corners: () => [number, number, number, number] | null;
}

const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"]
  .map((h) => `.docwalk-slide-body > ${h}`)
  .join(", ");

function textRect(node: Node): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(node);
  return range.getBoundingClientRect();
}

/** The `line`-th line of `pre` from 1 as a range, as the code focus view numbers them; null past the last. */
function lineRange(pre: HTMLElement, line: number): Range | null {
  const text = pre.textContent ?? "";
  let start = 0;
  for (let n = 1; n < line; n++) {
    const newline = text.indexOf("\n", start);
    if (newline < 0) return null;
    start = newline + 1;
  }
  // The newline that ends the block starts no line.
  if (line > 1 && start >= text.length) return null;
  const newline = text.indexOf("\n", start);
  const end = newline < 0 ? text.length : newline;
  const range = document.createRange();
  range.selectNodeContents(pre);
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  let at = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = (node as Text).data.length;
    if (!started && start <= at + length) {
      range.setStart(node, start - at);
      started = true;
    }
    if (started && end <= at + length) {
      range.setEnd(node, end - at);
      break;
    }
    at += length;
  }
  return range;
}

interface Found {
  kind: PlaceKind;
  el: Element;
  rect: () => DOMRect;
}

/** The heading's element and the code blocks under it, in document order, whatever the pagination. */
function underHeading(stage: HTMLElement, index: AnchorIndex, heading: string) {
  let element: HTMLElement | null = null;
  let current = "";
  const code: HTMLElement[] = [];
  for (const el of stage.querySelectorAll<HTMLElement>(`${HEADINGS}, .docwalk-slide-body pre`)) {
    if (el.tagName === "PRE") {
      if (current === heading && !el.closest(".docwalk-diagram")) code.push(el);
      continue;
    }
    // A "· continued" title and a raw HTML heading open nothing: the document's headings do.
    const slug = el.id.startsWith(CLOBBER_PREFIX) ? el.id.slice(CLOBBER_PREFIX.length) : "";
    if (!index.bySlug.has(slug)) continue;
    current = slug;
    if (slug === heading) element ??= el;
  }
  return { element, code };
}

function find(stage: HTMLElement, index: AnchorIndex, place: AgentPlace): Found | null {
  const { heading, diagram, node, code, line } = place;
  if (diagram !== undefined || node !== undefined) {
    if (code !== undefined || line !== undefined) return null;
    const host = matchDiagramHosts(stage, index).find(
      ({ target }) => target.heading === heading && target.diagram === (diagram ?? 1) - 1,
    )?.host;
    if (!host) return null;
    if (node === undefined) {
      return { kind: "diagram", el: host, rect: () => host.getBoundingClientRect() };
    }
    for (const g of host.querySelectorAll("svg g.node[id]")) {
      if (sourceNodeId(g) === node) {
        return { kind: "node", el: g, rect: () => g.getBoundingClientRect() };
      }
    }
    return null;
  }
  const under = underHeading(stage, index, heading);
  if (code !== undefined || line !== undefined) {
    const pre = under.code[(code ?? 1) - 1];
    if (!pre) return null;
    const whole = () => pre.getBoundingClientRect();
    if (line === undefined) return { kind: "code", el: pre, rect: whole };
    const range = lineRange(pre, line);
    if (!range) return null;
    // An empty line has no box of its own: the block is the closest thing to show.
    const rect = () => {
      const own = range.getBoundingClientRect();
      return own.width > 0 ? own : whole();
    };
    return { kind: "line", el: pre, rect };
  }
  const el = under.element;
  return el ? { kind: "heading", el, rect: () => textRect(el) } : null;
}

/** Where `place` is in the deck on `stage`; null when no slide shows it. */
export function pointTarget(
  stage: HTMLElement,
  index: AnchorIndex,
  place: AgentPlace,
): PointTarget | null {
  const found = find(stage, index, place);
  const page = found?.el.closest<HTMLElement>("section[data-docwalk-id]");
  if (!found || !page) return null;
  const named = found.kind === "heading" || found.kind === "node";
  return {
    kind: found.kind,
    label: named
      ? (found.el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_CHARS)
      : "",
    address: slideAddress(page),
    corners: () => {
      const box = stage.getBoundingClientRect();
      const rect = found.rect();
      if (box.width === 0 || box.height === 0 || rect.width === 0) return null;
      const padX = PAD / MIRROR_WIDTH;
      const padY = PAD / MIRROR_HEIGHT;
      return [
        quantize((rect.left - box.left) / box.width - padX),
        quantize((rect.top - box.top) / box.height - padY),
        quantize((rect.right - box.left) / box.width + padX),
        quantize((rect.bottom - box.top) / box.height + padY),
      ];
    },
  };
}
