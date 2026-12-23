import { createElement as h } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { App } from "../App";
import { releaseDraft } from "../share/draft";
import { DRAFT_STORAGE_KEY } from "../share/types";

/**
 * Decision 154, presenting the map full screen, in the assembled app: what
 * e2e/map.spec.ts cannot reach or does not check. That spec runs the real
 * thing on three engines (the button and the palette entry, Exit and Escape
 * back to the same frame, an Escape for the palette or the laser, a refused
 * full screen), so those cases are not repeated here. A test browser cannot
 * make a page full screen on demand (the test frame has no `allowfullscreen`),
 * so `requestFullscreen` is a stand-in that does what a browser does to the
 * page: sets `document.fullscreenElement` and fires `fullscreenchange`.
 *
 * The events are real ones, outside React's `act`, so this file does not ask
 * for an act environment: React then wrote an error with a component stack for
 * every state update, over 7,000 lines for the three palette tests, and
 * passing those to the runner took more time than the tests.
 */

const DOC =
  "# Map checks\n\n## First point\n\nAlpha paragraph.\n\n```ts\nconst answer = 42;\n```\n\n## Second point\n\nBeta paragraph.\n\n## Third point\n\nGamma paragraph.\n";

let root: Root | null = null;
const startUrl = location.href;

beforeEach(async () => {
  await page.viewport(1280, 800);
  localStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ markdown: DOC, source: { kind: "paste" } }),
  );
});

afterEach(() => {
  root?.unmount();
  root = null;
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(navigator, "wakeLock");
  history.replaceState(null, "", startUrl);
  document.body.replaceChildren();
  localStorage.clear();
  releaseDraft();
});

const fire = () => document.dispatchEvent(new Event("fullscreenchange"));

/** A page that can go full screen, as a browser makes it, or refuses to. */
function stubFullscreen({ refuse = false } = {}) {
  let element: Element | null = null;
  vi.spyOn(Element.prototype, "requestFullscreen").mockImplementation(async () => {
    if (refuse) throw new TypeError("Fullscreen is refused here");
    // The app asks for the page root, so dialogs outside the map stay painted (decision 154).
    element = document.documentElement;
    fire();
  });
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => element,
  });
  vi.spyOn(document, "exitFullscreen").mockImplementation(async () => {
    element = null;
    fire();
  });
}

/** A screen wake lock that counts what was asked and what was let go. */
function stubWakeLock() {
  const state = { requests: 0, released: 0 };
  Object.defineProperty(navigator, "wakeLock", {
    configurable: true,
    value: {
      request: async () => {
        state.requests++;
        const sentinel = new EventTarget();
        return Object.assign(sentinel, {
          release: async () => {
            state.released++;
            sentinel.dispatchEvent(new Event("release"));
          },
        });
      },
    },
  });
  return state;
}

async function mountApp() {
  const container = document.createElement("div");
  container.style.height = "800px";
  document.body.append(container);
  root = createRoot(container);
  flushSync(() => root!.render(h(App)));
  await expect
    .poll(() => container.querySelector(".docwalk-statusbar")?.textContent, { timeout: 30_000 })
    .toMatch(/\d+ slides/);
  return container;
}

const app = (el: HTMLElement) => el.querySelector<HTMLElement>(".docwalk-app")!;
const pane = () => document.querySelector<HTMLElement>(".docwalk-map-pane");
const viewChoice = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === name)!;
const presentMapButton = () =>
  [...document.querySelectorAll<HTMLElement>(".docwalk-map-view button")].find(
    (b) => b.textContent === "Present the map",
  );
const exitButton = () =>
  [...document.querySelectorAll<HTMLElement>(".docwalk-map-view button")].find(
    (b) => b.textContent === "Exit",
  );
const currentFrame = () =>
  document
    .querySelector<HTMLElement>('.docwalk-map-pane [data-map-frame][aria-current="true"]')
    ?.getAttribute("data-map-frame");
/** Whether an element takes any room on the page, as the reader sees it. */
const shown = (el: Element | null) => el !== null && el.getClientRects().length > 0;
const header = (el: HTMLElement) => el.querySelector(".docwalk-toolbar");
/** The map pane's box and the current frame's, as they are now. */
const boxes = () => ({
  p: pane()!.getBoundingClientRect(),
  f: document
    .querySelector<HTMLElement>('.docwalk-map-pane [data-map-frame][aria-current="true"]')!
    .getBoundingClientRect(),
});
const code = () => document.querySelector<HTMLElement>(".docwalk-map-pane pre[data-docwalk-focus]");
/** The focus view of a block, which opens outside the pane. */
const view = () => document.querySelector<HTMLElement>(".docwalk-focus");
const menuItem = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
    i.textContent?.includes(text),
  );

async function openMap(el: HTMLElement) {
  await userEvent.click(viewChoice(el, "Map"));
  await expect.poll(() => app(el).getAttribute("data-view")).toBe("map");
  await expect
    .poll(() => pane()?.querySelector(".docwalk-map-layer")?.hasAttribute("data-placed"), {
      timeout: 20_000,
    })
    .toBe(true);
}

/** Opens the map, walks one frame on so "the same frame" means something, and presents. */
async function presentSecondFrame(el: HTMLElement) {
  await openMap(el);
  const first = currentFrame();
  pane()!.focus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(currentFrame).not.toBe(first);
  await userEvent.click(presentMapButton()!);
}

describe("where the button shows", () => {
  test("only on the presenter's map: not on the editor, the document view or the slides", async () => {
    stubFullscreen();
    const el = await mountApp();
    const anywhere = () =>
      [...el.querySelectorAll("button")].some((b) => b.textContent === "Present the map");
    expect(anywhere(), "edit").toBe(false);
    await userEvent.click(viewChoice(el, "Document"));
    await expect.poll(() => app(el).getAttribute("data-view")).toBe("document");
    expect(anywhere(), "document").toBe(false);
    await openMap(el);
    expect(presentMapButton(), "map").toBeDefined();
    // Present keeps opening the slides, also from the map (decision 154).
    await userEvent.click(
      [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Present")!,
    );
    await expect.poll(() => app(el).getAttribute("data-view")).toBe("present");
    expect(anywhere(), "slides").toBe(false);
    expect(pane()).toBeNull();
  });
});

describe("presenting the map", () => {
  test("fits the current frame into the pane's new size", async () => {
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(presentMapButton()!);
    await expect.poll(() => shown(header(el))).toBe(false);
    // Measured on each try: the camera settles a frame or two after the pane has its new size.
    // Fitted as at opening: inside the pane, centred across it.
    await expect
      .poll(() => {
        const { p, f } = boxes();
        return Math.abs(f.left + f.width / 2 - (p.left + p.width / 2));
      })
      .toBeLessThan(2);
    const { p, f } = boxes();
    expect(f.left).toBeGreaterThanOrEqual(p.left);
    expect(f.right).toBeLessThanOrEqual(p.right + 0.5);
  });

  test("the route, the laser and the focus view work as in the map view", async () => {
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(presentMapButton()!);
    await expect.poll(() => document.activeElement).toBe(pane());
    const first = currentFrame();
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(currentFrame).not.toBe(first);
    await userEvent.keyboard("l");
    await expect.poll(() => pane()!.hasAttribute("data-laser")).toBe(true);
    await userEvent.keyboard("l");
    await expect.poll(() => pane()!.hasAttribute("data-laser")).toBe(false);
  });

  test("a block's focus view opens outside the pane and stays visible while presented", async () => {
    // The page root is the full-screen element so that this view and the palette, which open
    // outside the pane, are painted (decision 154); a view that vanished would leave the
    // presenter on a map that cannot be read.
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(presentMapButton()!);
    await expect.poll(() => shown(header(el))).toBe(false);
    await expect.poll(code, { timeout: 20_000 }).not.toBeNull();
    code()!.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(view).not.toBeNull();
    expect(pane()!.contains(view()), "outside the pane").toBe(false);
    expect(shown(view())).toBe(true);
    const box = view()!.getBoundingClientRect();
    expect(box.width).toBeGreaterThan(0);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    // Its own Escape closes it, and the map stays presented.
    await userEvent.keyboard("{Escape}");
    await expect.poll(view).toBeNull();
    expect(shown(header(el)), "still presented").toBe(false);
    expect(exitButton()).toBeDefined();
  });

  test("keeps the screen awake while it is presented and lets go on leaving", async () => {
    stubFullscreen();
    const lock = stubWakeLock();
    const el = await mountApp();
    await openMap(el);
    expect(lock.requests, "none while windowed").toBe(0);
    await userEvent.click(presentMapButton()!);
    await expect.poll(() => lock.requests).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => lock.released).toBe(1);
    await expect.poll(() => presentMapButton()).toBeDefined();
  });
});

describe("leaving", () => {
  test("Exit leaves for good with the laser on: only a key's Escape is the laser's", async () => {
    stubFullscreen();
    const el = await mountApp();
    await presentSecondFrame(el);
    await expect.poll(() => document.activeElement).toBe(pane());
    await userEvent.keyboard("l");
    await expect.poll(() => pane()!.hasAttribute("data-laser")).toBe(true);

    await userEvent.click(exitButton()!);

    await expect.poll(() => shown(header(el))).toBe(true);
    expect(app(el).getAttribute("data-view")).toBe("map");
    expect(document.fullscreenElement).toBeNull();
    expect(presentMapButton()).toBeDefined();
  });

  test("leaving the map for another view while it is presented ends the presenting", async () => {
    stubFullscreen();
    const el = await mountApp();
    await presentSecondFrame(el);
    await expect.poll(() => shown(header(el))).toBe(false);
    // The palette's Show document command, as there is no header to switch views with.
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Show document");
    await expect.poll(() => menuItem("Show document")).toBeDefined();
    await userEvent.click(menuItem("Show document")!);
    await expect.poll(() => app(el).getAttribute("data-view")).toBe("document");
    await expect.poll(() => shown(header(el))).toBe(true);
    // Decision 178: the page leaves the full screen it asked for, or the reader is left in a
    // full-screen document view with no Exit anywhere.
    await expect.poll(() => document.fullscreenElement).toBeNull();
  });

  test("leaving presented slides by a palette command ends their full screen too (decision 178)", async () => {
    stubFullscreen();
    const el = await mountApp();
    await userEvent.click(
      [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Present")!,
    );
    await expect.poll(() => app(el).getAttribute("data-view")).toBe("present");
    await expect.poll(() => document.fullscreenElement).toBe(document.documentElement);
    // The palette opens once Present has given the deck focus.
    await expect.poll(() => document.activeElement?.classList.contains("reveal")).toBe(true);
    await userEvent.keyboard("{Control>}k{/Control}");
    await expect.poll(() => document.activeElement?.getAttribute("type")).toBe("search");
    // A query with no O: while the slides are presented, an O typed in the palette opens the
    // slide overview and never reaches the search box (a defect of its own, in ROADMAP).
    await userEvent.keyboard("edit");
    await expect.poll(() => menuItem("Show editor")).toBeDefined();
    await userEvent.click(menuItem("Show editor")!);
    await expect.poll(() => app(el).getAttribute("data-view")).toBe("edit");
    await expect.poll(() => document.fullscreenElement).toBeNull();
  });
});

const arrangeToggle = () =>
  [...document.querySelectorAll<HTMLElement>(".docwalk-map-view button")].find(
    (b) => b.textContent === "Arrange frames",
  );
const arranging = () => pane()?.hasAttribute("data-arrange") ?? false;
const lasering = () => pane()?.hasAttribute("data-laser") ?? false;

/** Opens the palette and types `query`; returns the labels of the items it lists. */
async function paletteItems(query: string) {
  await userEvent.keyboard("{Control>}k{/Control}");
  await expect.poll(() => document.activeElement?.getAttribute("type")).toBe("search");
  await userEvent.keyboard(query);
  await new Promise((resolve) => setTimeout(resolve, 100));
  // The empty state ("No match") sits in a menuitem wrapper of its own (MEMORY, React Aria).
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .filter((i) => !i.querySelector(".docwalk-palette-empty"))
    .map((i) => i.textContent ?? "");
}

describe("arranging frames (decision 158)", () => {
  test("turning the laser on ends arranging, and arranging on ends the laser", async () => {
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(arrangeToggle()!);
    await expect.poll(arranging).toBe(true);
    expect(arrangeToggle()!.getAttribute("aria-pressed")).toBe("true");
    await expect.poll(() => document.activeElement).toBe(pane());
    await userEvent.keyboard("l");
    await expect.poll(lasering).toBe(true);
    await expect.poll(arranging).toBe(false);
    expect(arrangeToggle()!.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(arrangeToggle()!);
    await expect.poll(arranging).toBe(true);
    await expect.poll(lasering).toBe(false);
  });

  test("presenting the map ends arranging and hides the toggle; leaving the map ends it", async () => {
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(arrangeToggle()!);
    await expect.poll(arranging).toBe(true);
    await userEvent.click(presentMapButton()!);
    await expect.poll(() => exitButton()).toBeDefined();
    await expect.poll(arranging).toBe(false);
    expect(arrangeToggle(), "no toggle while presented").toBeUndefined();
    await userEvent.click(exitButton()!);
    await expect.poll(() => arrangeToggle()).toBeDefined();
    expect(arrangeToggle()!.getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(arrangeToggle()!);
    await expect.poll(arranging).toBe(true);
    await userEvent.click(viewChoice(el, "Document"));
    await expect.poll(() => app(el).getAttribute("data-view")).toBe("document");
    await openMap(el);
    expect(arranging()).toBe(false);
    expect(arrangeToggle()!.getAttribute("aria-pressed")).toBe("false");
  });

  test("the palette offers 'Arrange frames' neither off the map nor while the map is presented", async () => {
    stubFullscreen();
    const el = await mountApp();
    expect(await paletteItems("arrang"), "not off the map").toEqual([]);
    // The first Escape empties the search box, the second closes the palette.
    await userEvent.keyboard("{Escape}{Escape}");
    await expect.poll(() => document.querySelector(".docwalk-palette-overlay")).toBeNull();
    await openMap(el);
    await userEvent.click(presentMapButton()!);
    await expect.poll(() => exitButton()).toBeDefined();
    await expect.poll(() => document.activeElement).toBe(pane());
    expect(await paletteItems("arrang"), "not while presented").toEqual([]);
  });

  test("on the map the palette offers 'Arrange frames', and 'Stop arranging frames' while on", async () => {
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    pane()!.focus();
    expect(await paletteItems("arrang")).toEqual(["Arrange frames"]);
    await userEvent.click(menuItem("Arrange frames")!);
    await expect.poll(arranging).toBe(true);
    expect(await paletteItems("arrang")).toEqual(["Stop arranging frames"]);
    await userEvent.click(menuItem("Stop arranging frames")!);
    await expect.poll(arranging).toBe(false);
  });
});

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');

/** The bar's "Reset layout", which stands in place of "Present the map" while arranging. */
const barReset = () =>
  [...document.querySelectorAll<HTMLElement>(".docwalk-map-view button")].find(
    (b) => b.textContent === "Reset layout",
  );

/** Deletes the app's own layout database, shared by every test file of this run. */
const forgetLayouts = () =>
  new Promise((resolve) => {
    const req = indexedDB.deleteDatabase("docwalk-map");
    req.addEventListener("success", resolve);
    req.addEventListener("error", resolve);
    req.addEventListener("blocked", resolve);
  });

describe("resetting the map layout (decision 158)", () => {
  // Each test starts from no stored layout and leaves none for the files after it.
  beforeEach(forgetLayouts);
  afterEach(forgetLayouts);

  test("the palette offers 'Reset map layout…' on the map only while a frame is moved, also with arrange off", async () => {
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    pane()!.focus();
    expect(await paletteItems("reset map"), "nothing moved").toEqual([]);
    await userEvent.keyboard("{Escape}{Escape}");
    await expect.poll(() => document.querySelector(".docwalk-palette-overlay")).toBeNull();
    await userEvent.click(arrangeToggle()!);
    await expect.poll(arranging).toBe(true);
    await expect.poll(() => document.activeElement).toBe(pane());
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.click(arrangeToggle()!);
    await expect.poll(arranging).toBe(false);
    expect(await paletteItems("reset map")).toEqual(["Reset map layout…"]);
    await userEvent.click(menuItem("Reset map layout…")!);
    await expect.poll(dialog).not.toBeNull();
    await userEvent.click(
      [...dialog()!.querySelectorAll<HTMLElement>("button")].find(
        (b) => b.textContent === "Reset layout",
      )!,
    );
    await expect.poll(dialog).toBeNull();
    await expect
      .poll(() =>
        [...document.querySelectorAll<HTMLElement>(".docwalk-map-layer > [data-map-frame]")].map(
          (f) => f.style.left,
        ),
      )
      .toEqual(expect.arrayContaining(["0px"]));
    const lefts = [
      ...document.querySelectorAll<HTMLElement>(".docwalk-map-layer > [data-map-frame]"),
    ].map((f) => f.style.left);
    expect(new Set(lefts), "every frame back in the column").toEqual(new Set(["0px"]));
    pane()!.focus();
    expect(await paletteItems("reset map"), "nothing left to reset").toEqual([]);
  });

  test("after the bar's Reset layout is confirmed, focus is on the pane and the arrows move the frame", async () => {
    // The button that opened the dialog goes with the moved frames; focus must not fall to <body>.
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(arrangeToggle()!);
    await expect.poll(() => document.activeElement).toBe(pane());
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(barReset).toBeDefined();
    await userEvent.click(barReset()!);
    await expect.poll(dialog).not.toBeNull();
    await userEvent.click(
      [...dialog()!.querySelectorAll<HTMLElement>("button")].find(
        (b) => b.textContent === "Reset layout",
      )!,
    );
    await expect.poll(dialog).toBeNull();
    await expect.poll(() => document.activeElement).toBe(pane());
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(barReset, { message: "the arrow moved a frame again" }).toBeDefined();
  });

  test("the palette offers no 'Reset map layout…' while the map is presented, where the bar is hidden", async () => {
    stubFullscreen();
    const el = await mountApp();
    await openMap(el);
    await userEvent.click(arrangeToggle()!);
    await expect.poll(() => document.activeElement).toBe(pane());
    await userEvent.keyboard("{ArrowRight}");
    // While arranging, Reset stands in place of Present: the mode ends first.
    await userEvent.click(arrangeToggle()!);
    await expect.poll(arranging).toBe(false);
    expect(await paletteItems("reset map")).toEqual(["Reset map layout…"]);
    await userEvent.keyboard("{Escape}{Escape}");
    await expect.poll(() => document.querySelector(".docwalk-palette-overlay")).toBeNull();
    await userEvent.click(presentMapButton()!);
    await expect.poll(() => exitButton()).toBeDefined();
    await expect.poll(() => document.activeElement).toBe(pane());
    expect(await paletteItems("reset map"), "not while presented").toEqual([]);
  });
});

/** The map arranged with one frame moved and the bar's Reset layout focused. */
async function onBarReset() {
  stubFullscreen();
  const el = await mountApp();
  await openMap(el);
  await userEvent.click(arrangeToggle()!);
  await expect.poll(() => document.activeElement).toBe(pane());
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(barReset).toBeDefined();
  barReset()!.focus();
  return el;
}

describe("ending arranging while the bar's Reset layout has focus (decision 158)", () => {
  // The button exists only while arranging with a moved frame: it goes with the mode.
  beforeEach(forgetLayouts);
  afterEach(forgetLayouts);

  for (const command of ["Stop arranging frames", "Turn on laser"])
    test(`"${command}" from the palette gives focus to the pane, so the map's keys still work`, async () => {
      await onBarReset();
      await paletteItems(command);
      await userEvent.click(menuItem(command)!);
      await expect.poll(arranging).toBe(false);
      await expect.poll(() => document.querySelector(".docwalk-palette-overlay")).toBeNull();
      await expect.poll(() => document.activeElement).toBe(pane());
    });

  test("focus somewhere else stays there when the palette ends arranging", async () => {
    const el = await onBarReset();
    viewChoice(el, "Map").focus();
    await paletteItems("Stop arranging frames");
    await userEvent.click(menuItem("Stop arranging frames")!);
    await expect.poll(arranging).toBe(false);
    await expect.poll(() => document.querySelector(".docwalk-palette-overlay")).toBeNull();
    await expect.poll(() => document.activeElement).toBe(viewChoice(el, "Map"));
  });
});

describe("when full screen is refused (iOS, an iframe)", () => {
  test("with the laser on and Exit's tooltip open, Escape still goes to the laser", async () => {
    // The tooltip takes the key before the pane does; the map must not end the presenting
    // and leave the laser on.
    stubFullscreen({ refuse: true });
    const el = await mountApp();
    await presentSecondFrame(el);
    await expect.poll(() => document.activeElement).toBe(pane());
    await userEvent.keyboard("l");
    await expect.poll(() => pane()!.hasAttribute("data-laser")).toBe(true);
    // From elsewhere in the pane, so the pointer really moves onto the button.
    await userEvent.hover(pane()!);
    await userEvent.hover(exitButton()!);
    await expect
      .poll(() => document.querySelector('[role="tooltip"]'), { timeout: 5_000 })
      .not.toBeNull();

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => pane()!.hasAttribute("data-laser")).toBe(false);
    expect(shown(header(el)), "still presented").toBe(false);
    expect(exitButton()).toBeDefined();
  });
});
