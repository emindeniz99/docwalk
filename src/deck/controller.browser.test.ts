import { afterEach, describe, expect, test } from "vitest";
import { clonePages, createDeckController } from "./controller";

afterEach(() => {
  document.body.replaceChildren();
});

/** A stage shaped like the deck's `.slides`: paginated sections plus a sibling overlay. */
function stageWith(pages: { id: string; page: number; text: string }[]) {
  const stage = document.createElement("div");
  stage.className = "slides";
  const sections = pages.map(({ id, page, text }) => {
    const section = document.createElement("section");
    section.dataset["docwalkId"] = id;
    section.dataset["page"] = String(page);
    section.dataset["title"] = id;
    section.innerHTML = `<div class="docwalk-slide"><p>${text}</p></div>`;
    return section;
  });
  // The pen layer lives in the stage too; it is not a slide.
  const overlay = document.createElement("div");
  overlay.className = "docwalk-annotate";
  stage.append(...sections, overlay);
  document.body.append(stage);
  return { stage, sections };
}

const reveal = {
  getIndices: () => ({ h: 0 }),
  slide() {},
  next() {},
  prev() {},
  on() {},
  off() {},
};

describe("clonePages: what the exporters receive", () => {
  test("every slide arrives once, in deck order, with its own address", () => {
    const { stage, sections } = stageWith([
      { id: "intro", page: 1, text: "A" },
      { id: "design", page: 1, text: "B" },
      { id: "design", page: 2, text: "C" },
    ]);
    const pages = clonePages(createDeckController(reveal, sections, stage));
    expect(pages.map((p) => p.info.address)).toEqual(["intro/1", "design/1", "design/2"]);
    expect(pages.map((p) => p.element.textContent)).toEqual(["A", "B", "C"]);
  });

  test("the exporters mutate copies, never the live deck the audience is watching", () => {
    // printDeck and exportPng strip reveal's styles and blocked images from what they get.
    const { stage, sections } = stageWith([{ id: "intro", page: 1, text: "Live" }]);
    const [page] = clonePages(createDeckController(reveal, sections, stage));
    expect(page?.element).not.toBe(sections[0]);
    page?.element.replaceChildren();
    expect(sections[0]?.textContent).toBe("Live");
  });

  test("a slide whose page left the stage fails loudly instead of vanishing from the export", () => {
    const { stage, sections } = stageWith([
      { id: "intro", page: 1, text: "A" },
      { id: "gone", page: 1, text: "B" },
    ]);
    const controller = createDeckController(reveal, sections, stage);
    sections[1]?.remove();
    expect(() => clonePages(controller)).toThrow(/gone\/1/);
  });
});

/** A controller over `pages` that records where reveal.js was sent. */
function deckOf(pages: { id: string; page: number; text: string }[]) {
  const { stage, sections } = stageWith(pages);
  const shown: number[] = [];
  const deck = { ...reveal, slide: (h: number) => void shown.push(h) };
  return { controller: createDeckController(deck, sections, stage), shown };
}

describe("goTo: an address whose page is gone", () => {
  const RULES = [
    { id: "intro", page: 1, text: "A" },
    // A heading's own anchor is its section's id, as in the real deck.
    { id: "rules", page: 1, text: '<b id="user-content-rules">B</b>' },
    { id: "rules", page: 2, text: "C" },
    { id: "next", page: 1, text: 'See <b id="user-content-detail">D</b>' },
  ];

  test("a page past the last opens the section's last page, so a link to page 3 lands where that text went", () => {
    // Columns (decision 203), an edit or another screen can leave a section
    // with fewer pages than the link counted. The first page, which the
    // heading's anchor used to win, holds the text furthest from it.
    const { controller, shown } = deckOf(RULES);
    expect(controller.goTo("rules/3")).toBe(true);
    expect(shown).toEqual([2]);
  });

  test("a missing page between two others opens the one before it, as a follower does", () => {
    const { controller, shown } = deckOf([
      { id: "rules", page: 1, text: "A" },
      { id: "rules", page: 4, text: "B" },
    ]);
    expect(controller.goTo("rules/3")).toBe(true);
    expect(shown).toEqual([0]);
  });

  test("a sub-heading's anchor still opens the page that holds it, and an unknown address nothing", () => {
    const { controller, shown } = deckOf(RULES);
    expect(controller.goTo("detail/1")).toBe(true);
    expect(controller.goTo("rules")).toBe(true);
    expect(shown).toEqual([3, 1]);
    expect(controller.goTo("nowhere/2")).toBe(false);
    expect(controller.goTo("nowhere")).toBe(false);
    expect(shown).toEqual([3, 1]);
  });
});
