import mermaid from "mermaid";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { m } from "../paraglide/messages.js";
import { parseMarkdown } from "../sectioning/sectionize";
import { DocumentView } from "../shell/DocumentView";
import { DRAW_LIMIT_MS, renderDiagram, renderDiagrams } from "./mermaid";
import { countDraws, DIAGRAM_PAIRS } from "./testDiagrams";

// The deck renders behind the document view and the map, and a rebuild starts
// while the last build still renders, so diagrams of several callers reach
// Mermaid at once. Mermaid parses into module state that all of them share
// (decision 216).

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function newHost({ hidden = false } = {}): HTMLElement {
  const host = document.createElement("figure");
  host.hidden = hidden;
  document.body.append(host);
  return host;
}

/** A root holding one ```mermaid block per source, as rendered Markdown has them. */
function rootWith(...sources: string[]): HTMLElement {
  const root = document.createElement("div");
  for (const source of sources) {
    const code = document.createElement("code");
    code.className = "language-mermaid";
    code.textContent = source;
    const pre = document.createElement("pre");
    pre.append(code);
    root.append(pre);
  }
  document.body.append(root);
  return root;
}

/** Whose words a picture shows, and how many elements it has: a clean draw of one source always gives the same. */
const content = (host: HTMLElement) => ({
  words: (host.innerHTML.match(/\w*(?:One|Two)(?![a-z])/g) ?? []).toSorted().join(" "),
  elements: host.querySelectorAll("svg *").length,
});

/** Draws `source` in a new host, past the cache, and reports what the reader sees there. */
async function draw(source: string) {
  const host = newHost();
  const { ok, error } = await renderDiagram(host, source, { reuse: false });
  return ok ? content(host) : { error };
}

/** `turns` microtasks: where the second caller lands between two steps of the first one's parse. */
async function microtasks(turns: number) {
  for (let i = 0; i < turns; i++) await Promise.resolve();
}

describe("diagrams of several callers at once", () => {
  test("every diagram type Mermaid ships has a pair to check", async () => {
    // A type a Mermaid upgrade adds must come with a pair, or the next test says nothing about it.
    await draw("flowchart LR\n  a --> b");
    const types = mermaid.getRegisteredDiagramsMetadata().map(({ id }) => id);
    expect(Object.keys(DIAGRAM_PAIRS).toSorted()).toEqual(
      types.filter((id) => id !== "error" && id !== "---").toSorted(),
    );
  });

  test.each(Object.entries(DIAGRAM_PAIRS))(
    "%s: two diagrams drawn at once each show their own content",
    async (_type, [one, two]) => {
      // An error is the lucky case. For most types the first picture came out
      // with the second one's nodes or title and no note at all.
      const alone = [await draw(one), await draw(two)];
      expect(alone[0]).not.toHaveProperty("error");
      for (const turns of [1, 2, 4]) {
        const first = draw(one);
        await microtasks(turns);
        expect(await Promise.all([first, draw(two)]), `${turns} microtasks apart`).toEqual(alone);
      }
    },
  );

  test("a diagram keeps its title while one of another type is parsed", async () => {
    // Titles are one variable for all types, so types with a parse state of their own mixed too.
    const titled = "flowchart LR\n  accTitle: Request One\n  a --> b";
    const host = newHost();
    const first = renderDiagram(host, titled);
    await microtasks(2);
    await draw("pie title Traffic Two\n  Reads : 7");
    await first;
    expect(host.querySelector("svg > title")?.textContent).toBe("Request One");
  });

  test("two views of one document draw each diagram once", async () => {
    // The view that waited finds the picture in the cache instead of drawing it a second time.
    const sources = ["flowchart LR\n  once --> only", "gitGraph\n  commit\n  branch once"];
    const render = countDraws();
    const views = [rootWith(...sources), rootWith(...sources)];
    const results = await Promise.all(views.map((view) => renderDiagrams(view)));
    expect(results.flat().map(({ ok }) => ok)).toEqual([true, true, true, true]);
    expect(render).toHaveBeenCalledTimes(2);
  });

  test("a diagram that fails lets the next one draw", async () => {
    const [broken, next] = await Promise.all([
      renderDiagram(newHost(), "flowchart LR\n  a -->"),
      renderDiagram(newHost(), "flowchart LR\n  after --> failure"),
    ]);
    expect([broken.ok, next.ok]).toEqual([false, true]);
  });

  test("a build replaced while its diagram waited does not draw it", async () => {
    const render = countDraws();
    let replaced = false;
    const current = renderDiagram(newHost(), "flowchart LR\n  current --> build");
    const stale = renderDiagrams(rootWith("flowchart LR\n  stale --> build"), () => replaced);
    replaced = true;
    await Promise.all([current, stale]);
    expect(render).toHaveBeenCalledTimes(1);
  });

  test("the document view draws no more of a document that was replaced", async () => {
    // It used to draw every diagram of the old document first, and now the new one would wait for them.
    const { render: real } = mermaid.mermaidAPI;
    const render = countDraws();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    render.mockImplementationOnce(async (...args) => {
      await held;
      return real(...args);
    });
    const page = (name: string) =>
      parseMarkdown(
        [1, 2, 3]
          .map((n) => `\`\`\`mermaid\nflowchart LR\n  ${name}${n} --> x\n\`\`\`\n`)
          .join("\n"),
      );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const onRendered = vi.fn<() => void>();
    root.render(h(DocumentView, { root: page("old"), onRendered }));
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    root.render(h(DocumentView, { root: page("new"), onRendered }));
    await vi.waitFor(() => expect(container.textContent).toContain("new2"));
    release();
    await vi.waitFor(() => expect(onRendered).toHaveBeenCalled(), 10_000);
    root.unmount();
    expect(render.mock.calls.map(([, source]) => /(?:old|new)\d/.exec(source)?.[0])).toEqual([
      "old1",
      "new1",
      "new2",
      "new3",
    ]);
  });

  test("a diagram on the screen goes before the ones that wait in a hidden view", async () => {
    // The deck is hidden behind the document view and the map, and it asks for its diagrams first.
    const order: string[] = [];
    const drawn = async (name: string, hidden: boolean) => {
      await renderDiagram(newHost({ hidden }), `flowchart LR\n  ${name} --> order`);
      order.push(name);
    };
    await Promise.all([
      drawn("running", true),
      drawn("deck1", true),
      drawn("deck2", true),
      drawn("page", false),
    ]);
    expect(order).toEqual(["running", "page", "deck1", "deck2"]);
  });

  test("a diagram that never comes back gives way after the limit, with a note", async () => {
    // Rule 3 and rule 5: Mermaid cannot be stopped from outside. Before, its own queue waited on
    // such a diagram for ever, and with it every later diagram of the page.
    await draw("flowchart LR\n  warm --> up");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The parse loads the code of the diagram's type, here on a connection that stalls.
    let arrive = () => {};
    const code = new Promise<void>((resolve) => (arrive = resolve));
    const api = mermaid.mermaidAPI;
    const parse = vi.fn<typeof api.getDiagramFromText>(api.getDiagramFromText);
    parse.mockImplementationOnce(async (...args) => {
      await code;
      return api.getDiagramFromText(...args);
    });
    vi.spyOn(mermaid, "mermaidAPI", "get").mockReturnValue({ ...api, getDiagramFromText: parse });
    const stuck = newHost();
    const first = renderDiagram(stuck, "flowchart LR\n  a[Never]");
    const next = newHost();
    const second = renderDiagram(next, "flowchart LR\n  next --> one");
    await vi.waitFor(() => expect(parse).toHaveBeenCalled());
    expect(next.childElementCount).toBe(0);
    await vi.advanceTimersByTimeAsync(DRAW_LIMIT_MS);
    expect((await first).ok).toBe(false);
    expect((await second).ok).toBe(true);
    const note = m.diagram_error({ reason: m.diagram_too_slow() });
    expect(stuck.querySelector(".docwalk-diagnostic")?.textContent).toBe(note);
    expect(stuck.querySelector("pre")?.textContent).toContain("Never");
    // The code may still arrive. The note stays: the pages were measured with it.
    arrive();
    await microtasks(50);
    expect(stuck.querySelector(".docwalk-diagnostic")?.textContent).toBe(note);
  });
});
