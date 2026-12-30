import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import "../editor/editor.css";
import { buildSlides } from "../deck/slides";
import { editorExtensions } from "../editor/extensions";
import { renderFrames } from "../map/frames";
import { mapPlan } from "../map/layout";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { DocumentView, type DocumentTarget } from "./DocumentView";

/**
 * Where front matter shows (decision 217): as GitHub's table in the document
 * view and on the map, on no slide. The values are the author's text, never
 * markup (rule 5).
 */

const REST = "# Use Postgres\n\n## Context\n\nWe need a database.\n";
const DOC = `---\nstatus: superseded\ndeciders:\n  - A\n  - B\n---\n\n${REST}`;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

function pane(height = 600) {
  const el = document.createElement("div");
  el.className = "docwalk-document-pane";
  Object.assign(el.style, { width: "900px", height: `${height}px` });
  document.body.append(el);
  return el;
}

async function openDocument(markdown: string, scrollTarget: DocumentTarget | null = null) {
  const el = pane(300);
  const root: Root = createRoot(el);
  cleanups.push(() => root.unmount());
  let shown: HTMLElement | null = null;
  const show = (md: string) => {
    shown = null;
    root.render(
      h(DocumentView, {
        root: parseMarkdown(md),
        scrollTarget,
        onRendered: (article) => {
          shown = article;
        },
      }),
    );
    return expect.poll(() => shown, { timeout: 20_000 }).toBeTruthy();
  };
  await show(markdown);
  return { el, show, article: () => shown! };
}

const cells = (scope: ParentNode) =>
  [...scope.querySelectorAll(".docwalk-front-matter tr")].map((row) =>
    [...row.children].map((cell) => `${cell.tagName} ${cell.textContent}`),
  );
const ROWS = [
  ["TH status", "TD superseded"],
  ["TH deciders", "TD - A\n- B"],
];

describe("the document view", () => {
  test("shows the table above the title, and none once the block is gone", async () => {
    const { el, show } = await openDocument(DOC);
    expect(cells(el)).toEqual(ROWS);
    const table = el.querySelector(".docwalk-front-matter")!;
    expect(table.getAttribute("aria-label")).toBe("Document information");
    const title = el.querySelector("h1")!;
    expect(table.getBoundingClientRect().bottom).toBeLessThan(title.getBoundingClientRect().top);
    // One line per item, as in the source.
    const list = el.querySelectorAll("td")[1]!;
    expect(getComputedStyle(list).whiteSpace).toBe("pre-wrap");

    await show(REST);
    expect(el.querySelector(".docwalk-front-matter")).toBeNull();
  });

  test("a value is text, whatever it spells, and a long word stays in the page", async () => {
    const html = '<img src=x onerror="window.pwned=1"> **b** [l](javascript:x) https://a.example/';
    const { el } = await openDocument(
      `---\n<script>x</script>: ${html}\nlong: ${"x".repeat(4000)}\n---\n${REST}`,
    );
    expect(cells(el)[0]).toEqual(["TH <script>x</script>", `TD ${html}`]);
    const table = el.querySelector(".docwalk-front-matter")!;
    expect(table.querySelectorAll("img, script, a, strong")).toHaveLength(0);
    expect(el.scrollWidth).toBe(el.clientWidth);
  });

  test("a value that is wholly a web address is a link, under the rules of a document's links", async () => {
    // Why: an ADR's `superseded-by` or `ticket` is an address a reader wants to open, as on
    // GitHub. It takes the sanitizer and the new tab of every link to another site (245).
    const sameSite = `${location.origin}/docs/a.md`;
    const values = [
      "https://a.example/x?q=1&r=%20#s",
      "http://a.example/",
      '"https://a.example/quoted"',
      sameSite,
    ];
    const text = [
      "see https://a.example/",
      "https://a.example/ and more",
      "javascript:alert(1)",
      "ftp://a.example/",
      "mailto:a@a.example",
      "//a.example/",
      "https:a.example",
      "https://",
      "<https://a.example/>",
      "[a](https://a.example/)",
      // The sanitizer keeps no link of this spelling in a document either.
      "HTTPS://A.example/",
    ];
    const rows = [...values, ...text].map((value, i) => `k${i}: ${value}`).join("\n");
    const { el } = await openDocument(`---\n${rows}\nlist:\n  - https://a.example/\n---\n${REST}`);
    const links = [...el.querySelectorAll<HTMLAnchorElement>(".docwalk-front-matter a")];
    expect(links.map((a) => a.textContent)).toEqual([
      "https://a.example/x?q=1&r=%20#s",
      "http://a.example/",
      "https://a.example/quoted",
      sameSite,
    ]);
    // Each in its own row's value cell, and every other value stays as the text it was.
    expect(links.map((a) => a.closest("tr")!.querySelector("th")!.textContent)).toEqual([
      "k0",
      "k1",
      "k2",
      "k3",
    ]);
    const shown = cells(el).map(([, value]) => value!.slice(3));
    expect(shown.slice(values.length, values.length + text.length)).toEqual(text);
    expect(links[0]!.getAttribute("href")).toBe("https://a.example/x?q=1&r=%20#s");
    for (const link of links.slice(0, 3)) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.getAttribute("aria-describedby")).toBeTruthy();
    }
    // This site's own address opens as any link to it does.
    expect(links[3]!.getAttribute("target")).toBeNull();
    expect(el.scrollWidth).toBe(el.clientWidth);
  });

  // Comments on words (decision 208) read the article; words of the table are on no slide.
  test("the table is outside the text comments attach to", async () => {
    const { article } = await openDocument(DOC);
    expect(article().textContent).not.toContain("superseded");
  });

  test("opening at the title starts at the table above it, not under it", async () => {
    const long = `${DOC}\n${"More text.\n\n".repeat(60)}`;
    const { el } = await openDocument(long, { anchor: "use-postgres" });
    expect(el.scrollTop).toBe(0);
    const other = await openDocument(long, { anchor: "context" });
    expect(other.el.scrollTop).toBeGreaterThan(0);
  });
});

describe("the map", () => {
  test("shows the table at the top of the first frame only", () => {
    const host = pane();
    const map = renderFrames(host, mapPlan(parseMarkdown(DOC)));
    cleanups.push(() => map.dispose());
    const [first, second] = map.frames.values();
    expect(cells(first!)).toEqual(ROWS);
    expect(first!.querySelector(".docwalk-slide-body")!.firstElementChild!.tagName).toBe("TABLE");
    expect(cells(second!)).toEqual([]);
  });
});

test("no slide shows it, and the first one is the title", () => {
  const slides = buildSlides(sectionize(parseMarkdown(DOC)));
  expect(slides.map((s) => s.dataset["title"])).toEqual(["Use Postgres", "Context"]);
  expect(slides.map((s) => s.textContent).join()).not.toContain("superseded");
});

test("the source editor mutes the block, which its Markdown parser reads as a heading", () => {
  const view = new EditorView({
    state: EditorState.create({
      doc: DOC,
      extensions: editorExtensions({ label: [], onUpdate: [] }),
    }),
    parent: document.body,
  });
  view.dom.classList.add("docwalk-editor");
  cleanups.push(() => view.destroy());
  const muted = () =>
    [...view.dom.querySelectorAll(".cm-line.dw-front-matter")].map((l) => l.textContent);
  expect(muted()).toEqual(["---", "status: superseded", "deciders:", "  - A", "  - B", "---"]);
  for (const token of view.dom.querySelectorAll(".dw-front-matter *"))
    expect(getComputedStyle(token).fontWeight).toBe("400");

  // A closing fence that is gone makes the lines Markdown again.
  const end = DOC.indexOf("\n---\n");
  view.dispatch({ changes: { from: end, to: end + 4 } });
  expect(muted()).toEqual([]);
});
