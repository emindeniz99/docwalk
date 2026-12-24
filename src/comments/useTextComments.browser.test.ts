import { createElement as h, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import type { DeckController } from "../deck/controller";
import { purifyHtml } from "../deck/purify";
import { nodesToHtml } from "../render/toHtml";
import { headingIds, parseMarkdown, sectionize } from "../sectioning/sectionize";
import { buildAnchorIndex } from "./anchors";
import { quoteAt } from "./quotes";
import { textUnderHeadings } from "./quoteText";
import { SelectionButton } from "./SelectionButton";
import type { Anchor, DocComment } from "./types";
import { useTextComments } from "./useTextComments";

/**
 * The parts of a comment on words that a reader meets on the page (decision 208):
 * which selection offers the button, where the button stands, and what a click on
 * tinted words does. `e2e/text-comments.spec.ts` goes through the app; each case
 * here is one the app could lose without that file noticing.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

const DOC = `## Storage

We keep every entry in [one table](#rows). Writes go to the primary.

<details><summary>More about it</summary>Hidden words.</details>

---

The second slide has other words.
`;

const root = parseMarkdown(DOC);
const plan = sectionize(root);
const index = buildAnchorIndex(root, plan, textUnderHeadings(root, plan, null, DOC));
const TEXT = index.textUnder!("storage");

const on = (words: string, id = words): DocComment => {
  const at = TEXT.indexOf(words);
  const quote = quoteAt(TEXT, at, at + words.length)!;
  return {
    id,
    anchor: { kind: "heading", slug: "storage", quote },
    text: id,
    created: 1,
    updated: 1,
    resolved: false,
  };
};

const onPick = vi.fn<(anchor: Anchor) => void>();
const onOpen = vi.fn<(comment: DocComment) => void>();
let picked: ReturnType<typeof useTextComments>["picked"] = null;
let changeSlide: (() => void) | null = null;
let stage: HTMLElement;
let app: Root;

function Harness({ comments }: { comments: DocComment[] }) {
  const [controller] = useState(
    () =>
      ({
        stage: () => stage,
        onChange: (listener: () => void) => {
          changeSlide = listener;
          return () => {};
        },
      }) as unknown as DeckController,
  );
  const text = useTextComments({
    controller,
    article: null,
    index,
    comments,
    active: null,
    enabled: true,
    picking: true,
    onPick,
    onOpen,
  });
  useEffect(() => {
    picked = text.picked;
  });
  return text.picked && h(SelectionButton, { range: text.picked.range, onPress: text.pick });
}

/** Two slides of one section in a deck pane, the second hidden the way reveal.js hides it: boxes kept. */
beforeEach(() => {
  const page = (nodes: typeof root.children) => {
    const section = document.createElement("section");
    section.dataset["docwalkId"] = "storage";
    section.style.display = "block";
    section.append(purifyHtml(nodesToHtml(nodes, { headingIds: headingIds(root) })));
    return section;
  };
  const cut = root.children.findIndex((node) => node.type === "thematicBreak");
  stage = document.createElement("div");
  stage.append(page(root.children.slice(0, cut)), page(root.children.slice(cut + 1)));
  (stage.lastElementChild as HTMLElement).hidden = true;
  const pane = document.createElement("div");
  pane.className = "docwalk-deck-pane";
  pane.style.cssText =
    "position:fixed; left:100px; top:50px; width:600px; height:400px; overflow:auto";
  pane.append(stage);
  const host = document.createElement("div");
  document.body.append(pane, host);
  app = createRoot(host);
});

afterEach(() => {
  app.unmount();
  getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  vi.clearAllMocks();
  changeSlide = null;
});

const show = async (comments: DocComment[] = []) => {
  app.render(h(Harness, { comments }));
  await vi.waitFor(() => expect(changeSlide).not.toBeNull());
  await vi.waitFor(() => expect(tinted()).toHaveLength(comments.length));
};

const tinted = () =>
  [...((CSS.highlights.get("docwalk-comment-words") ?? []) as Iterable<Range>)]
    .map(String)
    .filter(Boolean);

function rangeOf(words: string): Range {
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const at = node.data.indexOf(words);
    if (at === -1) continue;
    const range = new Range();
    range.setStart(node, at);
    range.setEnd(node, at + words.length);
    return range;
  }
  throw new Error(`${words} is not on the page`);
}

const select = (words: string) => {
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(rangeOf(words));
};
/** A click in the middle of `words`, on the element that is there. */
const clickOn = (words: string) => {
  const box = rangeOf(words).getBoundingClientRect();
  const [clientX, clientY] = [box.left + box.width / 2, box.top + box.height / 2];
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, clientX, clientY });
  document.elementFromPoint(clientX, clientY)!.dispatchEvent(event);
  return event;
};
const button = () => document.querySelector<HTMLElement>(".docwalk-selection-comment");
const settled = () => new Promise((resolve) => setTimeout(resolve, 300));
const press = (init: KeyboardEventInit, target: Element = document.body) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));

describe("the selection", () => {
  test("goes with its slide: the words are still selected, out of sight", async () => {
    await show();
    select("every entry");
    await vi.waitFor(() => expect(picked).not.toBeNull());
    (stage.firstElementChild as HTMLElement).hidden = true;
    changeSlide!();
    await vi.waitFor(() => expect(picked).toBeNull());
    expect(String(getSelection())).toBe("every entry");
  });

  test("goes with its pane when another view takes the screen", async () => {
    // Left in hand, the shortcut and the palette would comment on words nobody sees.
    await show();
    select("every entry");
    await vi.waitFor(() => expect(picked).not.toBeNull());
    stage.parentElement!.style.display = "none";
    changeSlide!();
    await vi.waitFor(() => expect(picked).toBeNull());
  });

  test("stays the palette's when its search field takes it", async () => {
    await show();
    select("every entry");
    await vi.waitFor(() => expect(picked).not.toBeNull());
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.append(document.createElement("input"));
    document.body.append(dialog);
    dialog.querySelector("input")!.focus();
    getSelection()!.removeAllRanges();
    await settled();
    expect(picked).not.toBeNull();
  });

  test("takes the shortcut by the key's place or by its letter", async () => {
    // M sits elsewhere on AZERTY and Turkish F, and Option+M types µ on a Mac.
    await show();
    select("every entry");
    const keys = { ctrlKey: true, altKey: true };
    press({ ...keys, code: "KeyM", key: "µ" });
    press({ ...keys, code: "Semicolon", key: "m" });
    press({ ...keys, code: "Semicolon", key: "M" });
    expect(onPick).toHaveBeenCalledTimes(3);
    press({ ...keys, code: "KeyN", key: "n" });
    press({ ctrlKey: true, code: "KeyM", key: "m" });
    press({ altKey: true, code: "KeyM", key: "m" });
    expect(onPick).toHaveBeenCalledTimes(3);
  });

  test("does not replace the words in hand from the box the comment is written in", async () => {
    // A script or a screen reader can select words on the page while the box has the focus, and
    // AltGr+M, which types µ on some keyboards, reads as Ctrl+Alt+M on Windows.
    await show();
    select("every entry");
    const box = document.createElement("textarea");
    document.body.append(box);
    press({ ctrlKey: true, altKey: true, code: "KeyM", key: "µ" }, box);
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("a click on tinted words", () => {
  test("opens the comment, on the shortest words where several overlap", async () => {
    // The longer comment can be reached beside them; the shorter one nowhere else.
    await show([
      on("We keep every entry in", "long"),
      on("every", "short"),
      on("keep every", "mid"),
    ]);
    clickOn("every");
    expect(onOpen.mock.calls.map(([c]) => c.id)).toEqual(["short"]);
    clickOn("We");
    expect(onOpen.mock.calls.map(([c]) => c.id)).toEqual(["short", "long"]);
  });

  test("leaves a link a link, and a summary the control of its details", async () => {
    await show([on("one table"), on("More about")]);
    clickOn("one table");
    clickOn("More about");
    expect(onOpen).not.toHaveBeenCalled();
    expect(stage.querySelector("details")!.open).toBe(true);
  });

  test("that ends a selection selects", async () => {
    await show([on("every entry")]);
    select("keep every");
    clickOn("every entry");
    expect(onOpen).not.toHaveBeenCalled();
  });

  test("never reaches the words of a slide nobody sees", async () => {
    await show([on("second slide")]);
    const hidden = stage.lastElementChild as HTMLElement;
    // reveal.js stacks its slides: the hidden one lies under the one on screen.
    hidden.style.cssText += "; position:absolute; top:0; left:0; visibility:visible";
    clickOn("second slide");
    expect(onOpen).not.toHaveBeenCalled();
    hidden.hidden = false;
    clickOn("second slide");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

test("the tint comes back when a late change replaces the text under it", async () => {
  // Code colours arrive after the page shows, and take the ranges' text nodes with them.
  await show([on("every entry")]);
  const p = stage.querySelector("p")!;
  p.innerHTML = p.innerHTML.replace("We keep", "<span>We</span> keep");
  expect(tinted()).toEqual([]);
  await vi.waitFor(() => expect(tinted()).toEqual(["every entry"]));
});

describe("the button beside the words", () => {
  const pane = () => stage.parentElement!;
  const boxes = () => ({
    words: getSelection()!.getRangeAt(0).getBoundingClientRect(),
    button: button()!.getBoundingClientRect(),
    pane: pane().getBoundingClientRect(),
  });
  const shown = () => getComputedStyle(button()!).visibility;

  test("stands below them, above them at the pane's foot, and nowhere when neither fits", async () => {
    // The window has room under the pane, over the status bar: the button stays out of it.
    await show();
    select("every entry");
    await vi.waitFor(() => expect(button()).not.toBeNull());
    expect(shown()).toBe("visible");
    expect(boxes().button.top).toBeGreaterThanOrEqual(boxes().words.bottom);

    pane().style.height = `${boxes().words.bottom - boxes().pane.top + 10}px`;
    await vi.waitFor(() => expect(boxes().button.bottom).toBeLessThanOrEqual(boxes().words.top));
    expect(shown()).toBe("visible");
    expect(boxes().button.top).toBeGreaterThanOrEqual(boxes().pane.top);

    pane().scrollTop = boxes().words.top - boxes().pane.top - 4;
    pane().style.height = `${boxes().words.height + 12}px`;
    await vi.waitFor(() => expect(shown()).toBe("hidden"));
  });

  test("follows them when the page scrolls, and goes when they leave it", async () => {
    stage.style.paddingBottom = "2000px";
    await show();
    select("every entry");
    await vi.waitFor(() => expect(button()).not.toBeNull());
    const before = boxes();
    pane().scrollTop = 20;
    await vi.waitFor(() =>
      expect(boxes().button.top - boxes().words.top).toBeCloseTo(
        before.button.top - before.words.top,
        0,
      ),
    );
    expect(boxes().words.top).toBeCloseTo(before.words.top - 20, 0);

    // The deck scales its slide after its pane has its new size, and says so with a resize.
    stage.style.transform = "translateY(60px)";
    window.dispatchEvent(new Event("resize"));
    await vi.waitFor(() =>
      expect(boxes().button.top - boxes().words.top).toBeCloseTo(
        before.button.top - before.words.top,
        0,
      ),
    );
    pane().scrollTop = 1000;
    await vi.waitFor(() => expect(shown()).toBe("hidden"));
  });
});
