import type { Html, Root, RootContent } from "mdast";
import { visit } from "unist-util-visit";
import type { SectionPlan } from "./sectionize";

/**
 * Speaker notes (decision 79): the HTML comments of a section. GitHub hides
 * them, so the Markdown file stays the one GitHub shows. They are read from
 * the parsed tree, so a `<!--` in a code block is code, and they leave this
 * module as plain strings for the presenter window to print as text.
 */

/**
 * Comments that tell a tool what to do and say nothing to an audience. The
 * list is checked against a comment's first word only; extend it here.
 */
const TOOL_DIRECTIVE =
  /^(?:docwalk:(?:file|deck)|prettier-ignore(?:-start|-end)?|markdownlint-\S+|eslint-\S+|textlint-\S+|cspell:\S+|\/?toc|tocstop)(?=\s|$)/i;

export function isToolDirective(text: string): boolean {
  return TOOL_DIRECTIVE.test(text.trim());
}

/**
 * A comment ends at `-->` or `--!>`, and `<!-->` and `<!--->` are empty ones,
 * as in a browser. The search starts inside the opener so those two match.
 */
const COMMENT_END = /--!?>/g;

/**
 * The text of every closed comment in a piece of raw HTML, and what is left
 * of the HTML without them. A comment that is never closed stays in `rest`:
 * it is not a note.
 */
function comments(html: string): { texts: string[]; rest: string } {
  const texts: string[] = [];
  let rest = "";
  let from = 0;
  for (;;) {
    const open = html.indexOf("<!--", from);
    if (open === -1) break;
    COMMENT_END.lastIndex = open + 2;
    const end = COMMENT_END.exec(html);
    if (!end) break;
    const start = open + 4;
    texts.push(end.index >= start ? html.slice(start, end.index) : "");
    rest += html.slice(from, open);
    from = end.index + end[0].length;
  }
  return { texts, rest: rest + html.slice(from) };
}

interface Found {
  notes: string[];
  /** The text beside the comments when the nodes hold comments and text alone, else null. */
  beside: string | null;
}

/**
 * Something other than Markdown's whitespace (space, tab, CR, LF). `trim()`
 * would also drop a no-break space or U+3000, which GitHub renders: `&nbsp;`
 * between two breaks is the usual blank slide (decision 202).
 */
const SHOWN = /[^ \t\r\n]/;

function scan(nodes: readonly RootContent[]): Found {
  const root: Root = { type: "root", children: nodes as RootContent[] };
  const notes: string[] = [];
  let beside: string | null = "";
  visit(root, (node) => {
    if (node.type === "html") {
      const { texts, rest } = comments((node as Html).value);
      if (beside !== null) beside += rest;
      for (const raw of texts) {
        const text = raw.trim();
        if (text !== "" && !isToolDirective(text)) notes.push(text);
      }
    } else if (node.type === "text") {
      if (beside !== null) beside += node.value;
    } else if (node.type !== "root" && node.type !== "paragraph") {
      beside = null;
    }
  });
  return { notes, beside };
}

/** True when `nodes` hold closed comments and whitespace only (directives and empty comments count). */
export function onlyComments(nodes: readonly RootContent[]): boolean {
  const { beside } = scan(nodes);
  return beside !== null && !SHOWN.test(beside);
}

/**
 * `onlyComments` for the parts above the first heading (decision 107): a
 * no-break space there counts as nothing, since a README that spaces its title
 * with `&nbsp;` asks for no blank first slide.
 */
export function onlyCommentsOrSpace(nodes: readonly RootContent[]): boolean {
  return scan(nodes).beside?.trim() === "";
}

/**
 * The notes of each section that has any, by section id. A note belongs to
 * the section whose nodes hold it. A part with nothing but comments opens no
 * slide, so its notes go to the next section, or to the last one when none
 * follows (decisions 79 and 202). The comments that open the document go to
 * the first slide shown, also after a choice of sections (decision 107).
 */
export function speakerNotes(plan: SectionPlan): Map<string, string[]> {
  const result = new Map<string, string[]>();
  let carried = scan(plan.leadingComments).notes;
  for (const { id, commentsBefore = [], nodes } of plan.sections) {
    const notes = [...carried, ...scan([...commentsBefore, ...nodes]).notes];
    carried = [];
    if (notes.length > 0) result.set(id, notes);
  }
  return result;
}
