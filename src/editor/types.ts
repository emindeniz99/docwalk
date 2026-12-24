/**
 * Contract for the source editor (decision 4). The shell renders
 * `<SourceEditor />` from ./SourceEditor.tsx; CodeMirror 6 implements it
 * today, and Monaco could later without the shell changing.
 */

export interface EditorDiagnostic {
  /** 1-based source line the note points at. */
  line: number;
  message: string;
  severity: "info" | "warning";
}

/**
 * What a closed editor leaves for the next one on the same document: its text
 * and undo history, in that editor's own form.
 */
export interface UndoMemory {
  documentId: number | undefined;
  editor: "codemirror" | "monaco";
  state: unknown;
  /** Frees the state when no editor will take it. */
  drop?: () => void;
}

export interface SourceEditorProps {
  /** Markdown text. The editor is controlled: it reports edits and accepts replacements. */
  value: string;
  onChange: (value: string) => void;
  /** Reports the 1-based line of the cursor, so the preview can follow it. */
  onCursorLine?: (line: number) => void;
  /**
   * The 1-based line the cursor starts on when the editor mounts, scrolled
   * into the middle of the pane and clamped into the document. It is not
   * reported through `onCursorLine` (the shell passed it in) and later
   * changes are ignored: from then on the cursor belongs to the editor.
   */
  initialLine?: number | null;
  /** Lines to scroll into view and highlight briefly, e.g. when the outline is clicked. */
  revealLine?: number | null;
  diagnostics?: EditorDiagnostic[];
  /** Accessible label for the editing surface. */
  label: string;
  /**
   * Changes when `value` is a different document, never on an edit: the
   * editor then starts with a fresh undo history, so undo cannot bring back
   * the previous document's text. A change of `value` alone (an agent's
   * write) stays undoable.
   */
  documentId?: number;
  /**
   * Where the undo history waits while no editor is on screen (decision 231):
   * the shell takes the editor down for the document view, the map and the
   * presentation. It holds one document's history, that of the last editor.
   */
  undoMemory?: { current: UndoMemory | null };
}
