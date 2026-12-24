/**
 * Comments (decision 55). A comment points at something in the document
 * that survives edits and re-pagination: a heading's GitHub anchor, or a
 * node of a Mermaid diagram. Never at a slide index (rule 7) and never at a
 * character offset, which the first edit above it would break.
 *
 * Comments live in this browser (IndexedDB, keyed by document identity),
 * travel inside a share link and export as a `<name>.comments.json`
 * sidecar. The Markdown is never written to (rule 1).
 */

/**
 * What a comment is about.
 * - `heading`: the heading whose GitHub anchor is `slug`. With `quote`
 *   (decision 208) the comment is about those words in the text under it; a
 *   build without that field reads a comment on the heading.
 * - `node`: node `node` (the id written in the Mermaid source, such as
 *   `api_gw` in `api_gw[API gateway]`) of the `diagram`-th Mermaid block
 *   (0-based) under the heading `heading`; `heading` is `""` for diagrams
 *   that come before the first heading. `sig` (decision 96) is a hash of
 *   that diagram's source when the comment was written, so the comment can
 *   follow the diagram when it moves.
 */
export type Anchor =
  | { kind: "heading"; slug: string; quote?: Quote | undefined }
  | { kind: "node"; heading: string; diagram: number; node: string; sig?: string | undefined };

/**
 * Words selected in the rendered text under a heading (decision 208): the words
 * with whitespace collapsed, and the text right before and after them. A side
 * under `MIN_CONTEXT_CHARS` long reached the edge of that text.
 */
export interface Quote {
  text: string;
  before: string;
  after: string;
  /**
   * Set when the words stood at several places in that text: which side named this one without
   * the other. The rest names a copy as well, so it is no reason to find the words there.
   */
  repeated?: Repeated | undefined;
}

export const REPEATED = ["before", "after", "either", "neither"] as const;
export type Repeated = (typeof REPEATED)[number];

export interface DocComment {
  id: string;
  anchor: Anchor;
  /** Plain text, shown as text: never parsed as Markdown or HTML. */
  text: string;
  /** The writer's display name (decision 97). Plain text, never trusted as an identity. */
  author?: string | undefined;
  /** Milliseconds since the epoch. */
  created: number;
  updated: number;
  /**
   * When the text last changed (decisions 171 and 185), never after `updated`.
   * Absent on a comment never edited or resolved here, and on every comment an
   * older build wrote; the panel keeps the old "edited" rule for those.
   */
  edited?: number | undefined;
  resolved: boolean;
}

/**
 * A deleted comment's id and the time it was deleted, no text (decision 95).
 * It stops an older link, sidecar or tab from bringing the comment back.
 */
export interface Tombstone {
  id: string;
  deleted: number;
}

/**
 * A text the reader refused for one of their comments (decision 200): the
 * comment's id and a hash of the offered text, never the text. Kept in this
 * browser's record only, never in a link or a sidecar.
 */
export interface Refusal {
  id: string;
  sig: string;
}

/** The comments of one document with the deletions that go with them. */
export interface CommentSet {
  comments: DocComment[];
  deleted: Tombstone[];
}

/** Longest comment, in UTF-16 code units: a long review note, not a document. */
export const MAX_COMMENT_CHARS = 4000;
/** Longest heading and node id an anchor keeps. */
export const MAX_HEADING_CHARS = 512;
export const MAX_NODE_CHARS = 200;
/** Longest quote, in UTF-16 code units: a sentence or two (decision 208). A longer selection is cut. */
export const MAX_QUOTE_CHARS = 300;
/** How much text a quote keeps on each side: from this much, until that side alone names the place. */
export const MIN_CONTEXT_CHARS = 16;
export const MAX_CONTEXT_CHARS = 64;
/** Longest display name (decision 97). */
export const MAX_AUTHOR_CHARS = 40;
/** Most comments one document keeps; a hostile sidecar cannot fill the disk. */
export const MAX_COMMENTS = 500;
/** Most tombstones one document keeps; past this the oldest go (decision 95). */
export const MAX_TOMBSTONES = MAX_COMMENTS;
/**
 * How far ahead of the clock a stored time is believed: clocks differ by
 * minutes. A later time is forged or badly skewed and is not trusted (decision 95).
 */
export const FUTURE_SKEW_MS = 5 * 60 * 1000;
/** Largest sidecar file docwalk reads. 500 comments of 4000 characters fit with room to spare. */
export const MAX_SIDECAR_BYTES = 2 * 1024 * 1024;

export const SIDECAR_FORMAT = "docwalk-comments";
export const SIDECAR_VERSION = 1;

/**
 * The sidecar file and the share-link payload share one shape. `deleted` is
 * optional, so a file written before tombstones existed is a valid file and
 * a build that does not know the field drops it (decision 95).
 */
export interface CommentsFile {
  format: typeof SIDECAR_FORMAT;
  version: typeof SIDECAR_VERSION;
  comments: DocComment[];
  deleted?: Tombstone[];
}
