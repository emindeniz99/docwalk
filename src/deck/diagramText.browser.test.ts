import mermaid from "mermaid";
import { afterEach, describe, expect, test, vi } from "vitest";
import { renderDiagram } from "./mermaid";
import { svgOnly } from "./svgOnly";
import { DIAGRAM_PAIRS } from "./testDiagrams";

// Mermaid writes some labels as HTML in a <foreignObject> and links nodes with
// <a>. The sanitizer allows neither, and what it took away left no trace:
// boxes without text, a linked node thrown into the corner (decision 218).

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** Draws `source` as a slide does, beside the SVG Mermaid itself returned for it. */
async function draw(source: string): Promise<{ raw: HTMLElement; shown: HTMLElement }> {
  const api = mermaid.mermaidAPI;
  const raw = document.createElement("div");
  vi.spyOn(mermaid, "mermaidAPI", "get").mockReturnValue({
    ...api,
    render: async (...args) => {
      const result = await api.render(...args);
      raw.innerHTML = result.svg;
      return result;
    },
  });
  const shown = document.createElement("div");
  // Mermaid's text colour: HTML labels take the page's, SVG text the diagram's.
  document.body.style.color = "#333";
  document.body.append(shown);
  const { ok, error } = await renderDiagram(shown, source, { reuse: false });
  if (!ok) throw new Error(error);
  // One after the other in the same place, so positions compare.
  shown.replaceWith(raw);
  return { raw, shown };
}

interface Word {
  word: string;
  colour: string;
  x: number;
  y: number;
}

/** The words the browser really draws: their place and colour, whether HTML or SVG. */
function wordsOnScreen(root: HTMLElement): Word[] {
  document.body.replaceChildren(root);
  const origin = root.querySelector("svg")?.getBoundingClientRect();
  if (!origin) throw new Error("no diagram");
  const words: Word[] = [];
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const parent = node.parentElement as Element;
    if (parent.closest("style, svg > title, svg > desc")) continue;
    const style = getComputedStyle(parent);
    for (const match of (node.textContent ?? "").matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const box = range.getBoundingClientRect();
      // The branch a <switch> does not take has no box (in Chromium, which runs this file).
      if (box.width === 0) continue;
      words.push({
        word: match[0],
        colour: parent instanceof SVGElement ? style.fill : style.color,
        x: box.x + box.width / 2 - origin.x,
        y: box.y + box.height / 2 - origin.y,
      });
    }
  }
  return words;
}

/** The words Mermaid drew that the slide lacks: absent, over 4 px away or in another colour. */
async function wordsLost(source: string): Promise<Word[]> {
  const { raw, shown } = await draw(source);
  const drawn = wordsOnScreen(raw);
  if (drawn.length === 0) throw new Error("Mermaid drew no word: nothing was compared");
  const onSlide = wordsOnScreen(shown);
  return drawn.filter(
    ({ word, colour, x, y }) =>
      !onSlide.some(
        (w) => w.word === word && w.colour === colour && Math.hypot(w.x - x, w.y - y) <= 4,
      ),
  );
}

describe("a slide shows every word Mermaid drew", () => {
  // Over all types, so a Mermaid upgrade that writes a label another way fails here.
  test.each(Object.entries(DIAGRAM_PAIRS))("%s", async (_type, [source]) => {
    expect(await wordsLost(source)).toEqual([]);
  });

  const routes = {
    "event modeling: a name on two lines":
      "eventmodeling\n\ntf 01 cmd Shop.AddAnItemToTheShoppingCartOfTheCustomerWhoIsLoggedIn",
    "event modeling: a box with data":
      "eventmodeling\n\ntf 01 cmd AddItem [[Item]]\n\ndata Item {\n  description: string\n  price: number\n}",
    "venn: text inside a set, with a colour of its own":
      'venn-beta\n  set A["Alpha"]\n    text A1["First thing"]\n    text A2["Second"]\n  set B["Beta"]\n    text B1["Long text that wraps in the circle over lines"]\n  union A,B["Both"]\n  style A1 color:red',
    "architecture: a service with text for an icon":
      'architecture-beta\n  service t "Two words" [Texts]\n  service d(database)[Data]\n  t:R -- L:d',
    "journey: a section and a task that wraps":
      "journey\n  section Go to work\n    Make tea: 5: Me\n    Walk upstairs to work: 3: Me",
    "flowchart: a node with a link":
      'flowchart TB\n  a[Top] --> b[Linked] --> c[End]\n  click b "https://example.com" "tip"',
    "class: a class with a link":
      'classDiagram\n  Top --> Linked\n  link Linked "https://example.com" "tip"',
    "state: a state with a link":
      'stateDiagram-v2\n  [*] --> Top\n  Top --> Linked\n  click Linked "https://example.com" "tip"',
  };
  test.each(Object.entries(routes))("%s", async (_route, source) => {
    expect(await wordsLost(source)).toEqual([]);
  });
});

describe("a formula in a diagram shows its source", () => {
  // Mermaid sets it as MathML in a <foreignObject> in these two types only.
  // Every other type already shows the source, with htmlLabels off.
  test("sequence: actor, message, note and loop", async () => {
    const { shown } = await draw(
      "sequenceDiagram\n  participant a as $$\\alpha^2$$\n  participant b as Bob\n  a->>b: Solve $$\\frac{x}{2}=1$$ now\n  Note over a,b: Note $$y_1$$ here\n  loop while $$z$$\n    b->>a: ok\n  end",
    );
    const words = wordsOnScreen(shown).map(({ word }) => word);
    // The actor's name stands above and below its line.
    expect(words.filter((word) => word === "$$\\alpha^2$$")).toHaveLength(2);
    expect(words).toEqual(expect.arrayContaining(["$$\\frac{x}{2}=1$$", "$$y_1$$", "$$z$$]"]));
  });

  test("class: a member", async () => {
    const { shown } = await draw("classDiagram\n  class Circle {\n    +area $$r^2$$ size\n  }");
    expect(wordsOnScreen(shown).map(({ word }) => word)).toContain("$$r^2$$");
  });
});

describe("a label that is long for its box", () => {
  const longText = "A much longer icon text that has to wrap on several lines and says so";
  const cases = {
    // Mermaid cuts this one after four lines; the text is white, so past the icon it would be lost.
    "architecture icon text": [
      `architecture-beta\n  service t "${longText}" [Text]`,
      ".architecture-service svg",
      longText,
    ],
    "journey task": [`journey\n  section S\n    ${longText}: 3: Me`, "rect.task", longText],
    "event data": [
      `eventmodeling\n\ntf 01 cmd Add [[Item]]\n\ndata Item {\n${Array.from({ length: 14 }, (_, i) => `  field${i}: string\n`).join("")}}`,
      ".em-box rect",
      "Add field0: field5: field13:",
    ],
  } as const;
  test.each(Object.entries(cases))(
    "%s: whole, and inside the box",
    async (_name, [source, box, text]) => {
      const { shown } = await draw(source);
      const words = wordsOnScreen(shown);
      for (const word of text.split(" ")) expect(words.map((w) => w.word)).toContain(word);
      const outer = (shown.querySelector(box) as Element).getBoundingClientRect();
      const labels = [...shown.querySelectorAll("text")].filter((el) =>
        text.startsWith(el.textContent?.trim().split(/\s/)[0] ?? "-"),
      );
      expect(labels.length).toBeGreaterThan(0);
      for (const label of labels) {
        const inner = label.getBoundingClientRect();
        expect(inner.left).toBeGreaterThanOrEqual(outer.left - 1);
        expect(inner.right).toBeLessThanOrEqual(outer.right + 1);
        expect(inner.top).toBeGreaterThanOrEqual(outer.top - 1);
        expect(inner.bottom).toBeLessThanOrEqual(outer.bottom + 1);
      }
    },
  );
});

describe("a hostile label cannot freeze the tab", () => {
  // The first version measured the growing line again for every word and each
  // of its 30 sizes: 4,000 characters took 34 s, and Mermaid lets 50,000 in.
  // Counted, not timed, so a busy machine cannot fail it: `measureText` throws
  // once it was handed more than `limit` characters.
  function limitMeasuring(limit: number) {
    const measure = CanvasRenderingContext2D.prototype.measureText;
    let measured = 0;
    vi.spyOn(CanvasRenderingContext2D.prototype, "measureText").mockImplementation(function (
      this: CanvasRenderingContext2D,
      text,
    ) {
      measured += text.length;
      if (measured > limit) throw new Error(`measured more than ${limit} characters`);
      return measure.call(this, text);
    });
  }
  const word = (i: number) => `w${i.toString(36)}`;
  const label = (html: string, width: number, height: number) =>
    `<foreignObject width="${width}" height="${height}"><div>${html}</div></foreignObject>`;
  const inSvg = (content: string) =>
    `<svg id="m"><style>#m{font-family:serif;font-size:16px}</style>${content}</svg>`;

  test("a journey with 40,000 characters over a section as wide as its 100 tasks", async () => {
    // Different words, so that none is measured for another.
    const title = Array.from({ length: 9_000 }, (_, i) => word(i)).join(" ");
    const tasks = Array.from({ length: 100 }, (_, i) => `    t${i}: 3: Me\n`).join("");
    const source = `journey\n  section ${title}\n${tasks}`;
    expect(source.length).toBeGreaterThan(40_000);
    expect(source.length).toBeLessThan(50_000);
    const host = document.createElement("div");
    document.body.append(host);
    limitMeasuring(source.length);
    expect(await renderDiagram(host, source, { reuse: false })).toEqual({ ok: true });
    for (const last of [word(8_999), "t99"]) expect(host.textContent).toContain(last);
  });

  const labels = {
    "one flat, wide box": label("a ".repeat(25_000), 1e6, 1),
    "one narrow box": label("a ".repeat(25_000), 150, 50),
    "bold inside bold": label("<b>a ".repeat(4_000), 1e6, 1),
    "1,000 labels": label("some words here", 9, 1).repeat(1_000),
    "1,000 labels inside each other": '<foreignObject width="9" height="1"><div>a <svg>'.repeat(
      1_000,
    ),
  };
  test.each(Object.entries(labels))("%s: each word is measured once", (_name, content) => {
    // "some", "words", "here" and a space are the most any of them holds.
    limitMeasuring(14);
    const canvases = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    expect(() => svgOnly(inSvg(content))).not.toThrow();
    expect(canvases).toHaveBeenCalledTimes(1);
  });
});
