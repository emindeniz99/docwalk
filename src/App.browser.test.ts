import { EditorView } from "@codemirror/view";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, onTestFinished, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "./styles.css";
import { App } from "./App";
import { MARKS_DB } from "./annotate/marksStore";
import { releaseDraft } from "./share/draft";
import { DRAFT_STORAGE_KEY } from "./share/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A short pasted draft keeps the deck small; nothing personal (AGENTS.md rule 10).
const DOC = "# Shell checks\n\n## First point\n\nAlpha.\n\n## Second point\n\nBeta.\n";

let root: Root | null = null;

beforeEach(async () => {
  // These checks are about the desktop edit view, where source and deck sit
  // side by side; a phone shows one of them at a time.
  await page.viewport(1280, 800);
  localStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ markdown: DOC, source: { kind: "paste" } }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  localStorage.clear();
  releaseDraft();
});

async function mountApp() {
  const container = document.createElement("div");
  container.style.height = "800px";
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(App)));
  await expect
    .poll(() => container.querySelector(".docwalk-statusbar")?.textContent, { timeout: 30_000 })
    .toMatch(/\d+ slides/);
  return container;
}

const byLabel = (el: HTMLElement, name: string) =>
  el.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes(text))!;

const option = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLElement>('.docwalk-outline [role="option"]')].find((o) =>
    o.textContent?.includes(text),
  )!;
const address = (el: HTMLElement) => el.querySelector(".docwalk-preview-address")?.textContent;
const markers = (el: HTMLElement) =>
  [...el.querySelectorAll(".dw-note-marker")].map((m) => m.getAttribute("title") ?? "");

describe("leaving present mode", () => {
  // Escape keeps focus on the deck; the Exit button must too, or a keyboard
  // user lands on <body>: the next Tab starts from the top and arrows stop
  // moving slides.
  test("the Exit button leaves keyboard focus on the deck, as Escape does", async () => {
    const el = await mountApp();
    await userEvent.click(button(el, "Present"));
    await expect
      .poll(() => el.querySelector(".docwalk-app")?.getAttribute("data-view"))
      .toBe("present");
    // present() focuses the deck as the view switches; wait for it, so the focus below is
    // the Exit button's and nothing from Present lands after it.
    await expect.poll(() => document.activeElement?.classList.contains("reveal")).toBe(true);
    const exit = el.querySelector<HTMLElement>(".docwalk-exit")!;
    act(() => exit.focus());
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => el.querySelector(".docwalk-app")?.getAttribute("data-view"))
      .toBe("edit");
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.closest(".docwalk-deck-pane")).not.toBeNull();
  });

  // A phone shows source or preview, not both. Coming back to the source pane
  // would hide the deck that holds focus, and the talk the presenter just gave.
  test("on a phone, leaving present mode shows the preview pane, where focus stays", async () => {
    await page.viewport(390, 844);
    const el = await mountApp();
    const app = el.querySelector(".docwalk-app")!;
    expect(app.getAttribute("data-pane")).toBe("source");
    await userEvent.click(button(el, "Present"));
    await expect.poll(() => app.getAttribute("data-view")).toBe("present");
    await expect.poll(() => document.activeElement?.classList.contains("reveal")).toBe(true);
    await userEvent.click(el.querySelector<HTMLElement>(".docwalk-exit")!);
    await expect.poll(() => app.getAttribute("data-view")).toBe("edit");
    expect(app.getAttribute("data-pane")).toBe("preview");
    expect(document.activeElement?.closest(".docwalk-deck-pane")).not.toBeNull();
    expect(el.querySelector<HTMLElement>(".docwalk-deck-pane")!.offsetHeight).toBeGreaterThan(0);
  });

  // Present unmounts the outline and the pane switch, and Chromium resets the
  // page's scroll; the preview pane was selected but the slide sat below the
  // outline, off screen, until the presenter scrolled.
  test("on a phone, the slide is on screen after leaving present mode, not below the outline", async () => {
    await page.viewport(390, 844);
    const el = await mountApp();
    const app = el.querySelector(".docwalk-app")!;
    await userEvent.click(button(el, "Preview"));
    await expect.poll(() => app.getAttribute("data-pane")).toBe("preview");
    await userEvent.click(button(el, "Present"));
    await expect.poll(() => app.getAttribute("data-view")).toBe("present");
    await expect.poll(() => document.activeElement?.classList.contains("reveal")).toBe(true);
    await userEvent.click(el.querySelector<HTMLElement>(".docwalk-exit")!);
    await expect.poll(() => app.getAttribute("data-view")).toBe("edit");
    const slide = () =>
      el.querySelector<HTMLElement>(".docwalk-deck-pane .reveal")!.getBoundingClientRect();
    await expect.poll(() => slide().bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(slide().top).toBeGreaterThanOrEqual(0);
  });
});

const DRAW = '.docwalk-annotate-draw[data-active="true"]';
const activeMarks = (el: HTMLElement) =>
  el.querySelector<SVGSVGElement>(`.docwalk-deck-pane ${DRAW}`)?.children.length ?? -1;

function stroke(el: HTMLElement) {
  const svg = el.querySelector<SVGSVGElement>(`.docwalk-deck-pane ${DRAW}`)!;
  const r = svg.getBoundingClientRect();
  const at = (type: string, f: number) =>
    svg.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        pressure: 0.5,
        clientX: r.left + r.width * (0.2 + 0.4 * f),
        clientY: r.top + r.height * 0.5,
      }),
    );
  at("pointerdown", 0);
  for (let i = 1; i <= 8; i++) at("pointermove", i / 8);
  at("pointerup", 1);
}

/**
 * Waits for the deck that shows `text` and for the pen layer to sit on it.
 * A rebuild puts up the new deck first and moves the layer onto it once
 * the deck is ready, and typing that pauses past the rebuild delay
 * rebuilds more than once: a check made when the address changed could
 * still meet an earlier deck, or the new one without its layer.
 */
async function penLayerOn(el: HTMLElement, text: string) {
  await expect
    .poll(() => el.querySelector(".docwalk-deck-pane .reveal")?.textContent ?? "", {
      timeout: 20_000,
    })
    .toContain(text);
  await expect.poll(() => activeMarks(el), { timeout: 20_000 }).toBeGreaterThanOrEqual(0);
}

describe("pen marks across a deck rebuild", () => {
  // An edit (or an agent write, or a disk reload) rebuilds the deck while the
  // presenter is mid-talk. Marks on the slides the edit did not touch must
  // stay; marks over text that changed would point at the wrong thing.
  test("an edit keeps the marks on unchanged slides and drops them on the edited one", async () => {
    const el = await mountApp();
    await penLayerOn(el, "Beta.");
    await userEvent.click(byLabel(el, "Pen"));
    await userEvent.click(option(el, "First point"));
    await expect.poll(() => address(el)).toBe("first-point/1");
    stroke(el);
    expect(activeMarks(el)).toBe(1);
    await userEvent.click(option(el, "Second point"));
    await expect.poll(() => address(el)).toBe("second-point/1");
    stroke(el);
    expect(activeMarks(el)).toBe(1);

    await expect.poll(() => el.querySelector(".cm-content"), { timeout: 20_000 }).not.toBeNull();
    await userEvent.click(el.querySelector<HTMLElement>(".cm-content")!);
    await userEvent.keyboard("{Control>}{End}{/Control} Gamma.");
    await penLayerOn(el, "Gamma.");

    await userEvent.click(option(el, "Second point"));
    await expect.poll(() => address(el)).toBe("second-point/1");
    expect(activeMarks(el)).toBe(0);
    await userEvent.click(option(el, "First point"));
    await expect.poll(() => address(el)).toBe("first-point/1");
    expect(activeMarks(el)).toBe(1);
  });
});

describe("slide notes in the editor gutter", () => {
  // The code block is taller than a slide, so the Config page (line 7) keeps a note.
  const code = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n");
  const NOTED = `# Notes doc\n\n## Short\n\nFine.\n\n## Config\n\nBefore.\n\n\`\`\`\n${code}\n\`\`\`\n`;

  // Until the deck rebuilds, the notes come from slides of the text before the
  // edit. A slide whose section the edit renamed has no line in the new text:
  // its note once went to line 1, on a heading it says nothing about.
  test("a note whose section an edit removed waits for the rebuild instead of moving to line 1", async () => {
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ markdown: NOTED, source: { kind: "paste" } }),
    );
    const el = await mountApp();
    await expect
      .poll(() => markers(el), { timeout: 20_000 })
      .toEqual([expect.stringContaining("(config/")]);
    const view = EditorView.findFromDOM(el.querySelector<HTMLElement>(".cm-editor")!)!;
    const heading = view.state.doc.line(7);
    act(() =>
      view.dispatch({ changes: { from: heading.from, to: heading.to, insert: "## Settings" } }),
    );
    // Checked at once, inside the rebuild delay: the deck on screen is still the old one.
    expect(el.querySelector(".cm-line.dw-note-line")?.textContent ?? null).toBeNull();
    expect(markers(el)).toEqual([]);
    await expect
      .poll(() => markers(el), { timeout: 20_000 })
      .toEqual([expect.stringContaining("(settings/")]);
    expect(el.querySelector(".cm-line.dw-note-line")?.textContent).toContain("## Settings");
  });
});

describe("annotation shortcuts in the edit view", () => {
  // The toolbar is on screen in the edit view and its buttons advertise P/L/A/E
  // and Escape through aria-keyshortcuts, so those keys must work there too.
  test("Escape turns off the pen the user just picked, so the next click does not draw", async () => {
    const el = await mountApp();
    const pen = byLabel(el, "Pen");
    await userEvent.click(pen);
    expect(pen.getAttribute("aria-checked")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect(pen.getAttribute("aria-checked")).toBe("false");
  });

  test("P and L pick tools while focus is on the deck or its toolbar", async () => {
    const el = await mountApp();
    act(() => el.querySelector<HTMLElement>(".reveal")!.focus());
    await userEvent.keyboard("p");
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("true");
    await userEvent.keyboard("l");
    expect(byLabel(el, "Laser pointer").getAttribute("aria-checked")).toBe("true");
  });

  // Outside the deck pane the keys keep their own meaning: P in the outline is
  // type-ahead, not "start drawing".
  test("keys pressed in the outline are not taken as tool shortcuts", async () => {
    const el = await mountApp();
    act(() => el.querySelector<HTMLElement>('.docwalk-outline [role="option"]')!.focus());
    await userEvent.keyboard("p");
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("false");
  });
});

const board = (el: HTMLElement) => el.querySelector(".docwalk-annotate[data-board]");
const status = (el: HTMLElement) =>
  el.querySelector(".docwalk-deck-pane .docwalk-board-status")?.textContent ?? null;
const toggle = (el: HTMLElement) => byLabel(el, "Whiteboard");

// Saved marks (decision 105) outlive a test in the browser profile, and a board's strokes are
// saved too: every test starts from no marks at all.
const forgetMarks = () =>
  new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(MARKS_DB);
    for (const event of ["success", "error", "blocked"]) request.addEventListener(event, resolve);
  });
async function onFirstPoint() {
  const el = await mountApp();
  await penLayerOn(el, "Beta.");
  await userEvent.click(option(el, "First point"));
  await expect.poll(() => address(el)).toBe("first-point/1");
  return el;
}

/**
 * Holds back the saved marks' read (decision 105) until the returned function
 * runs. The annotation layer waits for the marks it draws, so meanwhile the
 * deck is up without it: the moment after the page shows its slide count.
 */
function holdSavedMarks() {
  const getAll = IDBObjectStore.prototype.getAll;
  const held: IDBRequest[] = [];
  let released = false;
  IDBObjectStore.prototype.getAll = function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore["getAll"]>
  ) {
    const request = getAll.apply(this, args);
    if (this.transaction.db.name === MARKS_DB) {
      // Added before the store's own listener, so it can keep that one from hearing.
      request.addEventListener("success", (event) => {
        if (released) return;
        event.stopImmediatePropagation();
        held.push(request);
      });
    }
    return request;
  };
  const release = () => {
    if (released) return;
    released = true;
    IDBObjectStore.prototype.getAll = getAll;
    for (const request of held) request.dispatchEvent(new Event("success"));
  };
  onTestFinished(release);
  return release;
}

/** Runs a command from the palette by its name. */
async function runCommand(name: string) {
  await userEvent.keyboard("{Control>}k{/Control}");
  await userEvent.keyboard(name);
  const item = () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
      i.textContent?.includes(name),
    );
  await expect.poll(item).toBeDefined();
  await userEvent.click(item()!);
}

describe("the whiteboard in the app (decision 110)", () => {
  beforeEach(forgetMarks);
  afterEach(async () => {
    act(() => root?.unmount());
    root = null;
    await forgetMarks();
  });

  test("the toggle opens the board over the current section, picks the pen and says so politely", async () => {
    const el = await onFirstPoint();
    // The live region is in the page before anything is said, so the first change is announced.
    expect(el.querySelector(".docwalk-deck-pane .docwalk-board-status")?.getAttribute("role")).toBe(
      "status",
    );
    expect(status(el)).toBe("");
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("false");
    await userEvent.click(toggle(el));
    await expect.poll(() => board(el)).not.toBeNull();
    expect(toggle(el).getAttribute("aria-pressed")).toBe("true");
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("true");
    expect(status(el)).toBe("Whiteboard open: First point");
    // The first touch draws on the board, and the slide underneath stays clean.
    stroke(el);
    expect(activeMarks(el)).toBe(1);
    await userEvent.click(toggle(el));
    await expect.poll(() => board(el)).toBeNull();
    expect(toggle(el).getAttribute("aria-pressed")).toBe("false");
    expect(status(el)).toBe("Whiteboard closed");
    expect(activeMarks(el)).toBe(0);
  });

  // The layer comes up a moment after the slide count shows (decision 187). W pressed in that
  // moment did nothing and was taken from reveal.js all the same, so the press was lost.
  test("W pressed before the layer is up opens the board once it is", async () => {
    const release = holdSavedMarks();
    const el = await mountApp();
    act(() => el.querySelector<HTMLElement>(".reveal")!.focus());
    await userEvent.keyboard("w");
    expect(el.querySelector(".docwalk-annotate"), "the layer is not up yet").toBeNull();
    release();
    await expect
      .poll(() => el.querySelector(".docwalk-annotate"), { timeout: 20_000 })
      .not.toBeNull();
    await expect.poll(() => board(el)).not.toBeNull();
    // The status and the chosen pen come with the same render, after the layer's board event.
    await expect.poll(() => status(el)).toMatch(/^Whiteboard open: /);
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("true");
  });

  // Escape closes an open board when no tool is active (decision 110); a board still waiting
  // for the layer is taken back the same way, or it would open after the viewer said no.
  test("Escape takes back a W pressed before the layer is up", async () => {
    const release = holdSavedMarks();
    const el = await mountApp();
    act(() => el.querySelector<HTMLElement>(".reveal")!.focus());
    await userEvent.keyboard("w");
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("l");
    expect(el.querySelector(".docwalk-annotate"), "the layer is not up yet").toBeNull();
    release();
    // The layer takes the laser in the same pass that would open a waiting board.
    await expect
      .poll(() => el.querySelector(".docwalk-annotate")?.getAttribute("data-mode"), {
        timeout: 20_000,
      })
      .toBe("laser");
    expect(board(el)).toBeNull();
  });

  test("a tool the viewer already chose stays chosen when the board opens", async () => {
    const el = await onFirstPoint();
    await userEvent.click(byLabel(el, "Eraser"));
    await userEvent.click(toggle(el));
    await expect.poll(() => board(el)).not.toBeNull();
    expect(byLabel(el, "Eraser").getAttribute("aria-checked")).toBe("true");
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("false");
  });

  test("W toggles it from the deck, and a change of slide closes it", async () => {
    const el = await onFirstPoint();
    act(() => el.querySelector<HTMLElement>(".reveal")!.focus());
    await userEvent.keyboard("w");
    await expect.poll(() => board(el)).not.toBeNull();
    await userEvent.click(option(el, "Second point"));
    await expect.poll(() => address(el)).toBe("second-point/1");
    await expect.poll(() => board(el)).toBeNull();
    expect(toggle(el).getAttribute("aria-pressed")).toBe("false");
    expect(status(el)).toBe("Whiteboard closed");
  });

  test("Escape turns the tool off, then closes the board, then is left for the deck", async () => {
    const el = await onFirstPoint();
    await userEvent.click(toggle(el));
    await expect.poll(() => board(el)).not.toBeNull();
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect(byLabel(el, "Pen").getAttribute("aria-checked")).toBe("false");
    expect(board(el)).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => board(el)).toBeNull();
    expect(status(el)).toBe("Whiteboard closed");
  });

  test("the palette offers Open whiteboard and then Close whiteboard", async () => {
    const el = await onFirstPoint();
    await runCommand("Open whiteboard");
    await expect.poll(() => board(el)).not.toBeNull();
    await runCommand("Close whiteboard");
    await expect.poll(() => board(el)).toBeNull();
  });

  test("a board's strokes and undo history survive a rebuild while the board is closed", async () => {
    const el = await onFirstPoint();
    await userEvent.click(toggle(el));
    await expect.poll(() => board(el)).not.toBeNull();
    stroke(el);
    expect(activeMarks(el)).toBe(1);
    await userEvent.click(toggle(el));
    await expect.poll(() => board(el)).toBeNull();

    await expect.poll(() => el.querySelector(".cm-content"), { timeout: 20_000 }).not.toBeNull();
    await userEvent.click(el.querySelector<HTMLElement>(".cm-content")!);
    await userEvent.keyboard("{Control>}{End}{/Control} Gamma.");
    await penLayerOn(el, "Gamma.");
    await userEvent.click(option(el, "First point"));
    await expect.poll(() => address(el)).toBe("first-point/1");

    await userEvent.click(toggle(el));
    await expect.poll(() => board(el)).not.toBeNull();
    expect(activeMarks(el)).toBe(1);
    // Saved marks come back without an undo step; the live drawing still has its own.
    await userEvent.click(byLabel(el, "Undo mark"));
    expect(activeMarks(el)).toBe(0);
  });
});

// The editor follows the cursor with the preview, and after an edit the deck is rebuilt 250 ms
// later. A link followed in between was undone by the rebuild: the new deck went to the cursor.
describe("an address asked for while the deck is rebuilt (decision 272)", () => {
  const LINKED =
    "# Shell checks\n\n## First point\n\nAlpha.\n\n## Second point\n\n[to the first](#first-point)\n\nBeta.\n";

  beforeEach(() => {
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ markdown: LINKED, source: { kind: "paste" } }),
    );
    history.replaceState(history.state, "", location.pathname + location.search);
  });

  afterEach(() => history.replaceState(history.state, "", location.pathname + location.search));

  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

  /** Types a new section at the end, with the cursor left in it, and waits for no rebuild. */
  async function addSection(el: HTMLElement) {
    await expect.poll(() => el.querySelector(".cm-editor"), { timeout: 20_000 }).not.toBeNull();
    const view = EditorView.findFromDOM(el.querySelector<HTMLElement>(".cm-editor")!)!;
    // On "Beta.", so the cursor has a section before the edit.
    view.dispatch({ selection: { anchor: view.state.doc.length - 1 } });
    await expect.poll(() => address(el)).toBe("second-point/1");
    const added = "\n## Third point\n\nGamma.";
    const end = view.state.doc.length;
    view.dispatch({
      changes: { from: end, insert: added },
      selection: { anchor: end + added.length },
    });
    // One frame for React to take the edit in; the deck is rebuilt only after its delay.
    await frame();
    await frame();
    expect(option(el, "Third point")).toBeUndefined();
    return view;
  }

  /** The new deck is on screen, and what follows its arrival has run. */
  async function rebuilt(el: HTMLElement) {
    await expect.poll(() => option(el, "Third point"), { timeout: 20_000 }).toBeDefined();
    await frame();
    await frame();
  }

  const asked: [string, (el: HTMLElement) => void][] = [
    [
      "a link on a slide",
      (el) => el.querySelector<HTMLAnchorElement>('.reveal a[href="#first-point"]')!.click(),
    ],
    ["a typed hash", () => (location.hash = "#first-point")],
    ["an outline entry", (el) => act(() => option(el, "First point").click())],
  ];

  test.each(asked)("%s is where the new deck opens", async (_name, ask) => {
    const el = await mountApp();
    const view = await addSection(el);
    ask(el);
    await rebuilt(el);
    expect(address(el)).toBe("first-point/1");

    // The next cursor move follows the cursor again.
    const beta = view.state.doc.toString().indexOf("Beta.");
    view.dispatch({ selection: { anchor: beta } });
    await expect.poll(() => address(el)).toBe("second-point/1");
  });

  test("typing alone still follows the cursor into the new section", async () => {
    const el = await mountApp();
    await addSection(el);
    await rebuilt(el);
    await expect.poll(() => address(el)).toBe("third-point/1");
  });
});
