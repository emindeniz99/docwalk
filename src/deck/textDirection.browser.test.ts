import { afterEach, describe, expect, test } from "vitest";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { frontMatterTable } from "../render/frontMatterTable";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { paginateSlide } from "./paginate";
import { buildSlide } from "./slides";

/**
 * Right-to-left text beside English, numbers and code in a table (decision 266). With the
 * table's left-to-right order, an Arabic cell that holds an English word showed its parts in the
 * wrong order: a reader who starts at the right read the end first. The order is what the reader
 * sees, so these tests ask where the words are drawn, not which attributes they carry.
 */

const SIZE = { width: 1280, height: 720 };
const ARABIC = "السعر هو 5 USD اليوم";
const HEBREW = "מחיר code() הוא 42 היום";

afterEach(() => document.body.replaceChildren());

function show(markdown: string): HTMLElement {
  const plan = sectionize(parseMarkdown(markdown));
  const slide = buildSlide(plan.sections[0]!, { definitions: plan.definitions });
  Object.assign(slide.style, { width: `${SIZE.width}px`, height: `${SIZE.height}px` });
  document.body.append(slide);
  return slide;
}

/** Where `words`, inside one run of text under `el`, are drawn. */
function drawn(el: Element, words: string): DOMRect {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent!.indexOf(words);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + words.length);
    return range.getClientRects()[0]!;
  }
  throw new Error(`no ${words}`);
}

const cells = (slide: HTMLElement, selector: string) => [
  ...slide.querySelectorAll<HTMLElement>(selector),
];

/** A column wide enough that where its text starts can be told from where it ends. */
const WIDE = "w".repeat(40);

describe("table cells", () => {
  test("an Arabic or Hebrew cell reads from the right, its English and numbers in their places", () => {
    const slide = show(`## T\n\n| ${ARABIC} | ${HEBREW} |\n|---|---|\n| ${ARABIC} | ${HEBREW} |\n`);
    for (const [cell, first, middle, last] of [
      ["th:nth-child(1)", "السعر", "USD", "اليوم"],
      ["td:nth-child(1)", "السعر", "USD", "اليوم"],
      ["th:nth-child(2)", "מחיר", "code()", "היום"],
      ["td:nth-child(2)", "מחיר", "code()", "היום"],
    ]) {
      const el = cells(slide, cell!)[0]!;
      expect(drawn(el, first!).left, `${cell} ${first}`).toBeGreaterThan(drawn(el, middle!).left);
      expect(drawn(el, middle!).left, `${cell} ${middle}`).toBeGreaterThan(drawn(el, last!).left);
    }
  });

  test("the columns keep the order GitHub gives them", () => {
    const slide = show(`## T\n\n| مفتاح | قيمة |\n|---|---|\n| اسم | 5 |\n`);
    const [first, second] = cells(slide, "th");
    expect(first!.getBoundingClientRect().left).toBeLessThan(second!.getBoundingClientRect().left);
  });

  test("an RTL cell sits at its right edge, and the table's alignment still decides", () => {
    const rows = (marks: string) =>
      `## T\n\n| ${WIDE} | ${WIDE} |\n${marks}\n| اسم | name |\n| ${"x"} | y |\n`;
    const gap = (cell: HTMLElement, word: string) => {
      const box = cell.getBoundingClientRect();
      const text = drawn(cell, word);
      return { left: text.left - box.left, right: box.right - text.right };
    };
    const plain = show(rows("|---|---|"));
    const [arabic, english] = cells(plain, "tbody td");
    expect(gap(arabic!, "اسم").right).toBeLessThan(gap(arabic!, "اسم").left);
    expect(gap(english!, "name").left).toBeLessThan(gap(english!, "name").right);
    document.body.replaceChildren();

    const marked = show(rows("|:--|--:|"));
    const [leftHead, rightHead] = cells(marked, "th");
    const [left, right] = cells(marked, "tbody td");
    expect(gap(left!, "اسم").left).toBeLessThan(gap(left!, "اسم").right);
    expect(gap(right!, "name").right).toBeLessThan(gap(right!, "name").left);
    // A header obeys it too, whatever its own direction.
    expect(gap(leftHead!, "w").left).toBeLessThan(30);
    const last = drawn(rightHead!, WIDE);
    expect(rightHead!.getBoundingClientRect().right - last.right).toBeLessThan(30);
  });

  test("an aligned header with RTL text stays on the side the table names", () => {
    const slide = show(`## T\n\n| اسم | شرح |\n|:--|--:|\n| ${WIDE} | ${WIDE} |\n`);
    const [left, right] = cells(slide, "th");
    const inset = (cell: HTMLElement, word: string) =>
      drawn(cell, word).left - cell.getBoundingClientRect().left;
    expect(inset(left!, "اسم")).toBeLessThan(30);
    expect(inset(right!, "شرح")).toBeGreaterThan(right!.getBoundingClientRect().width / 2);
  });

  test("a left-to-right table keeps every size", () => {
    const slide = show(
      `## T\n\n| Name | Value | \`code\` |\n|:--|--:|:-:|\n| retry budget | 12 | a \`b\` c |\n| 3 | - | |\n`,
    );
    const measure = () =>
      cells(slide, "table, th, td").map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      });
    const directed = measure();
    for (const cell of cells(slide, "th, td")) cell.removeAttribute("dir");
    expect(directed).toEqual(measure());
  });

  test("a table cut into pages keeps the direction of its repeated header", () => {
    const rows = Array.from({ length: 40 }, (_, i) => `| ${ARABIC} | ${i} |`).join("\n");
    const plan = sectionize(parseMarkdown(`## T\n\n| ${ARABIC} | n |\n|---|---|\n${rows}\n`));
    const pages = paginateSlide(buildSlide(plan.sections[0]!), { size: SIZE });
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      Object.assign(page.style, { width: `${SIZE.width}px`, height: `${SIZE.height}px` });
      document.body.append(page);
      const head = page.querySelector("th")!;
      expect(drawn(head, "السعر").left).toBeGreaterThan(drawn(head, "اليوم").left);
      page.remove();
    }
  });

  test("the front matter table reads each cell in its own direction", () => {
    const table = frontMatterTable([{ key: "title", value: ARABIC }]);
    table.style.width = "600px";
    document.body.append(table);
    const value = table.querySelector("td")!;
    expect(drawn(value, "السعر").left).toBeGreaterThan(drawn(value, "اليوم").left);
  });
});
