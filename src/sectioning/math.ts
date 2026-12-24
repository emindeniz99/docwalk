import type { Parent, PhrasingContent, Root } from "mdast";
import { visit } from "unist-util-visit";
import { markdownReader } from "./syntax";

/**
 * remark-math finds `$…$` with none of the guards GitHub applies, so
 * `It costs $5 and $10` would parse as a formula, and `$a_b$` has to stay out
 * of Markdown's reach. This runs once on the parsed tree and settles each
 * single-dollar span (decision 101):
 *
 * - `` $`…`$ `` loses its backticks; they only keep Markdown out of the way.
 * - A plain `$…$` stays math only under Pandoc's rules, which GitHub follows:
 *   no space right after the opening `$` or right before the closing one, and
 *   no digit right after the closing one. `$5 and $10` fails the second rule,
 *   `$20,000 and $30,000` the second as well.
 * - A span that fails is read again as ordinary Markdown, so `$5, **or** $10`
 *   keeps its bold text.
 *
 * `$$…$$` has no such rules and is left as it is.
 */
const plain = markdownReader(false);

type Position = NonNullable<Parent["position"]>;

export function settleInlineMath(tree: Root, source: string): void {
  visit(tree, "inlineMath", (node, index, parent) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (parent === undefined || index === undefined || start === undefined || end === undefined) {
      return;
    }
    const raw = source.slice(start, end);
    if (!raw.startsWith("$") || raw.startsWith("$$")) return;
    const inner = raw.slice(1, -1);
    if (inner.length > 2 && inner.startsWith("`") && inner.endsWith("`")) {
      const value = inner.slice(1, -1);
      node.value = value;
      // remark-rehype writes the node's `hChildren`, not `value`.
      const data = node.data as { hChildren?: { type: string; value?: string }[] } | undefined;
      const code = data?.hChildren?.[0];
      if (code?.type === "text") code.value = value;
      return;
    }
    const closedByDigit = /\d/.test(source[end] ?? "");
    if (!/^\s|\s$/.test(inner) && !closedByDigit && inner.length > 0) return;
    const replacement = reread(raw, node.position!);
    (parent as Parent).children.splice(index, 1, ...replacement);
    return index + replacement.length;
  });
}

/**
 * A character that can start inline Markdown (or GFM's autolinks) or change
 * how a line is read: a backslash escape, emphasis, code, a link or image,
 * HTML, an entity, strike-through, an email address, a URL scheme, a line
 * break. `www.` has no such character, so it is a case of its own.
 */
const MARKDOWN_SYNTAX = /[\\*_`[\]<>&!~@:\r\n]|www\./i;

/**
 * The span as Markdown without math: its inline nodes, or the plain text when it is not one paragraph.
 * A span with none of the syntax above is its own text and skips the parse: a full unified parse
 * for each of 100,000 rejected spans made 500 KB of `$ a$ ` take 14.3 s.
 */
function reread(raw: string, position: Position): PhrasingContent[] {
  const text: PhrasingContent[] = [{ type: "text", value: raw, position }];
  if (!MARKDOWN_SYNTAX.test(raw)) return text;
  const [paragraph, ...rest] = plain.parse(raw).children;
  if (paragraph?.type !== "paragraph" || rest.length > 0) return text;
  // The new nodes' places are in the span: moved to where it stands, so a link there can be
  // edited in the source (joinFiles.ts).
  const at = position.start;
  const move = (point: Position["start"]) => {
    if (point.line === 1) point.column += at.column - 1;
    point.line += at.line - 1;
    point.offset = point.offset! + at.offset!;
  };
  visit(paragraph, (child) => {
    if (!child.position) return;
    move(child.position.start);
    move(child.position.end);
  });
  return paragraph.children;
}
