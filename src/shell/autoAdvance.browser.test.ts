import { act, createElement as h, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { DeckController, SlideInfo } from "../deck/controller";
import { useAutoAdvance } from "./useAutoAdvance";

/**
 * Advance on a timer (decision 251): when the slides move on their own, and when they must
 * not. A slide that turns under an open diagram, a black screen or a pen loses the presenter's
 * place, so the count waits for each of those and starts over when it ends. The deck is a
 * stand-in here; `e2e/advance.spec.ts` runs the assembled app.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A deck of `count` slides that only keeps its place and tells who listens. */
function fakeDeck(count: number, { loop = false } = {}) {
  let at = 0;
  const listeners = new Set<(slide: SlideInfo) => void>();
  const slides = Array.from({ length: count }, (_, index) => ({ index }) as SlideInfo);
  const show = (to: number) => {
    at = to;
    for (const listener of listeners) listener(slides[at]!);
  };
  const controller = {
    slides: () => slides,
    current: () => slides[at]!,
    // As reveal.js with 241's loop: past the last slide only when the deck loops.
    next: vi.fn<() => void>(() => {
      if (at + 1 < count) show(at + 1);
      else if (loop) show(0);
    }),
    onChange(listener: (slide: SlideInfo) => void) {
      listeners.add(listener);
      listener(slides[at]!);
      return () => listeners.delete(listener);
    },
  } as unknown as DeckController;
  return { controller, at: () => at, show };
}

interface Props {
  controller: DeckController;
  seconds: number | null;
  loop?: boolean;
}

const pane = createRef<HTMLDivElement>();

function Harness({ controller, seconds, loop = false }: Props) {
  useAutoAdvance({ controller, seconds, loop, pane });
  return h("div", { ref: pane }, h("div", { className: "reveal" }));
}

let root: Root | null = null;

function mount(props: Props) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const render = (next: Props) => act(() => root!.render(h(Harness, next)));
  render(props);
  return render;
}

const wait = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);
const reveal = () => document.querySelector<HTMLElement>(".reveal")!;

/** Puts an element on the page as a view or a menu would, and returns how to take it off. */
function open(attributes: Record<string, string>) {
  const el = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  document.body.append(el);
  return () => el.remove();
}

let visibility: DocumentVisibilityState = "visible";
function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("advance on a timer", () => {
  test("each slide stays for the time chosen, and no time chosen moves nothing", () => {
    const deck = fakeDeck(4);
    const render = mount({ controller: deck.controller, seconds: null });
    wait(60);
    expect(deck.at()).toBe(0);
    render({ controller: deck.controller, seconds: 10 });
    wait(9.5);
    expect(deck.at()).toBe(0);
    wait(1);
    expect(deck.at()).toBe(1);
    wait(10);
    expect(deck.at()).toBe(2);
    render({ controller: deck.controller, seconds: null });
    wait(60);
    expect(deck.at()).toBe(2);
  });

  test("it stops at the last slide, and counts again once the reader goes back", () => {
    const deck = fakeDeck(2);
    mount({ controller: deck.controller, seconds: 5 });
    wait(60);
    expect(deck.at()).toBe(1);
    expect(deck.controller.next).toHaveBeenCalledTimes(1);
    deck.show(0);
    wait(4.5);
    expect(deck.at()).toBe(0);
    wait(1);
    expect(deck.at()).toBe(1);
  });

  test("with the loop on it goes round", () => {
    const deck = fakeDeck(2, { loop: true });
    mount({ controller: deck.controller, seconds: 5, loop: true });
    wait(5.25);
    expect(deck.at()).toBe(1);
    wait(5.25);
    expect(deck.at()).toBe(0);
  });

  test("a waiting update prompt does not stop it: it covers no slide and nobody may answer it", () => {
    // The toast is an alertdialog to assistive technology and stays until dismissed
    // (decision 11: it cannot interrupt a talk), a lobby screen's after every release.
    const region = document.createElement("div");
    region.className = "docwalk-toast-region";
    const toast = document.createElement("div");
    toast.setAttribute("role", "alertdialog");
    region.append(toast);
    document.body.append(region);
    const deck = fakeDeck(3);
    mount({ controller: deck.controller, seconds: 5 });
    wait(5.25);
    expect(deck.at()).toBe(1);
  });

  test("a slide changed by hand has its whole time again", () => {
    const deck = fakeDeck(5);
    mount({ controller: deck.controller, seconds: 10 });
    wait(8);
    deck.show(2);
    wait(9.5);
    expect(deck.at()).toBe(2);
    wait(1);
    expect(deck.at()).toBe(3);
  });

  test("a palm that touches and lifts during a stroke does not end it", () => {
    const layer = document.createElement("div");
    layer.className = "docwalk-annotate";
    document.body.append(layer);
    const touch = (type: string, pointerId: number) =>
      layer.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId }));
    const deck = fakeDeck(3);
    mount({ controller: deck.controller, seconds: 5 });
    touch("pointerdown", 7);
    touch("pointerdown", 8);
    touch("pointerup", 8);
    wait(20);
    expect(deck.at()).toBe(0);
    touch("pointerup", 7);
    wait(5.25);
    expect(deck.at()).toBe(1);
  });

  test.each([
    [
      "a black screen",
      () => (reveal().classList.add("paused"), () => reveal().classList.remove("paused")),
    ],
    ["a whiteboard", () => open({ class: "docwalk-annotate", "data-board": "" })],
    ["a diagram's view or tour", () => open({ class: "docwalk-focus" })],
    ["a dialog", () => open({ role: "dialog" })],
    ["a menu", () => open({ role: "menu" })],
    ["a hidden tab", () => (setVisibility("hidden"), () => setVisibility("visible"))],
    [
      "a pen that is drawing",
      () => {
        const layer = document.createElement("div");
        layer.className = "docwalk-annotate";
        document.body.append(layer);
        layer.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 7 }));
        return () =>
          layer.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 7 }));
      },
    ],
  ])("the count waits while there is %s, and starts over when it ends", (_, begin) => {
    const deck = fakeDeck(3);
    mount({ controller: deck.controller, seconds: 10 });
    wait(8);
    const end = begin();
    wait(60);
    expect(deck.at()).toBe(0);
    end();
    wait(9.5);
    expect(deck.at()).toBe(0);
    wait(1);
    expect(deck.at()).toBe(1);
  });
});
