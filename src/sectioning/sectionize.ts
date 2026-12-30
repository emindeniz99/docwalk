import GithubSlugger, { slug } from "github-slugger";
import type { Heading, Root, RootContent } from "mdast";
import { toString } from "mdast-util-to-string";
import { SKIP, visit } from "unist-util-visit";
import { filesOf, fitAddress } from "./fileAnchors";
import { frontMatter, type FrontMatterEntry } from "./frontMatter";
import { settleInlineMath } from "./math";
import { onlyComments, onlyCommentsOrSpace } from "./notes";
import { markdownReader } from "./syntax";

export type HeadingDepth = Heading["depth"];

/** How slides are started: picked from the document (`auto`), one level, or a list of levels. */
export type LevelOption = "auto" | HeadingDepth | readonly HeadingDepth[];

/**
 * - `cover`: the document title heading (a lone top-level heading) with its intro.
 * - `title`: a heading above the slide level that carries its own content.
 * - `content`: a normal slide-starting section, or a part created by a thematic break.
 */
type SectionKind = "cover" | "title" | "content";

export interface Section {
  /** Stable id: the heading's GitHub anchor, or `<previous-id>-part-<n>` after a thematic break. */
  id: string;
  kind: SectionKind;
  /** The heading that opened the section; `null` for leading content and thematic-break parts. */
  heading: Heading | null;
  /** Plain-text title: the heading text, or the title of the section a part continues. */
  title: string;
  /** Titles of the enclosing headings, outermost first. */
  breadcrumb: string[];
  /** Body nodes in document order, without the opening heading. */
  nodes: RootContent[];
  /** The comment-only parts and title sections just before it, which open no slide (202, 275). */
  commentsBefore?: RootContent[];
  /** 1-based source line where the section starts, for editor sync. */
  line: number;
}

export interface SectionPlan {
  /** The resolved slide levels; empty when the document has no headings. */
  levels: HeadingDepth[];
  /** The heading treated as the document title, if any. */
  titleHeading: Heading | null;
  sections: Section[];
  /** The anchor of every heading GitHub anchors, slide-opening or not (see `headingIds`). */
  headingIds: ReadonlyMap<Heading, string>;
  /**
   * Link reference and footnote definitions, wherever they appear. They are
   * not slide content: a slide that uses one gets it at render time, since
   * the definition usually sits in another section (often the last).
   */
  definitions: RootContent[];
  /**
   * The comment-only parts that open the document, before its first slide.
   * They open no slide (decision 107); `speakerNotes` gives their notes to
   * the first slide.
   */
  leadingComments: RootContent[];
  /** The document's metadata, for the document view and the map; no slide shows it (decision 217). */
  frontMatter: readonly FrontMatterEntry[];
}

declare module "mdast" {
  interface RootData {
    frontMatter?: readonly FrontMatterEntry[];
  }
}

/**
 * Heading text as a reader sees it: a setext heading can span lines, and a
 * soft line break renders as a space. Assumed to match GitHub's anchor input;
 * not yet checked against github.com for multi-line headings.
 */
export function headingText(heading: Heading): string {
  return toString(heading).replace(/\s+/g, " ").trim();
}

/**
 * The Markdown tree. GitHub's math forms become `math` and `inlineMath` nodes (decision 101).
 * Front matter is no Markdown: it goes to the root's `data` and its lines are read as blank ones,
 * so every node keeps its line and offset in `markdown` (decision 217).
 */
export function parseMarkdown(markdown: string): Root {
  const front = frontMatter(markdown);
  const text = front
    ? markdown.slice(0, front.end).replace(/[^\r\n]/g, " ") + markdown.slice(front.end)
    : markdown;
  const tree = markdownReader(true).parse(text);
  settleInlineMath(tree, text);
  if (front) tree.data = { frontMatter: front.entries };
  return tree;
}

/**
 * The document title is the only H1, when it comes before every other
 * heading: the shape of a typical GitHub README (`# Name`, intro, then `##`
 * sections). It becomes the cover, so the slide level is picked from the
 * headings under it. Only H1 qualifies: a document whose single H2 is
 * followed by H3s is a section with subsections, not a titled document.
 */
function findTitleHeading(root: Root): Heading | null {
  const headings = root.children.filter((n): n is Heading => n.type === "heading");
  const first = headings[0];
  if (!first || first.depth !== 1 || headings.length < 2) return null;
  return headings.filter((h) => h.depth === 1).length === 1 ? first : null;
}

/**
 * Pandoc's rule: the slide level is the highest heading level that is
 * followed immediately by content rather than by another heading
 * (https://pandoc.org/MANUAL.html#structuring-the-slide-show). The document
 * title heading is skipped, so a README-shaped document gets `##` slides.
 * A comment is not content (decision 275), unless no heading has any other: an
 * outline of headings and speaker notes keeps its slides.
 */
export function autoSlideLevel(
  root: Root,
  titleHeading = findTitleHeading(root),
): HeadingDepth | null {
  let shown: HeadingDepth | null = null;
  let noted: HeadingDepth | null = null;
  const children = root.children;
  const isContent = (node?: RootContent) =>
    node !== undefined && node.type !== "heading" && node.type !== "thematicBreak";
  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node?.type !== "heading" || node === titleHeading) continue;
    if (!isContent(children[i + 1])) continue;
    if (noted === null || node.depth < noted) noted = node.depth;
    let next = i + 1;
    while (children[next] && onlyComments([children[next]!])) next++;
    if (isContent(children[next]) && (shown === null || node.depth < shown)) shown = node.depth;
  }
  return shown ?? noted;
}

function resolveLevels(
  option: LevelOption,
  root: Root,
  titleHeading: Heading | null,
): HeadingDepth[] {
  if (option === "auto") {
    const level = autoSlideLevel(root, titleHeading);
    return level === null ? [] : [level];
  }
  if (typeof option === "number") return [option];
  return [...new Set(option)].toSorted((a, b) => a - b);
}

/** Longest run of code points a fallback anchor spells out; longer headings are cut there. */
const FALLBACK_CODE_POINTS = 8;

/**
 * The address of a heading whose GitHub anchor is empty, because its text
 * has nothing the slugger keeps (`## 🚀`, `## ???`). GitHub gives such a
 * heading the anchor `#`, which cannot address a slide. The fallback spells
 * the text's code points in hex (`heading-1f680`): it depends on that
 * heading's own text only, like a slug, so it survives edits elsewhere and
 * never depends on the viewport.
 */
export function fallbackHeadingId(text: string): string {
  const points = [...text.replace(/\s+/g, "")]
    .slice(0, FALLBACK_CODE_POINTS)
    .map((c) => (c.codePointAt(0) as number).toString(16));
  return points.length > 0 ? `heading-${points.join("-")}` : "heading";
}

/**
 * The headings GitHub gives an anchor, in document order: every heading,
 * also inside a quote, an alert or a list item, except inside a footnote
 * definition (decision 107). GitHub prints footnotes after the text, so
 * leaving their headings out changes no other heading's number.
 */
export function anchoredHeadings(root: Root): Heading[] {
  const headings: Heading[] = [];
  visit(root, (node) => {
    if (node.type === "footnoteDefinition") return SKIP;
    if (node.type === "heading") headings.push(node);
  });
  return headings;
}

/**
 * The anchor of every heading in `anchoredHeadings`: GitHub's own
 * (github-slugger, with its duplicate numbering counted over those headings
 * in document order), or a `fallbackHeadingId` when GitHub's would be empty.
 * The sections take their ids from here, and the renderer writes them as
 * `id="user-content-<anchor>"`, so a link to a sub-heading can find the
 * slide that holds it. In a folder deck's text each file's anchors are counted
 * alone and carry its name (decision 215).
 */
export function headingIds(root: Root): Map<Heading, string> {
  const files = new Map<string, RootContent[]>();
  for (const { before, nodes } of filesOf(root)) {
    // A file named twice is one file: its anchors go on counting.
    const all = files.get(before);
    if (all) for (const node of nodes) all.push(node);
    else files.set(before, nodes);
  }
  const ids = new Map<Heading, string>();
  for (const [before, children] of files) {
    for (const [heading, id] of anchorsOf({ type: "root", children }))
      ids.set(heading, fitAddress(`${before}${id}`));
  }
  return ids;
}

/** `headingIds` for text of one file. */
function anchorsOf(root: Root): Map<Heading, string> {
  const slugger = new GithubSlugger();
  const ids = new Map<Heading, string>();
  const empty: Heading[] = [];
  const headings = anchoredHeadings(root);
  for (const node of headings) {
    const text = headingText(node);
    // Keep the slugger counting, so later duplicates get GitHub's numbers.
    const id = slugger.slug(text);
    // The counter turns a second empty slug into "-1"; the static slug says
    // whether the text itself had anything to keep.
    if (slug(text) === "") empty.push(node);
    else ids.set(node, id);
  }
  const used = new Set(ids.values());
  for (const node of empty) {
    const base = fallbackHeadingId(headingText(node));
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    ids.set(node, id);
  }
  // Document order, so callers iterating the map see headings as written.
  return new Map(headings.map((n) => [n, ids.get(n)!]));
}

const isDefinition = (node: RootContent): boolean =>
  node.type === "definition" || node.type === "footnoteDefinition";

/**
 * Split a parsed document into sections. Never splits with a regex: setext headings and fences are already nodes.
 * `cover` finds the document title under a level list too, as `auto` always does
 * (the map sections at two levels and keeps the deck's cover, decision 140).
 * `emptyTitles` keeps a heading above the slide level that has no text of its
 * own as an empty `title` section, where the deck keeps it only as a
 * breadcrumb (every such heading is a frame on the map, decision 141).
 */
export function sectionize(
  root: Root,
  option: LevelOption = "auto",
  { cover = false, emptyTitles = false }: { cover?: boolean; emptyTitles?: boolean } = {},
): SectionPlan {
  const titleHeading = option === "auto" || cover ? findTitleHeading(root) : null;
  const levels = resolveLevels(option, root, titleHeading);
  const minLevel = levels.length > 0 ? Math.min(...levels) : Number.POSITIVE_INFINITY;

  const slugs = headingIds(root);
  const definitions = root.children.filter(isDefinition);
  const usedIds = new Set(slugs.values());
  const uniqueId = (base: string): string => {
    // A part's id is longer than its heading's: fitted again (decision 265).
    let id = fitAddress(base);
    for (let n = 2; usedIds.has(id); n++) id = fitAddress(`${base}-${n}`);
    usedIds.add(id);
    return id;
  };

  const sections: Section[] = [];
  const stack: Heading[] = [];
  let current: Section | null = null;
  let partCount = 0;
  let lastOpened: Section | null = null;

  const breadcrumbFor = (depth: number) => stack.filter((h) => h.depth < depth).map(headingText);
  const push = (section: Section) => {
    sections.push(section);
    current = section;
  };

  // Body content goes into the open section. After a thematic break there is
  // none, so the content starts a part that continues the last opened section
  // (or, before any slide heading, a leading section).
  const appendContent = (node: RootContent) => {
    if (current) {
      current.nodes.push(node);
      return;
    }
    if (lastOpened) {
      partCount += 1;
      push({
        id: uniqueId(`${lastOpened.id}-part-${partCount}`),
        kind: "content",
        heading: null,
        title: lastOpened.title,
        breadcrumb: [...lastOpened.breadcrumb],
        nodes: [node],
        line: lineOf(node),
      });
      return;
    }
    const id = uniqueId(sections.length === 0 ? "intro" : `slide-${sections.length + 1}`);
    push({
      id,
      kind: "content",
      heading: null,
      title: "",
      breadcrumb: [],
      nodes: [node],
      line: lineOf(node),
    });
  };

  for (const node of root.children) {
    if (node.type === "heading") {
      while (stack.length > 0 && (stack.at(-1) as Heading).depth >= node.depth) stack.pop();
      const breadcrumb = breadcrumbFor(node.depth);
      stack.push(node);

      const opensSlide =
        node === titleHeading || node.depth < minLevel || levels.includes(node.depth);
      if (!opensSlide) {
        appendContent(node);
        continue;
      }
      const kind: SectionKind =
        node === titleHeading ? "cover" : node.depth < minLevel ? "title" : "content";
      const section: Section = {
        id: slugs.get(node) as string,
        kind,
        heading: node,
        title: headingText(node),
        breadcrumb,
        nodes: [],
        line: lineOf(node),
      };
      push(section);
      lastOpened = section;
      partCount = 1;
      continue;
    }

    if (node.type === "thematicBreak") {
      // A real thematic break forces a slide. The next part keeps the title
      // and breadcrumb of the section it continues.
      current = null;
      continue;
    }

    // Definitions render nothing where they stand; kept in `definitions`, so
    // a block of them after a break never becomes an empty slide.
    if (isDefinition(node)) continue;

    appendContent(node);
  }

  // A comment above the first heading (a linter directive, a note for the
  // cover) shows nothing, so the parts at the start that hold only comments
  // open no slide (decision 107).
  let lead = 0;
  while (sections[lead]?.heading === null && onlyCommentsOrSpace(sections[lead]!.nodes)) lead++;
  const leadingComments = sections.slice(0, lead).flatMap((s) => s.nodes);
  // A later part that holds only comments shows nothing either, nor does a
  // heading above the slide level with comments alone (decision 275): the next
  // slide takes them, or the last one when none follows (decisions 79 and 202).
  // Ids were given above, so every other slide keeps its address.
  const kept: Section[] = [];
  let hidden: Section[] = [];
  const keep = (section: Section) => {
    if (hidden.length > 0) section.commentsBefore = hidden.flatMap((s) => s.nodes);
    hidden = [];
    kept.push(section);
  };
  for (const section of sections.slice(lead)) {
    // A title-level heading with no content of its own is a breadcrumb only,
    // unless the caller asks for it (the map, decision 141).
    if (section.kind === "title" && section.nodes.length === 0 && !emptyTitles) continue;
    const mayHide = section.heading === null || (section.kind === "title" && !emptyTitles);
    if (mayHide && onlyComments(section.nodes)) hidden.push(section);
    else keep(section);
  }
  const last = kept.at(-1);
  if (last) last.nodes.push(...hidden.flatMap((s) => s.nodes));
  // Nothing else to show: the last of them keeps its slide, under its heading's title.
  else if (hidden.length > 0) keep(hidden.pop()!);
  return {
    levels,
    titleHeading,
    sections: kept,
    headingIds: slugs,
    definitions,
    leadingComments,
    frontMatter: root.data?.frontMatter ?? [],
  };
}

function lineOf(node: RootContent): number {
  return node.position?.start.line ?? 1;
}
