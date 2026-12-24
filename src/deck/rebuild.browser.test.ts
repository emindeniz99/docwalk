import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { cdp, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import type { DeckController } from "./controller";
import { Deck } from "./Deck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const DOC = "## One\n\nAlpha.\n\n## Two\n\nBeta.\n\n## Three\n\nGamma.\n";

function mountDeck(markdown: string) {
  const container = document.createElement("div");
  Object.assign(container.style, { display: "grid", width: "1280px", height: "800px" });
  document.body.append(container);
  root = createRoot(container);
  const readies: DeckController[] = [];
  const onReady = (c: DeckController | null) => {
    if (c) readies.push(c);
  };
  const show = (md: string) =>
    act(() => root!.render(h(Deck, { plan: sectionize(parseMarkdown(md), "auto"), onReady })));
  show(markdown);
  const ready = async (n: number) => {
    await expect
      .poll(() => readies.length, { timeout: 20_000, interval: 10 })
      .toBeGreaterThanOrEqual(n);
  };
  return { container, show, ready, readies };
}

describe("a rebuild while the deck has keyboard focus", () => {
  // reveal.js takes keys only while focus is inside its element, and a
  // rebuild replaces that element. While presenting, a rebuild comes from an
  // agent write, a file changed on disk or a language switch; focus fell to
  // <body> and the next clicker press or arrow key did nothing.
  test("focus moves to the new deck and the arrow keys keep stepping slides", async () => {
    const deck = mountDeck(DOC);
    await deck.ready(1);
    const first = deck.container.querySelector<HTMLElement>(".reveal")!;
    act(() => first.focus());

    deck.show(DOC.replace("Beta.", "Beta, edited."));
    await deck.ready(2);
    const rebuilt = deck.container.querySelector<HTMLElement>(".reveal")!;
    expect(rebuilt).not.toBe(first);
    expect(document.activeElement).toBe(rebuilt);

    const controller = deck.readies.at(-1)!;
    const before = controller.current()!.index;
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => controller.current()!.index).toBe(before + 1);
  });

  test("a deck that did not have focus does not take it on a rebuild", async () => {
    // The author is typing in the editor; a rebuild must not steal the caret.
    const deck = mountDeck(DOC);
    await deck.ready(1);
    const input = document.createElement("input");
    document.body.append(input);
    act(() => input.focus());
    deck.show(DOC.replace("Beta.", "Beta, edited."));
    await deck.ready(2);
    expect(document.activeElement).toBe(input);
  });
});

describe("a rebuild while the screen is black", () => {
  // B or . blacks the screen so the room looks at the speaker. An agent's write or a file
  // changed on disk rebuilt the deck and put the slide back on the wall.
  const black = (deck: ReturnType<typeof mountDeck>) => {
    const cover = deck.container.querySelector(".reveal .pause-overlay");
    return cover !== null && getComputedStyle(cover).visibility === "visible";
  };

  test("it stays black throughout, and the next key shows the new slides", async () => {
    const deck = mountDeck(DOC);
    await deck.ready(1);
    act(() => deck.container.querySelector<HTMLElement>(".reveal")!.focus());
    await userEvent.keyboard("b");
    await expect.poll(() => black(deck)).toBe(true);

    let lit = false;
    let watching = true;
    const watch = () => {
      if (!black(deck)) lit = true;
      if (watching) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    deck.show(DOC.replace("Beta.", "Beta, edited."));
    await deck.ready(2);
    // One more while it is still black.
    deck.show(DOC.replace("Beta.", "Beta, edited twice."));
    await deck.ready(3);
    await new Promise((resolve) => setTimeout(resolve, 100));
    watching = false;
    expect(lit).toBe(false);
    expect(deck.container.querySelectorAll(".pause-overlay")).toHaveLength(1);
    // The button that lifts it is there, in the UI language, as on any deck.
    expect(deck.container.querySelector(".resume-button")?.textContent).toBe("Resume presentation");

    // reveal.js fades the cover for a second.
    await userEvent.keyboard("b");
    await expect.poll(() => black(deck), { timeout: 5000 }).toBe(false);
    deck.show(DOC.replace("Beta.", "Beta, in the light."));
    await deck.ready(4);
    expect(black(deck)).toBe(false);
  });
});

describe("a deck that a rebuild replaced", () => {
  // Every pause in typing rebuilds the deck. reveal.js 6.0.2 never clears the
  // interval it starts to undo stray scrolling, and that timer held every slide
  // of every earlier deck: an hour of editing a long document filled the tab's memory.
  test("is let go: nothing keeps its slides in memory", async () => {
    const deck = mountDeck(DOC);
    await deck.ready(1);
    const old = new WeakRef(deck.container.querySelector(".reveal")!);
    // Two rebuilds: the first alone could leave the old deck in a "previous" field.
    for (const [n, word] of ["one", "two"].entries()) {
      deck.show(DOC.replace("Beta.", `Beta ${word}.`));
      await deck.ready(n + 2);
    }
    // This test's own list of controllers would hold their slides.
    deck.readies.length = 0;
    await expect
      .poll(
        async () => {
          await (cdp() as unknown as { send(method: string): Promise<unknown> }).send(
            "HeapProfiler.collectGarbage",
          );
          return old.deref() === undefined;
        },
        { timeout: 10_000, interval: 250 },
      )
      .toBe(true);
  });
});
