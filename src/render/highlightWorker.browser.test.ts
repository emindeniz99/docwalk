import { afterEach, expect, test } from "vitest";
import { purifyHtml } from "../deck/purify";
import { parseMarkdown } from "../sectioning/sectionize";
import { highlightCode } from "./highlight";
import type { ShikiRequest } from "./shikiTokens";
import { nodesToHtml } from "./toHtml";

/**
 * Decision 43's open budget, through decision 76. A grammar compiles its
 * patterns on its first block: about 300 ms for the fixture's SQL and
 * TypeScript blocks, all of it on the page's thread, ahead of Mermaid's
 * renders, so the deck measured that much later. Shiki now runs in a worker
 * and the page only builds the spans.
 *
 * Its own file: the page keeps one highlighting worker per document, and this
 * test needs the first one to be its own.
 */

const RealWorker = window.Worker;

afterEach(() => {
  window.Worker = RealWorker;
  document.body.replaceChildren();
});

function render(markdown: string): HTMLElement {
  const box = document.createElement("div");
  box.append(purifyHtml(nodesToHtml(parseMarkdown(markdown).children)));
  document.body.append(box);
  return box;
}

/**
 * A worker that loads grammars and answers no block: a regex that never returns. A load
 * runs no document text, so the page waits it out (decision 201) and the block is what
 * keeps the worker silent.
 */
class SilentWorker extends EventTarget {
  static started: SilentWorker[] = [];
  messages: ShikiRequest[] = [];
  terminated = false;
  constructor() {
    super();
    SilentWorker.started.push(this);
  }
  postMessage(message: ShikiRequest): void {
    this.messages.push(message);
    if (message.kind !== "load") return;
    const languages = message.grammars.flat().map((g) => g.name);
    setTimeout(() =>
      this.dispatchEvent(
        new MessageEvent("message", { data: { kind: "loaded", id: message.id, languages } }),
      ),
    );
  }
  terminate(): void {
    this.terminated = true;
  }
}

test("blocks are tokenized in a worker; a worker that never answers is stopped and the next build starts another", async () => {
  window.Worker = SilentWorker as unknown as typeof Worker;
  const box = render("```ts\nconst a = 1;\n```\n");
  const code = box.querySelector("pre > code")!;
  // The deck waits its timeout, then measures with the block plain (decision 76).
  await highlightCode(box, { timeoutMs: 100 });
  expect(code.children.length).toBe(0);
  // The grammar goes to the worker once its chunk has loaded, then the block; the page
  // then stops the worker silent on that block instead of waiting on it.
  await expect
    .poll(() => SilentWorker.started[0]?.messages.some((m) => m.kind === "tokenize"))
    .toBe(true);
  await expect.poll(() => SilentWorker.started[0]?.terminated, { timeout: 10_000 }).toBe(true);
  expect(code.children.length).toBe(0);

  const names: (string | undefined)[] = [];
  window.Worker = class extends RealWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      names.push(options?.name);
    }
  };
  // The block the silent worker kept is remembered and stays plain (decision 76); a new one
  // goes to the new worker.
  const next = render("```ts\nconst b = 2;\n```\n").querySelector("pre > code")!;
  await highlightCode(document.body);
  expect(names).toEqual(["docwalk-shiki"]);
  expect(next.querySelector(".dw-code-keyword")?.textContent).toBe("const");
  expect(next.textContent).toBe("const b = 2;\n");
  expect(code.children.length).toBe(0);
}, 20_000);
