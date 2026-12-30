import { markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin } from "@codemirror/view";

/**
 * Each line of the source takes the direction of its own text (decision 267), as the slides do
 * (234): an Arabic line with an English word in it showed its parts in the wrong order. The
 * lines of a code block stay left to right, as the block does on a slide.
 */

type Tree = ReturnType<typeof syntaxTree>;

/** The parts of `tree` between `from` and `to` that are fenced or indented code. */
function codeBlocks(tree: Tree, from: number, to: number): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  tree.iterate({
    from,
    to,
    enter(node) {
      if (node.name !== "FencedCode" && node.name !== "CodeBlock") return undefined;
      found.push({ from: node.from, to: node.to });
      return false;
    },
  });
  return found;
}

/* ---- CodeMirror: the browser reads each line's first letter -------------- */

const auto = Decoration.line({ attributes: { dir: "auto" } });
const leftToRight = Decoration.line({ attributes: { dir: "ltr" } });

function lineDirections(view: EditorView): DecorationSet {
  const { from, to } = view.viewport;
  const code = codeBlocks(syntaxTree(view.state), from, to);
  const lines = new RangeSetBuilder<Decoration>();
  for (let pos = from; pos <= to;) {
    const line = view.state.doc.lineAt(pos);
    const inCode = code.some((block) => block.from <= line.to && block.to >= line.from);
    lines.add(line.from, line.from, inCode ? leftToRight : auto);
    pos = line.to + 1;
  }
  return lines.finish();
}

const changedTree = (before: EditorState, after: EditorState) =>
  syntaxTree(before) !== syntaxTree(after);

/** CodeMirror's per-line direction: the attribute on each line, and the caret that follows it. */
export const lineDirection = [
  EditorView.perLineTextDirection.of(true),
  ViewPlugin.define(
    (view) => ({
      decorations: lineDirections(view),
      update(update) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          changedTree(update.startState, update.state)
        )
          this.decorations = lineDirections(update.view);
      },
    }),
    { decorations: (plugin) => plugin.decorations },
  ),
];

/* ---- Monaco: it takes a direction from a decoration, not from the text ---- */

/** A letter, or a mark that says which way to read. */
const STRONG = /[\p{L}\u200E\u200F\u061C]/u;
/** Hebrew, Arabic, Syriac, Thaana, N'Ko and the other scripts written from the right. */
const FROM_RIGHT =
  /[\u0590-\u08FF\u200F\u061C\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** The first letter decides, as `dir="auto"` does. */
function startsFromRight(line: string): boolean {
  const first = STRONG.exec(line)?.[0];
  return first !== undefined && FROM_RIGHT.test(first);
}

/** The numbers, from 1, of the lines of `text` that are read from the right. */
export function rightToLeftLines(lines: readonly string[]): number[] {
  const found = lines.flatMap((line, i) => (startsFromRight(line) ? [i + 1] : []));
  // Only a document that has such a line is parsed, for the code blocks in it.
  if (found.length === 0) return found;
  const text = lines.join("\n");
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);
  const code = codeBlocks(markdownLanguage.parser.parse(text), 0, text.length);
  // Lines and blocks both come in order: a long document has thousands of each.
  let next = 0;
  return found.filter((n) => {
    while (next < code.length && code[next]!.to < starts[n - 1]!) next++;
    const block = code[next];
    return !block || block.from > starts[n]! - 1;
  });
}
