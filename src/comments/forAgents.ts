/**
 * Comments as an agent in the room sees them (decision 212): which ones and
 * how much of each leaves the browser, and which places a proposed comment
 * may attach to. No DOM and no React, like `anchors.ts`.
 */
import type { AgentComment, AgentError, AgentPlace } from "../remote/types";
import {
  currentAnchor,
  currentKey,
  diagramKey,
  resolveAnchor,
  type AnchorIndex,
  type DiagramNodes,
} from "./anchors";
import { cutQuote } from "./quotes";
import { MAX_HEADING_CHARS, MAX_NODE_CHARS, type Anchor, type DocComment } from "./types";

/** What the shell hands to the presenter's side of the room. */
export interface AgentComments {
  /** The key the document's comments are stored under; null while they load, or when it has none. */
  key: string | null;
  /**
   * Changes whenever another document opens, never on an edit (`openedId`). A consent
   * goes by this one: two files of one name share a key.
   */
  document: number;
  index: AnchorIndex;
  list: () => AgentComment[];
  /** Holds a comment an agent proposes; null when it waits for the presenter now. */
  propose: (place: AgentPlace, text: string, name: string) => AgentError | null;
}

/**
 * Cut to the room's limits, which the document does not have: one place over them would
 * lose the agent the whole answer. The words are other people's text, as the comment is (208).
 */
function placeOf(anchor: Anchor): AgentPlace {
  return anchor.kind === "heading"
    ? {
        heading: anchor.slug.slice(0, MAX_HEADING_CHARS),
        ...(anchor.quote ? { quote: cutQuote(anchor.quote.text) } : {}),
      }
    : {
        heading: anchor.heading.slice(0, MAX_HEADING_CHARS),
        diagram: anchor.diagram + 1,
        node: anchor.node.slice(0, MAX_NODE_CHARS),
      };
}

/**
 * The open comments in the panel's order, orphaned ones last. Only the text
 * and the place: names, times, ids, resolved comments and tombstones stay in
 * the browser.
 */
export function commentsForAgent(
  comments: readonly DocComment[],
  index: AnchorIndex,
  nodes: DiagramNodes,
): AgentComment[] {
  return comments
    .filter((c) => !c.resolved)
    .map((c) => {
      const where = resolveAnchor(c.anchor, index, nodes);
      const orphaned = where.status === "orphaned";
      return {
        order: orphaned ? Number.POSITIVE_INFINITY : where.order,
        key: currentKey(c.anchor, index),
        created: c.created,
        comment: {
          place: placeOf(currentAnchor(c.anchor, index) ?? c.anchor),
          orphaned,
          text: c.text,
        },
      };
    })
    .toSorted(
      (a, b) =>
        (a.order === b.order ? 0 : a.order - b.order) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) ||
        a.created - b.created,
    )
    .map((c) => c.comment);
}

/**
 * The anchor for a place an agent names, or null when a comment cannot
 * attach there: only the headings and the rendered diagram nodes that the
 * panel's own list offers. A node without a diagram number is on the first.
 */
export function anchorFor(
  place: AgentPlace,
  index: AnchorIndex,
  nodes: DiagramNodes,
): Anchor | null {
  const { heading, diagram, node, code, line } = place;
  if (code !== undefined || line !== undefined) return null;
  if (node === undefined) {
    return diagram === undefined && index.bySlug.has(heading)
      ? { kind: "heading", slug: heading }
      : null;
  }
  const at = (diagram ?? 1) - 1;
  const target = index.diagrams.find((d) => d.heading === heading && d.diagram === at);
  if (!target || !nodes.get(diagramKey(heading, at))?.some((n) => n.id === node)) return null;
  return { kind: "node", heading, diagram: at, node, sig: target.sig };
}
