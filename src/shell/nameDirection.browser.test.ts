import { act, createElement as h, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import "@fontsource-variable/inter";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { CommentsPanel } from "../comments/CommentsPanel";
import type { AnchorIndex } from "../comments/anchors";
import type { CommentsApi } from "../comments/useComments";
import type { DeckController, SlideInfo } from "../deck/controller";
import { paginateSlide } from "../deck/paginate";
import { buildAgenda, buildSlide } from "../deck/slides";
import { SlideOverview } from "../deck/SlideOverview";
import { drawn, fromRight } from "../deck/testDrawn";
import { mapContainer, PANE } from "../map/testMap";
import MapView from "../map/MapView";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { CommandPalette } from "./CommandPalette";
import { Outline } from "./Outline";
import { SectionPicker } from "./SectionPicker";

/**
 * A section's name is the author's text, shown in an app whose own words run from left to
 * right. An Arabic or Hebrew name that holds an English word or a number showed its parts in
 * the wrong order wherever the app named the section (decision 266). Each name now takes the
 * direction of its own text, and the numbers and counters beside it stay where they were.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAME = "الدفع عبر API الجديد";
const WORDS = ["الدفع", "API", "الجديد"];
const HEBREW = "תשלום דרך API חדש";

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function render(element: ReactElement, width = 600): HTMLElement {
  const container = document.createElement("div");
  container.style.width = `${width}px`;
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(element));
  return container;
}

const info = (index: number, title: string, page = 1, text = ""): SlideInfo => ({
  index,
  address: `s${index}/${page}`,
  sectionId: `s${index}`,
  page,
  title,
  flagged: false,
  note: null,
  text,
});

const q = (selector: string, scope: ParentNode = document) =>
  scope.querySelector<HTMLElement>(selector)!;

/** The number stands to the right of every word of the name, where it stood beside an English one. */
function expectAfter(number: DOMRect, el: Element) {
  for (const word of WORDS) expect(number.left).toBeGreaterThan(drawn(el, word).right - 1);
}

describe("the outline", () => {
  const outline = (title: string, width = 260) =>
    render(
      h(Outline, {
        slides: [info(0, title), info(1, "Rollout")],
        current: info(0, title),
        onSelect: () => {},
      }),
      width,
    );

  test("reads each name in its own direction, and keeps the counters in place", () => {
    const el = outline(NAME);
    const title = q(".docwalk-outline-title", el);
    expect(fromRight(title, WORDS)).toEqual(WORDS);
    const [named, english] = [...el.querySelectorAll<HTMLElement>(".docwalk-outline-meta")];
    expect(named!.getBoundingClientRect().right).toBeCloseTo(
      english!.getBoundingClientRect().right,
      0,
    );
    expect(
      fromRight(q(".docwalk-outline-title", outlineAgain(HEBREW)), ["תשלום", "API", "חדש"]),
    ).toEqual(["תשלום", "API", "חדש"]);
  });

  test("a long name is cut at its end, so its first words still show", () => {
    const el = outline(`${NAME} ${NAME} ${NAME}`, 220);
    const title = q(".docwalk-outline-title", el);
    const box = title.getBoundingClientRect();
    expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
    const first = drawn(title, "الدفع");
    expect(first.left).toBeGreaterThanOrEqual(box.left - 1);
    expect(first.right).toBeLessThanOrEqual(box.right + 1);
  });

  function outlineAgain(title: string) {
    act(() => root!.unmount());
    document.body.replaceChildren();
    return outline(title);
  }
});

describe("slides", () => {
  const plan = (markdown: string) => sectionize(parseMarkdown(markdown));

  const show = (slide: HTMLElement) => {
    Object.assign(slide.style, { width: "1280px", height: "720px" });
    document.body.append(slide);
    return slide;
  };

  test("the breadcrumb keeps the order of its path and reads each name in it", () => {
    const [section] = plan(`## Body\n\nText.\n`).sections;
    const slide = show(buildSlide({ ...section!, breadcrumb: ["Overview", NAME, "Part 2"] }));
    const nav = q(".docwalk-breadcrumb", slide);
    expect(nav.textContent).toBe(`Overview › ${NAME} › Part 2`);
    expect(fromRight(nav, WORDS)).toEqual(WORDS);
    for (const word of WORDS) {
      expect(drawn(nav, word).left).toBeGreaterThan(drawn(nav, "Overview").right);
      expect(drawn(nav, word).right).toBeLessThan(drawn(nav, "Part").left);
    }
  });

  test("a title that goes on after a break reads from the right", () => {
    const slide = show(buildSlide(plan(`## ${NAME}\n\na\n\n---\n\nb\n`).sections[1]!));
    expect(fromRight(q(".docwalk-part-title", slide), WORDS)).toEqual(WORDS);
  });

  test("a title repeated on a later page reads from the right too", () => {
    const list = Array.from({ length: 60 }, (_, i) => `- ${i}`).join("\n");
    const pages = paginateSlide(buildSlide(plan(`## ${NAME}\n\n${list}\n`).sections[0]!), {
      size: { width: 1280, height: 720 },
    });
    expect(pages.length).toBeGreaterThan(1);
    expect(fromRight(q(".docwalk-part-title", show(pages[1]!)), WORDS)).toEqual(WORDS);
  });

  test("the agenda reads each entry in its own direction, beside the same numbers", () => {
    const agenda = show(buildAgenda(plan(`## ${NAME}\n\na\n\n## Rollout\n\nb\n`))!);
    const [named, english] = [...agenda.querySelectorAll<HTMLElement>(".docwalk-agenda a")];
    expect(fromRight(named!, WORDS)).toEqual(WORDS);
    expect(named!.getBoundingClientRect().left).toBeCloseTo(
      english!.getBoundingClientRect().left,
      0,
    );
  });
});

describe("the command palette", () => {
  test("reads a name in its own direction, with the page number after it", () => {
    render(
      h(CommandPalette, {
        isOpen: true,
        onOpenChange: () => {},
        slides: [info(0, NAME, 2)],
        commands: [],
        onGoTo: () => {},
      }),
    );
    const item = q('[role="menuitem"]');
    expect(fromRight(item, WORDS)).toEqual(WORDS);
    expectAfter(drawn(item, "· 2"), item);
  });

  test("a hit in the text of a slide reads in the text's direction", async () => {
    render(
      h(CommandPalette, {
        isOpen: true,
        onOpenChange: () => {},
        slides: [info(0, "Ledger", 1, `${NAME} للدفتر`)],
        commands: [],
        onGoTo: () => {},
      }),
    );
    await userEvent.fill(q("input"), "API");
    const snippet = q(".docwalk-palette-snippet");
    expect(fromRight(snippet, ["الدفع", "API", "الجديد"])).toEqual(["الدفع", "API", "الجديد"]);
  });
});

test("the slide overview reads each name in its own direction", async () => {
  const stage = document.createElement("div");
  const page = document.createElement("section");
  page.dataset["docwalkId"] = "s0";
  stage.append(page);
  const controller = {
    stage: () => stage,
    slides: () => [info(0, NAME)],
  } as unknown as DeckController;
  render(
    h(SlideOverview, {
      isOpen: true,
      onOpenChange: () => {},
      controller,
      current: null,
      onGoTo: () => {},
    }),
  );
  await expect.poll(() => q(".docwalk-overview-name")).toBeTruthy();
  const caption = q(".docwalk-overview-caption");
  expect(fromRight(q(".docwalk-overview-name", caption), WORDS)).toEqual(WORDS);
  expect(drawn(caption, "1").right).toBeLessThan(drawn(caption, "الجديد").left);
});

test("the section picker reads each name, continued or not, in its own direction", () => {
  render(
    h(SectionPicker, {
      isOpen: true,
      onOpenChange: () => {},
      sections: [
        { id: "a", title: NAME, continued: false },
        { id: "a-2", title: NAME, continued: true },
      ],
      chosen: new Set(["a"]),
      onApply: () => {},
    }),
  );
  const [plain, continued] = [...document.querySelectorAll(".docwalk-sections-label")];
  expect(fromRight(plain!, WORDS)).toEqual(WORDS);
  expect(fromRight(continued!, WORDS)).toEqual(WORDS);
  expectAfter(drawn(continued!, "continued"), continued!);
});

test("the comments panel reads the section in its headings and its choice in its direction", () => {
  const heading = { slug: "pay", title: NAME, depth: 2 as const, sectionId: "pay" };
  const index: AnchorIndex = {
    headings: [heading],
    bySlug: new Map([["pay", heading]]),
    diagrams: [],
  };
  const api = {
    comments: [
      {
        id: "c1",
        anchor: { kind: "heading", slug: "pay" },
        text: "Ship it.",
        created: 1,
        updated: 1,
        resolved: false,
      },
    ],
    deleted: [],
    ready: true,
    persistent: true,
    unreadable: false,
    author: "",
    offers: [],
  } as unknown as CommentsApi;
  render(
    h(CommentsPanel, {
      isOpen: true,
      onClose: () => {},
      sheet: false,
      api,
      index,
      nodes: new Map(),
      defaultAnchor: { kind: "heading", slug: "pay" },
      focusAnchor: null,
      focusComment: null,
      onShowWords: () => {},
      onWordsDone: () => {},
      onGoTo: () => {},
      sidecarName: "doc.comments.json",
    }),
  );
  expect(fromRight(q(".docwalk-comments-anchor"), WORDS)).toEqual(WORDS);
  expect(fromRight(q(".docwalk-comments-add .docwalk-select-button"), WORDS)).toEqual(WORDS);
});

test("the map says its frame's name in its own direction, and the numbers after it", async () => {
  const container = await mapContainer(PANE);
  root = createRoot(container);
  act(() => root!.render(h(MapView, { root: parseMarkdown(`## ${NAME}\n\na\n\n## Two\n\nb\n`) })));
  const status = () => q('.docwalk-map-status[role="status"]', container);
  // The map says a frame's name when the current frame changes: go on, and back to the first.
  await expect
    .poll(() => q(".docwalk-map-pane", container)?.querySelector("[aria-current]"), {
      timeout: 10_000,
    })
    .toBeTruthy();
  q(".docwalk-map-pane", container).focus();
  await userEvent.keyboard("{ArrowRight}{ArrowLeft}");
  await expect.poll(() => status().textContent).toContain("1 of 2");
  expect(status().textContent).toBe(`${NAME}, 1 of 2`);
  expect(fromRight(status(), WORDS)).toEqual(WORDS);
  expectAfter(drawn(status(), "1 of"), status());
});
