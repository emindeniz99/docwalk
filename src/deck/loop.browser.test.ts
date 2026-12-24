import { createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import type { DeckController } from "./controller";
import { Deck } from "./Deck";

/**
 * Loop the deck (decision 241). reveal.js's own `loop` wraps both ways, and a
 * presenter who presses back once too often on the first slide must not land on
 * the last, so these tests drive the real reveal.js in both directions.
 */

let root: Root | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  document.body.replaceChildren();
});

async function mountDeck(markdown: string, loop?: boolean) {
  const container = document.createElement("div");
  Object.assign(container.style, { display: "grid", width: "1280px", height: "800px" });
  document.body.append(container);
  root = createRoot(container);
  const readies: (DeckController | null)[] = [];
  const onReady = (c: DeckController | null) => readies.push(c);
  const plan = sectionize(parseMarkdown(markdown), "auto");
  const show = (on?: boolean) =>
    root!.render(h(Deck, { plan, onReady, ...(on === undefined ? {} : { loop: on }) }));
  show(loop);
  await expect.poll(() => readies.at(-1), { timeout: 20_000 }).toBeTruthy();
  const deck = readies.at(-1)!;
  container.querySelector<HTMLElement>(".reveal")!.focus();
  const at = () => deck.current()?.index;
  const arrow = (side: "left" | "right") =>
    container.querySelector<HTMLButtonElement>(`.controls .navigate-${side}`)!;
  return { deck, at, arrow, show, container, builds: () => readies.length };
}

const THREE = "# One\n\n## Two\n\nText.\n\n## Three\n\nText.\n";

test("without the loop the deck ends on its last slide, as a talk does", async () => {
  const { deck, at, arrow } = await mountDeck(THREE);
  deck.goTo("three");
  deck.next();
  await userEvent.keyboard("{PageDown}");
  expect(at()).toBe(2);
  expect(arrow("right").disabled).toBe(true);
});

test("every way forward from the last slide shows the first, and the progress bar starts over", async () => {
  const { deck, at, arrow, container } = await mountDeck(THREE, true);
  const forward: (() => unknown)[] = [
    () => deck.next(),
    () => userEvent.keyboard("{ArrowRight}"),
    () => userEvent.keyboard("{PageDown}"),
    () => userEvent.keyboard(" "),
    () => arrow("right").click(),
  ];
  // The app's annotation layer sits after the last slide, where reveal's `isLastSlide` looks.
  deck.stage().append(document.createElement("div"));
  const heard: (string | undefined)[] = [];
  deck.onChange((slide) => heard.push(slide.address));
  for (const go of forward) {
    deck.goTo("three");
    expect(arrow("right").disabled).toBe(false);
    await go();
    expect(at()).toBe(0);
    expect(container.querySelector<HTMLElement>(".progress span")!.style.transform).toBe(
      "scaleX(0)",
    );
  }
  expect(heard.at(-1)).toBe("one/1");
  // And on through the deck again.
  deck.next();
  deck.next();
  expect(at()).toBe(2);
});

test("back never wraps: not from the first slide, not after a wrap, and from the last it goes one back", async () => {
  const { deck, at, arrow } = await mountDeck(THREE, true);
  expect(arrow("left").disabled).toBe(true);
  deck.prev();
  await userEvent.keyboard("{ArrowLeft}{PageUp}");
  expect(at()).toBe(0);
  deck.goTo("three");
  deck.next();
  expect(arrow("left").disabled).toBe(true);
  deck.prev();
  await userEvent.keyboard("{ArrowLeft}");
  expect(at()).toBe(0);
  deck.goTo("three");
  deck.prev();
  expect(at()).toBe(1);
});

test("the switch works on the last slide at once, without building the deck again", async () => {
  const { at, deck, arrow, show, builds } = await mountDeck(THREE, false);
  deck.goTo("three");
  show(true);
  await expect.poll(() => arrow("right").disabled).toBe(false);
  show(false);
  await expect.poll(() => arrow("right").disabled).toBe(true);
  deck.next();
  expect(at()).toBe(2);
  show(true);
  await expect.poll(() => arrow("right").disabled).toBe(false);
  deck.next();
  expect(at()).toBe(0);
  expect(builds()).toBe(1);
});

test("a deck of one slide stays on it, and one of two goes round", async () => {
  const one = await mountDeck("# Alone\n\nText.\n", true);
  one.deck.next();
  one.deck.prev();
  expect(one.at()).toBe(0);
  root!.unmount();
  const two = await mountDeck("# One\n\n## Two\n\nText.\n", true);
  for (const index of [1, 0, 1, 0]) {
    two.deck.next();
    expect(two.at()).toBe(index);
  }
  two.deck.prev();
  expect(two.at()).toBe(0);
});
