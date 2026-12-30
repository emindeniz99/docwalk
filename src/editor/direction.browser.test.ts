import { EditorView } from "@codemirror/view";
import { editor as monaco } from "monaco-editor/editor";
import { createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { drawn, fromRight } from "../deck/testDrawn";
import { MonacoEditor } from "./monaco/MonacoEditor";
import { SourceEditor } from "./SourceEditor";
import type { EditorDiagnostic, SourceEditorProps } from "./types";

/**
 * A line of Arabic or Hebrew source with an English word, a number or code in it showed its
 * parts in the wrong order (decision 267). Each line now takes the direction of its own text in
 * both editors, the lines of a code block stay left to right, and the caret moves the way the
 * line is read.
 */

const ARABIC = "السعر هو 5 USD اليوم";
const WORDS = ["السعر", "USD", "اليوم"];
const HEBREW = "- מחיר code הוא 42 היום";

let root: Root | null = null;
let frame: HTMLElement | null = null;

afterEach(() => {
  root?.unmount();
  frame?.remove();
  root = frame = null;
});

const painted = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

interface Driver {
  /** The drawn rows of the text, top to bottom. */
  rows(): HTMLElement[];
  /** Where the caret before the `offset`-th character of `line` (from 1) is drawn. */
  caret(line: number, offset: number): DOMRect;
  /** Puts the caret there and gives the editor the keyboard. */
  place(line: number, offset: number): void;
  /** The caret's place: line from 1, characters before it. */
  at(): [number, number];
  /** The place a click at the drawn caret lands on. */
  hit(line: number, offset: number): [number, number];
  /** The line numbers in the gutter with the top they stand at. */
  numbers(): { text: string; top: number }[];
}

const inOrder = (rows: HTMLElement[]) =>
  rows.toSorted((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);

const gutter = (selector: string) => () =>
  [...frame!.querySelectorAll<HTMLElement>(selector)]
    // CodeMirror keeps a hidden number to size the gutter with.
    .filter((el) => el.checkVisibility({ visibilityProperty: true }))
    .map((el) => ({ text: el.textContent!.trim(), top: el.getBoundingClientRect().top }))
    .filter(({ text }) => /^\d+$/.test(text))
    .toSorted((a, b) => a.top - b.top);

const codemirror = {
  name: "CodeMirror 6",
  Component: SourceEditor as ComponentType<SourceEditorProps>,
  attach(): Driver {
    const view = EditorView.findFromDOM(frame!.querySelector<HTMLElement>(".cm-content")!)!;
    const pos = (line: number, offset: number) => view.state.doc.line(line).from + offset;
    const place = (at: number): [number, number] => {
      const line = view.state.doc.lineAt(at);
      return [line.number, at - line.from];
    };
    const caret = (line: number, offset: number) => {
      const { left, top, bottom } = view.coordsAtPos(pos(line, offset), 1)!;
      return new DOMRect(left, top, 0, bottom - top);
    };
    return {
      rows: () => inOrder([...frame!.querySelectorAll<HTMLElement>(".cm-line")]),
      caret,
      place(line, offset) {
        view.focus();
        view.dispatch({ selection: { anchor: pos(line, offset) } });
      },
      at: () => place(view.state.selection.main.head),
      hit(line, offset) {
        const { left, top, height } = caret(line, offset);
        return place(view.posAtCoords({ x: left, y: top + height / 2 })!);
      },
      numbers: gutter(".cm-lineNumbers .cm-gutterElement"),
    };
  },
};

const monacoEditor = {
  name: "Monaco",
  Component: MonacoEditor as ComponentType<SourceEditorProps>,
  attach(): Driver {
    const editor = monaco.getEditors().find((e) => frame!.contains(e.getDomNode()))!;
    const caret = (line: number, offset: number) => {
      const { left, top, height } = editor.getScrolledVisiblePosition({
        lineNumber: line,
        column: offset + 1,
      })!;
      const box = editor.getDomNode()!.getBoundingClientRect();
      return new DOMRect(box.left + left, box.top + top, 0, height);
    };
    return {
      rows: () => inOrder([...frame!.querySelectorAll<HTMLElement>(".view-line")]),
      caret,
      place(line, offset) {
        editor.focus();
        editor.setPosition({ lineNumber: line, column: offset + 1 });
      },
      at() {
        const { lineNumber, column } = editor.getPosition()!;
        return [lineNumber, column - 1];
      },
      hit(line, offset) {
        const { left, top, height } = caret(line, offset);
        // A pixel into the text: at the line's start the caret stands on its right edge.
        const target = editor.getTargetAtClientPoint(left - 1, top + height / 2);
        if (!target?.position) return [0, 0];
        const found = target.position;
        return [found.lineNumber, found.column - 1];
      },
      numbers: gutter(".line-numbers"),
    };
  },
};

async function mount(
  Component: ComponentType<SourceEditorProps>,
  value: string,
  // The test page is 414 px wide, and a click is found only inside it.
  { width = 400, diagnostics }: { width?: number; diagnostics?: EditorDiagnostic[] } = {},
) {
  frame = document.createElement("div");
  Object.assign(frame.style, { display: "flex", width: `${width}px`, height: "400px" });
  document.body.append(frame);
  root = createRoot(frame);
  const props: SourceEditorProps = { value, onChange: () => {}, label: "Source" };
  if (diagnostics) props.diagnostics = diagnostics;
  flushSync(() => root!.render(createElement(Component, props)));
  await document.fonts.ready;
  await painted();
  await painted();
}

/** The row that shows `text`; Monaco writes its spaces as no-break spaces. */
const rowOf = (driver: Driver, text: string) =>
  driver.rows().find((row) => row.textContent!.replaceAll("\u00a0", " ").startsWith(text))!;

for (const { name, Component, attach } of [codemirror, monacoEditor]) {
  describe(`${name}: text direction`, () => {
    test("an Arabic or Hebrew line reads from the right, an English one from the left", async () => {
      await mount(Component, `${ARABIC}\n\nThe plain line.\n\n${HEBREW}\n`);
      const driver = attach();
      expect(fromRight(rowOf(driver, ARABIC), WORDS)).toEqual(WORDS);
      expect(fromRight(rowOf(driver, "- "), ["מחיר", "code", "היום"])).toEqual([
        "מחיר",
        "code",
        "היום",
      ]);
      const english = rowOf(driver, "The");
      expect(fromRight(english, ["The", "plain", "line"])).toEqual(["line", "plain", "The"]);
      // The Arabic line starts at the right edge, the English one at the left.
      const box = english.getBoundingClientRect();
      expect(drawn(english, "The").left - box.left).toBeLessThan(12);
      expect(box.right - drawn(rowOf(driver, ARABIC), "السعر").right).toBeLessThan(30);
    });

    test("the lines of a code block stay left to right", async () => {
      const fenced = `\`\`\`text\nالسعر = USD + اليوم\n\`\`\``;
      await mount(Component, `${ARABIC}\n\n${fenced}\n\n> ~~~\n> قيمة = 5\n> ~~~\n\nend\n`);
      const driver = attach();
      const inFence = rowOf(driver, "السعر =");
      const box = inFence.getBoundingClientRect();
      expect(drawn(inFence, "السعر").left - box.left).toBeLessThan(12);
      const quoted = rowOf(driver, "> قيمة");
      expect(drawn(quoted, ">").left - quoted.getBoundingClientRect().left).toBeLessThan(12);
      // The line before the block is still read from the right.
      expect(fromRight(rowOf(driver, ARABIC), WORDS)).toEqual(WORDS);
    });

    test("arrows move the way the line is read, and a click lands where it is drawn", async () => {
      await mount(Component, `${ARABIC}\nThe plain line.\n`);
      const driver = attach();
      driver.place(1, 0);
      const start = driver.caret(1, 0).left;
      await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
      expect(driver.at()).toEqual([1, 3]);
      expect(driver.caret(1, 3).left).toBeLessThan(start);
      await userEvent.keyboard("{ArrowRight}");
      expect(driver.at()).toEqual([1, 2]);
      await userEvent.keyboard("{End}");
      expect(driver.at()).toEqual([1, ARABIC.length]);
      for (const offset of [0, 3, 10, ARABIC.length - 2])
        expect(driver.hit(1, offset), `offset ${offset}`).toEqual([1, offset]);
      driver.place(2, 0);
      await userEvent.keyboard("{ArrowRight}");
      expect(driver.at()).toEqual([2, 1]);
    });

    test("a wrapped line reads from the right on every row, beside its gutter number", async () => {
      const long = Array.from({ length: 6 }, () => ARABIC).join(" ");
      await mount(Component, `${long}\nThe plain line.\n`, {
        width: 320,
        diagnostics: [{ line: 1, severity: "warning", message: "Too tall." }],
      });
      const driver = attach();
      const english = driver.caret(2, 0);
      const first = driver.caret(1, 0);
      const last = driver.caret(1, long.length);
      // Several rows, from the right of the first to the left of the last.
      expect(last.top).toBeGreaterThan(first.top + first.height);
      expect(english.top).toBeGreaterThan(last.top);
      expect(first.left).toBeGreaterThan(english.left + 100);
      expect(driver.hit(1, long.length - 2)).toEqual([1, long.length - 2]);
      const numbers = driver.numbers();
      expect(numbers.map((n) => n.text).slice(0, 2)).toEqual(["1", "2"]);
      expect(Math.abs(numbers[0]!.top - first.top)).toBeLessThan(8);
      expect(Math.abs(numbers[1]!.top - english.top)).toBeLessThan(8);
      expect(frame!.querySelector(".dw-note-marker")).not.toBeNull();
    });

    test("a line typed in Arabic turns as it is typed", async () => {
      await mount(Component, "The plain line.\n");
      const driver = attach();
      driver.place(2, 0);
      await userEvent.keyboard("اليوم USD");
      await painted();
      const row = rowOf(driver, "اليوم");
      expect(fromRight(row, ["اليوم", "USD"])).toEqual(["اليوم", "USD"]);
    });
  });
}
