import { createElement as h, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
// Same fonts as the app, so heights match what readers see.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { chooseLocale } from "../i18n/locale";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { FRAME_GAP, type Place } from "./layout";
import { openLayoutStore } from "./layoutStore";
import MapView, { type MapHandle } from "./MapView";
import {
  cameraOf,
  COLUMN_PANE,
  fittedTo,
  currentIds,
  frameEl,
  frames,
  layoutKey,
  mapContainer,
  para,
  PANE,
  placedMap,
  placeOn,
  reduceMotion,
  same,
  statusOf,
  storeLayout,
  drawnAt,
} from "./testMap";

/**
 * Decision 158, arranging frames by hand: the mode and the pointer. App holds
 * the mode, as it holds the laser (decision 149), and MapView asks for it on
 * and off through `onArrangeChange`; the toggle sits in the bar above the pane
 * (decision 178). While it is on, a mouse, pen or one finger that presses on a
 * frame and moves `TAP_SLOP` drags that frame and does nothing else; a tap
 * makes the frame current and leaves the camera. With the mode off nothing
 * here changes the map: MapView, MapRoute and MapLaser's tests run unchanged.
 */

const outside: {
  setArrange: ((on: boolean) => void) | null;
  setResetOpen: ((open: boolean) => void) | null;
  setKey: ((key: string | null) => void) | null;
  /** A live edit: the map is handed the document parsed again. */
  setMarkdown: ((markdown: string) => void) | null;
  /** The map's handle, as App holds it for the remote (decision 152). */
  handle: MapHandle | null;
} = {
  setArrange: null,
  setResetOpen: null,
  setKey: null,
  setMarkdown: null,
  handle: null,
};
let reactRoot: ReactRoot | null = null;

afterEach(() => {
  vi.restoreAllMocks();
  reactRoot?.unmount();
  reactRoot = null;
  outside.setArrange = null;
  outside.setResetOpen = null;
  outside.setKey = null;
  outside.setMarkdown = null;
  outside.handle = null;
  chooseLocale("en");
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

beforeEach(reduceMotion);

const DOC = [
  "## Alpha",
  "",
  para("Alpha", 2),
  "",
  "See [the gamma part](#gamma).",
  "",
  "```ts",
  "const answer = 42;",
  "```",
  "",
  "## Beta",
  "",
  para("Beta", 2),
  "",
  "## Gamma",
  "",
  para("Gamma", 2),
  "",
].join("\n");

const ARRANGING =
  "Arranging frames. Drag a frame, or move the current frame with the arrow keys. Escape ends it.";

interface Mounted {
  container: HTMLElement;
  pane: HTMLElement;
  layer: HTMLElement;
  /** The document key the map's layout is stored under. */
  key: string;
  /** Every arrange state MapView asked for, in order. */
  asked: boolean[];
  /** Every count of moved frames MapView reported, in order. */
  moved: number[];
  /** Every notice MapView gave the app, in order. */
  notices: string[];
}

/** MapView with the mode held outside it, as App holds it, once its first placement is shown. */
async function mount({
  size = PANE,
  follow = false,
  key = layoutKey(),
  markdown = DOC,
  keyless = false,
  unidentified = false,
  deck = false,
}: {
  size?: { width: number; height: number };
  follow?: boolean;
  key?: string;
  markdown?: string;
  /** Opens with no document key yet, as App does while it works the key out. */
  keyless?: boolean;
  /** The key names the document for this page only (decision 105). */
  unidentified?: boolean;
  /** Hands the map the deck's sections, as App does, so a remote's goto finds its frame. */
  deck?: boolean;
} = {}): Promise<Mounted> {
  const container = await mapContainer(size);
  const opened = parseMarkdown(markdown);
  const deckPlan = deck ? sectionize(opened, "auto") : null;
  const asked: boolean[] = [];
  const moved: number[] = [];
  const notices: string[] = [];
  function Harness() {
    const [on, setOn] = useState(false);
    const [resetOpen, setResetOpen] = useState(false);
    const [root, setRoot] = useState(opened);
    const [docKey, setDocKey] = useState<string | null>(keyless ? null : key);
    useEffect(() => {
      outside.setArrange = setOn;
      outside.setResetOpen = setResetOpen;
      outside.setKey = setDocKey;
      outside.setMarkdown = (next) => setRoot(parseMarkdown(next));
    }, []);
    return h(MapView, {
      ref: (handle: MapHandle | null) => {
        outside.handle = handle;
      },
      root,
      onLayoutChange: (n: number) => moved.push(n),
      onNotice: (notice: { message: string }) => notices.push(notice.message),
      arrange: on,
      onArrangeChange: (next: boolean) => {
        asked.push(next);
        setOn(next);
      },
      resetOpen,
      onResetOpenChange: setResetOpen,
      presenting: { on: false, start: () => {}, stop: () => {} },
      layoutKey: docKey,
      layoutUnidentified: unidentified,
      ...(deckPlan ? { deckSections: deckPlan.sections, deckLevels: deckPlan.levels } : {}),
      ...(follow ? { follow: true } : {}),
    });
  }
  const react = createRoot(container);
  reactRoot = react;
  flushSync(() => react.render(h(Harness)));
  const { pane, layer } = await placedMap(container);
  return { container, pane, layer, key, asked, moved, notices };
}

/** Switches the mode from outside, as the toggle and the palette do through App. */
async function arrange(on: boolean) {
  flushSync(() => outside.setArrange?.(on));
  await frames(1);
}

/** A pointer event of `type` sent to whatever is under the point, as a real pointer is. */
function pointer(type: string, x: number, y: number, init: PointerEventInit = {}) {
  const target = document.elementFromPoint(x, y) ?? document.body;
  const event = new PointerEvent(type, {
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

const touch = (type: string, id: number, x: number, y: number) =>
  pointer(type, x, y, { pointerId: id, pointerType: "touch", isPrimary: id === 1 });

/** A press at `from`, moves in `steps` to `from + delta`, and the release there. */
async function drag(
  from: { x: number; y: number },
  delta: { x: number; y: number },
  init: PointerEventInit = {},
  steps = 4,
) {
  pointer("pointerdown", from.x, from.y, init);
  for (let i = 1; i <= steps; i++) {
    pointer("pointermove", from.x + (delta.x * i) / steps, from.y + (delta.y * i) / steps, init);
    await frames(1);
  }
  pointer("pointerup", from.x + delta.x, from.y + delta.y, init);
  await frames(2);
}

function centreOf(el: Element) {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** A point on the first line of a frame's first paragraph. */
function onText(container: HTMLElement, id: string) {
  const p = frameEl(container, id).querySelector<HTMLElement>(".docwalk-slide-body p")!;
  const box = p.getBoundingClientRect();
  return { x: box.left + 30, y: box.top + 8 };
}

/** Whether two places differ by at most one unit on each axis: pointer positions are fractional. */
const near = (a: Place, b: Place) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

/** The place a drag of `delta` pane pixels gives a frame at `start`, as the view computes it. */
const moved = (start: Place, delta: { x: number; y: number }, scale: number): Place => ({
  x: Math.max(0, Math.round(start.x + delta.x / scale)),
  y: Math.max(0, Math.round(start.y + delta.y / scale)),
});

/** What the layout store holds for `key` now, as a new page would read it. */
async function stored(key: string): Promise<Map<string, Place>> {
  const store = await openLayoutStore(() => {});
  return store.read(key);
}

/**
 * Sends `keys` to the focused element and says whether the last key was
 * prevented, read in the capture phase: a key the mode takes goes no further
 * than the pane.
 */
async function press(keys: string): Promise<boolean> {
  let last: KeyboardEvent | null = null;
  const onCapture = (event: KeyboardEvent) => {
    last = event;
  };
  window.addEventListener("keydown", onCapture, true);
  try {
    await userEvent.keyboard(keys);
  } finally {
    window.removeEventListener("keydown", onCapture, true);
  }
  await frames(2);
  return (last as KeyboardEvent | null)?.defaultPrevented ?? false;
}

const buttonNamed = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === name);

describe("the mode (decision 158, Arrange mode)", () => {
  test("the bar shows 'Arrange frames' as a toggle before 'Present the map', not pressed", async () => {
    const m = await mount();
    const toggle = buttonNamed(m.container, "Arrange frames")!;
    const present = buttonNamed(m.container, "Present the map")!;
    expect(toggle, "a button in the bar").toBeDefined();
    expect(m.pane.contains(toggle), "outside the pane").toBe(false);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(
      toggle.compareDocumentPosition(present) & Node.DOCUMENT_POSITION_FOLLOWING,
      "before Present the map",
    ).toBeTruthy();
    expect(toggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.click(toggle);
    expect(m.asked).toEqual([true]);
    await frames(1);
    expect(buttonNamed(m.container, "Arrange frames")!.getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(buttonNamed(m.container, "Arrange frames")!);
    expect(m.asked).toEqual([true, false]);
  });

  test("a follow screen's map has no toggle and no mode", async () => {
    const m = await mount({ follow: true });
    expect(buttonNamed(m.container, "Arrange frames")).toBeUndefined();
    await arrange(true);
    expect(m.pane.hasAttribute("data-arrange")).toBe(false);
    const before = placeOn(m.container, "alpha");
    await drag(onText(m.container, "alpha"), { x: 150, y: 80 });
    expect(placeOn(m.container, "alpha")).toEqual(before);
  });

  test("the status says 'Arranging frames…' when it starts and 'Done arranging frames' when it ends", async () => {
    const m = await mount();
    await arrange(true);
    expect(m.pane.hasAttribute("data-arrange")).toBe(true);
    expect(statusOf(m.pane)).toBe(ARRANGING);
    await arrange(false);
    expect(m.pane.hasAttribute("data-arrange")).toBe(false);
    expect(statusOf(m.pane)).toBe("Done arranging frames");
  });

  test("while arranging, text cannot be selected and the context menu is held back", async () => {
    // A long press is how a finger picks a frame up: the browser's selection or menu
    // over it would take the press from the drag. The laser's rule (decision 149).
    const m = await mount();
    const text = frameEl(m.container, "alpha").querySelector<HTMLElement>(".docwalk-slide-body p")!;
    const before = getComputedStyle(text).userSelect;
    expect(before).not.toBe("none");
    const menu = () => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
      text.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(menu()).toBe(false);
    await arrange(true);
    expect(menu()).toBe(true);
    expect(getComputedStyle(text).userSelect).toBe("none");
    expect(getComputedStyle(m.pane).userSelect).toBe("none");
    await arrange(false);
    expect(getComputedStyle(text).userSelect).toBe(before);
    expect(menu()).toBe(false);
  });

  test("a middle click on a link opens nothing while arranging", async () => {
    // A press on a frame does nothing but drag it (decision 158), as under the laser.
    const m = await mount();
    const link = frameEl(m.container, "alpha").querySelector<HTMLElement>("a")!;
    const middle = () => {
      const event = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
      link.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(middle()).toBe(false);
    await arrange(true);
    expect(middle()).toBe(true);
    await arrange(false);
    expect(middle()).toBe(false);
  });

  test("switched on from outside the pane, the pane takes focus so Escape reaches it", async () => {
    const m = await mount();
    const outsideButton = document.createElement("button");
    document.body.append(outsideButton);
    outsideButton.focus();
    await arrange(true);
    expect(document.activeElement).toBe(m.pane);
  });

  test("Escape with no drag ends the mode and goes no further", async () => {
    const m = await mount();
    await arrange(true);
    let reachedWindow = false;
    const onWindow = () => {
      reachedWindow = true;
    };
    window.addEventListener("keydown", onWindow);
    try {
      expect(await press("{Escape}")).toBe(true);
    } finally {
      window.removeEventListener("keydown", onWindow);
    }
    expect(m.asked).toEqual([false]);
    expect(reachedWindow, "an Escape that ended the mode does nothing else in the app").toBe(false);
  });
});

describe("Escape on the bar's own controls (decision 158, Keys)", () => {
  // The status says Escape ends the mode; focus can be on the bar, one Shift + Tab from the pane.
  for (const name of ["Arrange frames", "Reset layout"])
    test(`on "${name}" ends the mode and goes no further`, async () => {
      const m = await mount();
      await arrange(true);
      await press("{ArrowRight}");
      buttonNamed(m.container, name)!.focus();
      const heard = vi.fn<() => void>();
      window.addEventListener("keydown", heard);
      try {
        await press("{Escape}");
        expect(m.asked).toEqual([false]);
        expect(m.pane.hasAttribute("data-arrange")).toBe(false);
        expect(heard).not.toHaveBeenCalled();
        // Another key on it, and Escape with the mode off, still reach the app.
        buttonNamed(m.container, "Arrange frames")!.focus();
        await press("{Escape}");
        expect(heard).toHaveBeenCalledOnce();
      } finally {
        window.removeEventListener("keydown", heard);
      }
    });
});

describe("dragging a frame (decision 158, Arrange mode)", () => {
  test("while arranging, a mouse drag on a frame's text moves that frame by the pointer's delta over the scale and selects no text", async () => {
    // A real mouse (Playwright's), so a text selection would start if the press let it.
    const m = await mount();
    await arrange(true);
    const alpha = frameEl(m.container, "alpha");
    const text = alpha.querySelector<HTMLElement>(".docwalk-slide-body p")!;
    const t = text.getBoundingClientRect();
    const a = alpha.getBoundingClientRect();
    const camera = cameraOf(m.layer);
    const from = { x: 30, y: t.height / 2 };
    const to = { x: 420, y: 260 };
    await userEvent.dragAndDrop(text, alpha, { sourcePosition: from, targetPosition: to });
    await frames(2);
    const delta = { x: a.left + to.x - (t.left + from.x), y: a.top + to.y - (t.top + from.y) };
    const expected = moved({ x: 0, y: 0 }, delta, camera.scale);
    expect(near(placeOn(m.container, "alpha"), expected), `${JSON.stringify(expected)}`).toBe(true);
    expect(alpha.style.transform, "the drag's translation is gone").toBe("");
    expect(window.getSelection()?.toString() ?? "").toBe("");
    expect(same(cameraOf(m.layer), camera), "a drop moves no camera").toBe(true);
    expect(m.pane.hasAttribute("data-arrange"), "the mode stays on").toBe(true);
  });

  for (const [name, init] of [
    ["pen", { pointerType: "pen" }],
    ["one finger", { pointerType: "touch" }],
  ] as const) {
    test(`the same with ${name}`, async () => {
      const m = await mount();
      await arrange(true);
      const scale = cameraOf(m.layer).scale;
      const delta = { x: 180, y: 90 };
      await drag(onText(m.container, "alpha"), delta, init);
      const expected = moved({ x: 0, y: 0 }, delta, scale);
      await drawnAt(m.container, "alpha", expected);
      expect(frameEl(m.container, "alpha").style.transform).toBe("");
    });
  }

  test("the frame follows the pointer during the drag, by a translation of that frame only", async () => {
    const m = await mount();
    await arrange(true);
    const alpha = frameEl(m.container, "alpha");
    const before = alpha.getBoundingClientRect();
    const camera = cameraOf(m.layer);
    const from = onText(m.container, "alpha");
    pointer("pointerdown", from.x, from.y);
    pointer("pointermove", from.x + 60, from.y + 40);
    await frames(2);
    const during = alpha.getBoundingClientRect();
    expect(Math.abs(during.left - before.left - 60)).toBeLessThan(1);
    expect(Math.abs(during.top - before.top - 40)).toBeLessThan(1);
    expect(placeOn(m.container, "alpha"), "no placement during the drag").toEqual({ x: 0, y: 0 });
    expect(same(cameraOf(m.layer), camera), "no pan").toBe(true);
    pointer("pointerup", from.x + 60, from.y + 40);
  });

  test("a drag under TAP_SLOP moves nothing and makes the frame current with no camera move", async () => {
    const m = await mount({ size: COLUMN_PANE });
    await arrange(true);
    const camera = cameraOf(m.layer);
    const beta = placeOn(m.container, "beta");
    const heading = frameEl(m.container, "beta").querySelector<HTMLElement>("h2")!;
    const at = centreOf(heading);
    pointer("pointerdown", at.x, at.y);
    pointer("pointermove", at.x + 4, at.y + 3);
    pointer("pointerup", at.x + 4, at.y + 3);
    heading.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, button: 0 }),
    );
    await frames(2);
    expect(currentIds(m.container)).toEqual(["beta"]);
    expect(same(cameraOf(m.layer), camera)).toBe(true);
    expect(placeOn(m.container, "beta")).toEqual(beta);
    expect(await stored(m.key), "a tap writes nothing").toEqual(new Map());
  });

  test("a click on a link, a code block or a heading while arranging follows nothing, opens no focus view and moves no camera", async () => {
    const m = await mount({ size: COLUMN_PANE });
    const pre = frameEl(m.container, "alpha").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.dataset["docwalkFocus"], { timeout: 20_000 }).toBe("code");
    await arrange(true);
    const camera = cameraOf(m.layer);
    const hash = location.hash;
    await userEvent.click(frameEl(m.container, "alpha").querySelector<HTMLElement>("a")!);
    await frames(2);
    expect(location.hash).toBe(hash);
    expect(document.activeElement).not.toBe(m.container.querySelector("#user-content-gamma"));
    await userEvent.click(pre);
    await frames(2);
    expect(document.querySelector(".docwalk-focus")).toBeNull();
    await userEvent.click(frameEl(m.container, "gamma").querySelector<HTMLElement>("h2")!);
    await frames(2);
    expect(same(cameraOf(m.layer), camera)).toBe(true);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
  });

  test("a press on empty map still pans; two fingers still pinch", async () => {
    const m = await mount();
    await arrange(true);
    // The pane's own edge, left of the fitted frame: empty map (decision 142).
    const p = m.pane.getBoundingClientRect();
    const camera = cameraOf(m.layer);
    await drag({ x: p.left + 4, y: p.top + 200 }, { x: 0, y: -120 });
    const panned = cameraOf(m.layer);
    expect(panned.y, "a mouse drag on empty map pans").toBeLessThan(camera.y - 100);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });

    // The first finger lands on a frame and drags it; the second ends that drag and pinches.
    const alpha = frameEl(m.container, "alpha");
    const width = alpha.getBoundingClientRect().width;
    const at = onText(m.container, "alpha");
    touch("pointerdown", 1, at.x, at.y);
    touch("pointermove", 1, at.x + 40, at.y);
    await frames(1);
    touch("pointerdown", 2, at.x + 140, at.y);
    await frames(1);
    expect(alpha.style.transform, "the frame is back").toBe("");
    // From 100 px apart to 150 px apart.
    touch("pointermove", 2, at.x + 190, at.y);
    touch("pointerup", 2, at.x + 190, at.y);
    touch("pointerup", 1, at.x + 40, at.y);
    await frames(2);
    expect(alpha.getBoundingClientRect().width / width).toBeCloseTo(1.5, 3);
    expect(placeOn(m.container, "alpha"), "no drop").toEqual({ x: 0, y: 0 });
    expect(await stored(m.key)).toEqual(new Map());
  });

  test("pointercancel puts the frame back", async () => {
    const m = await mount();
    await arrange(true);
    const alpha = frameEl(m.container, "alpha");
    const from = onText(m.container, "alpha");
    pointer("pointerdown", from.x, from.y, { pointerType: "pen" });
    pointer("pointermove", from.x + 100, from.y + 50, { pointerType: "pen" });
    await frames(1);
    expect(alpha.style.transform).not.toBe("");
    pointer("pointercancel", from.x + 100, from.y + 50, { pointerType: "pen" });
    await frames(2);
    expect(alpha.style.transform).toBe("");
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
    expect(await stored(m.key)).toEqual(new Map());
  });

  test("Escape during a drag puts the frame back and the mode stays on", async () => {
    const m = await mount();
    await arrange(true);
    const alpha = frameEl(m.container, "alpha");
    const from = onText(m.container, "alpha");
    pointer("pointerdown", from.x, from.y);
    pointer("pointermove", from.x + 100, from.y + 50);
    await frames(1);
    expect(document.activeElement, "the press took focus to the pane").toBe(m.pane);
    expect(await press("{Escape}")).toBe(true);
    expect(alpha.style.transform).toBe("");
    expect(m.asked, "the mode stays on").toEqual([]);
    expect(m.pane.hasAttribute("data-arrange")).toBe(true);
    // The release of the cancelled drag drops nothing.
    pointer("pointermove", from.x + 160, from.y + 80);
    pointer("pointerup", from.x + 160, from.y + 80);
    await frames(2);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
    expect(await stored(m.key)).toEqual(new Map());
  });

  test("during a drag the route's keys and the wheel move nothing else: no current frame, no camera", async () => {
    // Nothing else moves during a drag (decision 158), so the frame stays under the pointer.
    const m = await mount();
    await arrange(true);
    const camera = cameraOf(m.layer);
    const alpha = frameEl(m.container, "alpha");
    const from = onText(m.container, "alpha");
    pointer("pointerdown", from.x, from.y);
    pointer("pointermove", from.x + 100, from.y + 50);
    await frames(1);
    const held = alpha.style.transform;
    for (const key of [
      "{ArrowRight}",
      "{ArrowDown}",
      "{PageDown}",
      " ",
      "{Shift>} {/Shift}",
      "{Home}",
      "{End}",
      "0",
      "+",
      "-",
    ]) {
      expect(await press(key), `${key} taken`).toBe(true);
      expect(currentIds(m.container), `${key}: current frame`).toEqual(["alpha"]);
      expect(same(cameraOf(m.layer), camera), `${key}: camera`).toBe(true);
    }
    const p = m.pane.getBoundingClientRect();
    for (const ctrlKey of [false, true])
      document.elementFromPoint(from.x + 100, from.y + 50)!.dispatchEvent(
        new WheelEvent("wheel", {
          clientX: p.left + 200,
          clientY: p.top + 200,
          deltaY: 120,
          ctrlKey,
          bubbles: true,
          cancelable: true,
        }),
      );
    await frames(2);
    expect(same(cameraOf(m.layer), camera), "the wheel: camera").toBe(true);
    expect(alpha.style.transform, "still under the pointer").toBe(held);
    pointer("pointerup", from.x + 100, from.y + 50);
    await frames(2);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expect(same(cameraOf(m.layer), camera)).toBe(true);
  });

  test("a remote's step or goto during a drag puts the frame back first, then moves the map", async () => {
    // Nothing else moves during a drag (decision 158): the remote ends the drag, as a second
    // finger does, so the frame never leaves the pointer and the release drops nothing.
    for (const ask of [
      () => outside.handle!.step(1),
      () => {
        outside.handle!.goTo("beta");
        return true;
      },
    ]) {
      const m = await mount({ size: COLUMN_PANE, deck: true });
      await arrange(true);
      const alpha = frameEl(m.container, "alpha");
      const from = onText(m.container, "alpha");
      pointer("pointerdown", from.x, from.y);
      pointer("pointermove", from.x + 60, from.y + 40);
      await frames(2);
      expect(alpha.style.transform).not.toBe("");
      expect(ask(), "the step is taken").toBe(true);
      await frames(2);
      expect(alpha.style.transform, "the drag ended first").toBe("");
      expect(currentIds(m.container)).toEqual(["beta"]);
      pointer("pointermove", from.x + 90, from.y + 60);
      pointer("pointerup", from.x + 90, from.y + 60);
      await frames(2);
      expect(placeOn(m.container, "alpha"), "the release drops nothing").toEqual({ x: 0, y: 0 });
      expect(await stored(m.key)).toEqual(new Map());
      reactRoot?.unmount();
      reactRoot = null;
      document.body.replaceChildren();
    }
  });

  /** Where a frame is drawn, in whole CSS pixels of the window. */
  const drawnBox = (container: HTMLElement, id: string) => {
    const box = frameEl(container, id).getBoundingClientRect();
    return { x: Math.round(box.x), y: Math.round(box.y) };
  };
  /** Another element's pixels, one off at most: a place is whole map units. */
  const expectAtPixel = (is: Place, was: Place, why: string) =>
    expect(near(is, was), `${why}: ${JSON.stringify(is)}, held at ${JSON.stringify(was)}`).toBe(
      true,
    );

  test("a frame above that grows during a drag does not move the held frame, and the drop lands where it was held", async () => {
    // Diagrams and images settle late, so heights change under a drag. The drop used the frame's
    // old slot and put it a frame's growth away from the pointer.
    const m = await mount();
    await arrange(true);
    await press("{PageDown}---");
    const p = centreOf(frameEl(m.container, "beta"));
    const slot = placeOn(m.container, "beta");
    const dx = 1400 * cameraOf(m.layer).scale;
    pointer("pointerdown", p.x, p.y);
    pointer("pointermove", p.x + dx, p.y);
    await frames(2);
    const held = drawnBox(m.container, "beta");
    const extra = document.createElement("div");
    extra.style.height = "900px";
    frameEl(m.container, "alpha").querySelector(".docwalk-slide-body")!.append(extra);
    await expect.poll(() => placeOn(m.container, "beta").y).toBeGreaterThan(slot.y + 500);
    await frames(2);
    expectAtPixel(drawnBox(m.container, "beta"), held, "still under the resting pointer");
    pointer("pointerup", p.x + dx, p.y);
    await frames(3);
    expectAtPixel(drawnBox(m.container, "beta"), held, "dropped there");
    expect(placeOn(m.container, "beta").x).toBeGreaterThan(slot.x + 1300);
  });

  test("a live edit during a drag puts the frame back; the rest of the press moves nothing", async () => {
    const m = await mount();
    await arrange(true);
    const p = onText(m.container, "alpha");
    pointer("pointerdown", p.x, p.y);
    pointer("pointermove", p.x + 100, p.y);
    await frames(2);
    flushSync(() => outside.setMarkdown?.(`${DOC}\nNew words.\n`));
    await frames(3);
    pointer("pointermove", p.x + 150, p.y);
    pointer("pointerup", p.x + 150, p.y);
    await frames(3);
    const alpha = frameEl(m.container, "alpha");
    expect(alpha.style.transform).toBe("");
    expect(alpha.hasAttribute("data-dragging")).toBe(false);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
    expect(await stored(m.key)).toEqual(new Map());
    // The next drag works on the new frames.
    await drag(onText(m.container, "alpha"), { x: 100, y: 0 });
    expect(placeOn(m.container, "alpha").x).toBeGreaterThan(0);
  });

  test("another pointer on another frame during a pen's drag takes nothing over and moves no camera", async () => {
    // A palm or a finger beside the pen: the pen's frame stayed drawn where it was left for good.
    const m = await mount({ size: COLUMN_PANE });
    await arrange(true);
    await press("0");
    const pen = { pointerType: "pen", pointerId: 7 };
    const p = centreOf(frameEl(m.container, "alpha"));
    const q = centreOf(frameEl(m.container, "gamma"));
    const camera = cameraOf(m.layer);
    pointer("pointerdown", p.x, p.y, pen);
    pointer("pointermove", p.x + 40, p.y, pen);
    touch("pointerdown", 9, q.x, q.y);
    touch("pointermove", 9, q.x + 30, q.y + 30);
    await frames(2);
    expect(same(cameraOf(m.layer), camera), "the finger pans nothing").toBe(true);
    pointer("pointermove", p.x + 60, p.y, pen);
    pointer("pointerup", p.x + 60, p.y, pen);
    touch("pointerup", 9, q.x + 30, q.y + 30);
    await frames(3);
    const alpha = moved({ x: 0, y: 0 }, { x: 60, y: 0 }, camera.scale);
    expect(near(placeOn(m.container, "alpha"), alpha)).toBe(true);
    expect(frameEl(m.container, "alpha").style.transform).toBe("");
    expect([...(await stored(m.key)).keys()]).toEqual(["alpha"]);
  });

  test("Safari's pinch during a drag zooms nothing, also after the drop", async () => {
    const m = await mount();
    await arrange(true);
    const gesture = (type: string, scale: number) =>
      m.pane.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          scale,
          clientX: 300,
          clientY: 300,
        }),
      );
    const p = onText(m.container, "alpha");
    const camera = cameraOf(m.layer);
    pointer("pointerdown", p.x, p.y);
    pointer("pointermove", p.x + 100, p.y);
    gesture("gesturestart", 1);
    gesture("gesturechange", 1.5);
    await frames(2);
    expect(same(cameraOf(m.layer), camera)).toBe(true);
    pointer("pointerup", p.x + 100, p.y);
    gesture("gesturechange", 1.6);
    await frames(2);
    expect(same(cameraOf(m.layer), camera), "the rest of the same pinch").toBe(true);
    gesture("gesturestart", 1);
    gesture("gesturechange", 0.5);
    await frames(2);
    expect(cameraOf(m.layer).scale, "a new pinch zooms").toBeLessThan(camera.scale);
  });

  test("a mouse that comes back with no button down has lost its release: the frame goes back", async () => {
    // Released over a system dialog or another window: without this the frame followed the
    // pointer around the map with no button held, until a click dropped it anywhere.
    const m = await mount();
    await arrange(true);
    const p = onText(m.container, "alpha");
    pointer("pointerdown", p.x, p.y);
    pointer("pointermove", p.x + 100, p.y);
    await frames(2);
    pointer("pointermove", p.x + 200, p.y, { buttons: 0 });
    pointer("pointermove", p.x + 250, p.y, { buttons: 0 });
    await frames(2);
    const alpha = frameEl(m.container, "alpha");
    expect(alpha.style.transform).toBe("");
    expect(alpha.hasAttribute("data-dragging")).toBe(false);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
    expect(await stored(m.key)).toEqual(new Map());
    expect(m.pane.hasAttribute("data-arrange"), "the mode stays on").toBe(true);
  });

  test("a frame dragged above or left of the origin stops at 0", async () => {
    const key = layoutKey();
    await storeLayout(key, { alpha: { x: 100, y: 50 } });
    const m = await mount({ key });
    await drawnAt(m.container, "alpha", { x: 100, y: 50 });
    await arrange(true);
    await drag(onText(m.container, "alpha"), { x: -300, y: -200 });
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
    await expect.poll(() => stored(key)).toEqual(new Map([["alpha", { x: 0, y: 0 }]]));
  });

  test("a frame dropped on an earlier frame lands below it, plus FRAME_GAP, and that place is stored", async () => {
    const m = await mount({ size: COLUMN_PANE });
    await arrange(true);
    const scale = cameraOf(m.layer).scale;
    const beta = placeOn(m.container, "beta");
    const betaHeight = Math.ceil(
      Number.parseFloat(getComputedStyle(frameEl(m.container, "beta")).height),
    );
    const gamma = placeOn(m.container, "gamma");
    // Up onto the middle of beta, and a little to the right.
    const delta = { x: 40, y: -((gamma.y - beta.y - betaHeight / 2) * scale) };
    await drag(onText(m.container, "gamma"), delta);
    const x = moved(gamma, delta, scale).x;
    const expected = { x, y: beta.y + betaHeight + FRAME_GAP };
    expect(
      near(placeOn(m.container, "gamma"), expected),
      `${JSON.stringify(placeOn(m.container, "gamma"))}`,
    ).toBe(true);
    const drawn = placeOn(m.container, "gamma");
    await expect.poll(() => stored(m.key)).toEqual(new Map([["gamma", drawn]]));
    expect(placeOn(m.container, "beta"), "an earlier frame never moves").toEqual(beta);
  });

  test("with the mode off a drag on a frame's chrome pans as before (the control for the tests above)", async () => {
    const m = await mount();
    const camera = cameraOf(m.layer);
    const alpha = frameEl(m.container, "alpha").getBoundingClientRect();
    // The frame's own box outside its body: empty map for a mouse (decision 142).
    await drag({ x: alpha.left + 4, y: alpha.top + 4 }, { x: 0, y: -120 });
    expect(cameraOf(m.layer).y).toBeLessThan(camera.y - 100);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
  });
});

/**
 * Holds every successful IndexedDB `get` until `release()`, so a test can act
 * before the stored layout's read lands. `stored()` reads only once released.
 */
function holdReads() {
  const held: IDBRequest[] = [];
  const realGet = IDBObjectStore.prototype.get;
  const spy = vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (
    this: IDBObjectStore,
    query: IDBValidKey | IDBKeyRange,
  ) {
    const req = realGet.call(this, query);
    req.addEventListener("success", (event) => {
      if (!event.isTrusted) return;
      event.stopImmediatePropagation();
      held.push(req);
    });
    return req;
  });
  return {
    held,
    release() {
      spy.mockRestore();
      for (const req of held) req.dispatchEvent(new Event("success"));
    },
  };
}

describe("the stored layout and this page's moves (decision 158, Storage)", () => {
  test("a move made before the stored layout's read lands keeps the other stored places", async () => {
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const reads = holdReads();
    const m = await mount({ key });
    await expect.poll(() => reads.held.length).toBeGreaterThan(0);
    await arrange(true);
    await press("{ArrowRight}");
    // No write may land before the read has.
    await new Promise((resolve) => setTimeout(resolve, 200));
    reads.release();
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    expect(placeOn(m.container, "alpha"), "this page's move stays").toEqual({ x: FRAME_GAP, y: 0 });
    await expect
      .poll(() => stored(key))
      .toEqual(
        new Map([
          ["beta", { x: 1500, y: 100 }],
          ["alpha", { x: FRAME_GAP, y: 0 }],
        ]),
      );
    expect(m.moved.at(-1)).toBe(2);
  });

  test("a reset confirmed before the stored layout's read lands deletes the record, after the read", async () => {
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const reads = holdReads();
    const m = await mount({ key });
    await expect.poll(() => reads.held.length).toBeGreaterThan(0);
    await arrange(true);
    await press("{ArrowRight}");
    await userEvent.click(buttonNamed(m.container, "Reset layout")!);
    await expect.poll(dialog).not.toBeNull();
    await userEvent.click(dialogButton("Reset layout")!);
    await expect.poll(dialog).toBeNull();
    reads.release();
    await frames(3);
    expect(placeOn(m.container, "beta").x, "the reset took the stored places too").toBe(0);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
    await expect.poll(() => stored(key)).toEqual(new Map());
  });

  test("moves made before the document has a key are kept, with its stored places, once it has one", async () => {
    // App works the key out after the map can show (a hash, an IndexedDB read).
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const m = await mount({ key, keyless: true });
    await arrange(true);
    await press("{ArrowRight}");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await stored(key), "nothing written with no key").toEqual(
      new Map([["beta", { x: 1500, y: 100 }]]),
    );
    flushSync(() => outside.setKey?.(key));
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    expect(placeOn(m.container, "alpha")).toEqual({ x: FRAME_GAP, y: 0 });
    await expect
      .poll(() => stored(key))
      .toEqual(
        new Map([
          ["beta", { x: 1500, y: 100 }],
          ["alpha", { x: FRAME_GAP, y: 0 }],
        ]),
      );
  });

  test("a move made while one document gives way to another goes to the new one, without the old one's places", async () => {
    const first = layoutKey();
    const next = layoutKey();
    await storeLayout(first, { beta: { x: 1500, y: 100 } });
    await storeLayout(next, { gamma: { x: 1600, y: 0 } });
    const m = await mount({ key: first });
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    flushSync(() => outside.setKey?.(null));
    await arrange(true);
    await press("{ArrowRight}");
    flushSync(() => outside.setKey?.(next));
    await drawnAt(m.container, "gamma", { x: 1600, y: 0 });
    expect(placeOn(m.container, "beta").x, "the first document's place is gone").toBe(0);
    expect(placeOn(m.container, "alpha")).toEqual({ x: FRAME_GAP, y: 0 });
    await expect
      .poll(() => stored(next))
      .toEqual(
        new Map([
          ["gamma", { x: 1600, y: 0 }],
          ["alpha", { x: FRAME_GAP, y: 0 }],
        ]),
      );
    expect(await stored(first), "the first document keeps its own").toEqual(
      new Map([["beta", { x: 1500, y: 100 }]]),
    );
  });

  for (const [when, openedFirst] of [
    ["opened before the switch", true],
    ["opened during the switch", false],
  ] as const) {
    test(`a reset confirmed while one document gives way to another, ${when}, deletes the first one's record and leaves the next one's`, async () => {
      const first = layoutKey();
      const next = layoutKey();
      await storeLayout(first, { beta: { x: 1500, y: 100 } });
      await storeLayout(next, { gamma: { x: 1600, y: 0 } });
      const m = await mount({ key: first });
      await drawnAt(m.container, "beta", { x: 1500, y: 100 });
      if (openedFirst) flushSync(() => outside.setResetOpen?.(true));
      flushSync(() => outside.setKey?.(null));
      if (!openedFirst) flushSync(() => outside.setResetOpen?.(true));
      await expect.poll(dialog).not.toBeNull();
      await userEvent.click(dialogButton("Reset layout")!);
      await expect.poll(dialog).toBeNull();
      // The reader reset the places they saw: the first document's.
      await expect.poll(() => stored(first)).toEqual(new Map());
      flushSync(() => outside.setKey?.(next));
      // Never a record the next document's read had yet to show.
      await drawnAt(m.container, "gamma", { x: 1600, y: 0 });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await stored(next)).toEqual(new Map([["gamma", { x: 1600, y: 0 }]]));
      expect(placeOn(m.container, "gamma")).toEqual({ x: 1600, y: 0 });
    });
  }

  for (const [how, gap] of [
    ["after a gap in the key", true],
    ["with no gap", false],
  ] as const) {
    test(`another document that arrives under the open reset dialog, ${how}, closes it: nothing is reset`, async () => {
      // Confirmed now, the dialog would reset a document it was not opened for.
      const first = layoutKey();
      const next = layoutKey();
      await storeLayout(first, { beta: { x: 1500, y: 100 } });
      await storeLayout(next, { gamma: { x: 1600, y: 0 } });
      const m = await mount({ key: first });
      await drawnAt(m.container, "beta", { x: 1500, y: 100 });
      await arrange(true);
      await userEvent.click(buttonNamed(m.container, "Reset layout")!);
      await expect.poll(dialog).not.toBeNull();
      if (gap) flushSync(() => outside.setKey?.(null));
      flushSync(() => outside.setKey?.(next));
      await expect.poll(dialog).toBeNull();
      await drawnAt(m.container, "gamma", { x: 1600, y: 0 });
      expect(await stored(first)).toEqual(new Map([["beta", { x: 1500, y: 100 }]]));
      expect(await stored(next)).toEqual(new Map([["gamma", { x: 1600, y: 0 }]]));
      // The Reset button that opened the dialog went with the first document's places.
      expect(m.container.contains(document.activeElement), "focus on the map").toBe(true);
    });
  }

  test("the same document's key going away and coming back leaves the reset dialog open", async () => {
    // A file reloaded from disk is read again: the reader's question still stands.
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const m = await mount({ key });
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    flushSync(() => outside.setResetOpen?.(true));
    await expect.poll(dialog).not.toBeNull();
    flushSync(() => outside.setKey?.(null));
    flushSync(() => outside.setKey?.(key));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await userEvent.click(dialogButton("Reset layout")!);
    await expect.poll(() => stored(key)).toEqual(new Map());
    await expect.poll(() => placeOn(m.container, "beta").x).toBe(0);
  });

  test("a key that goes away and comes back (K, none, K) before its read lands: drawn and stored agree", async () => {
    // The returning key's read must come after the writes queued before the gap.
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const reads = holdReads();
    const m = await mount({ key });
    await expect.poll(() => reads.held.length).toBeGreaterThan(0);
    await arrange(true);
    await press("{ArrowRight}");
    flushSync(() => outside.setKey?.(null));
    flushSync(() => outside.setKey?.(key));
    await new Promise((resolve) => setTimeout(resolve, 200));
    reads.release();
    await expect
      .poll(() => stored(key))
      .toEqual(
        new Map([
          ["beta", { x: 1500, y: 100 }],
          ["alpha", { x: FRAME_GAP, y: 0 }],
        ]),
      );
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    expect(placeOn(m.container, "alpha"), "this page's move stays drawn").toEqual({
      x: FRAME_GAP,
      y: 0,
    });
  });
});

describe("a layout that cannot be saved lasts for the page (decision 158, as 105)", () => {
  /** Another view and back to the map: App unmounts it and mounts a new one. */
  async function leaveAndReturn(m: Mounted, over: Parameters<typeof mount>[0] = {}) {
    reactRoot?.unmount();
    m.container.remove();
    return mount({ key: m.key, ...over });
  }

  test("in memory, for a document with no lasting identity: the places are back when the map is", async () => {
    const m = await mount({ unidentified: true });
    await arrange(true);
    await press("{ArrowRight}");
    const back = await leaveAndReturn(m, { unidentified: true });
    await drawnAt(back.container, "alpha", { x: FRAME_GAP, y: 0 });
    expect(back.moved.at(-1), "Reset is offered again").toBe(1);
    expect(await stored(m.key), "nothing reached IndexedDB").toEqual(new Map());
  });

  test("when the browser refuses the writes: the places are back, and the notice reaches the map shown now", async () => {
    const m = await mount();
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("The database connection is closing.", "InvalidStateError");
    });
    await arrange(true);
    await press("{ArrowRight}");
    await expect.poll(() => m.notices).toHaveLength(1);
    const back = await leaveAndReturn(m);
    await drawnAt(back.container, "alpha", { x: FRAME_GAP, y: 0 });
    // Another document's first refused write is told to this map's app, not to the first one's.
    const next = await leaveAndReturn(back, { key: layoutKey() });
    await arrange(true);
    await press("{ArrowRight}");
    await expect.poll(() => next.notices).toHaveLength(1);
    expect(m.notices).toHaveLength(1);
  });
});

/** Where a frame's top-left corner is on screen, in pane pixels. */
function cornerOf(m: Mounted, id: string) {
  const f = frameEl(m.container, id).getBoundingClientRect();
  const p = m.pane.getBoundingClientRect();
  return { x: f.left - p.left - m.pane.clientLeft, y: f.top - p.top - m.pane.clientTop };
}

const inPane = (m: Mounted, at: { x: number; y: number }) =>
  at.x >= 0 && at.y >= 0 && at.x <= m.pane.clientWidth && at.y <= m.pane.clientHeight;

/** Every `put` into IndexedDB from now on, the layout store's included. */
const countPuts = () => vi.spyOn(IDBObjectStore.prototype, "put");

describe("moving a frame with the keys (decision 158, Keys; WCAG 2.5.7)", () => {
  test("while arranging, ArrowRight moves the current frame 64 units right and does not change the current frame", async () => {
    const m = await mount();
    await arrange(true);
    const camera = cameraOf(m.layer);
    expect(await press("{ArrowRight}"), "the key is the mode's").toBe(true);
    expect(placeOn(m.container, "alpha")).toEqual({ x: FRAME_GAP, y: 0 });
    expect(currentIds(m.container)).toEqual(["alpha"]);
    // Its corner is still in the pane: the camera stays.
    expect(same(cameraOf(m.layer), camera)).toBe(true);
    await press("{ArrowDown}{ArrowDown}{ArrowLeft}");
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 2 * FRAME_GAP });
    await press("{ArrowUp}{ArrowUp}{ArrowUp}");
    expect(placeOn(m.container, "alpha"), "the origin holds").toEqual({ x: 0, y: 0 });
  });

  test("Up and Left with an earlier frame in the way move nothing rather than throw the frame below it", async () => {
    const m = await mount();
    await arrange(true);
    await press("{PageDown}");
    const slot = placeOn(m.container, "beta");
    // The gap closes, and then Up has no room: it used to bounce back down.
    await press("{ArrowUp}{ArrowUp}{ArrowUp}");
    const up = placeOn(m.container, "beta");
    expect(up).toEqual({ x: 0, y: slot.y - 3 * FRAME_GAP });
    await press("{ArrowUp}");
    expect(placeOn(m.container, "beta")).toEqual(up);
    // Beside the column at the top, Left stops at its edge.
    await press("{ArrowRight}".repeat(21) + "{ArrowUp}".repeat(40));
    expect(placeOn(m.container, "beta")).toEqual({ x: 21 * FRAME_GAP, y: 0 });
    await press("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    expect(placeOn(m.container, "beta")).toEqual({ x: 20 * FRAME_GAP, y: 0 });
  });

  test("the first arrow brings a current frame that is out of the pane back into it", async () => {
    const m = await mount();
    await arrange(true);
    for (let i = 0; i < 6; i++) {
      m.pane.dispatchEvent(
        new WheelEvent("wheel", { deltaY: 300, bubbles: true, cancelable: true }),
      );
      await frames(1);
    }
    expect(
      cornerOf(m, "alpha").y + frameEl(m.container, "alpha").offsetHeight,
      "gone",
    ).toBeLessThan(0);
    await press("{ArrowRight}");
    expect(placeOn(m.container, "alpha")).toEqual({ x: FRAME_GAP, y: 0 });
    const corner = cornerOf(m, "alpha");
    expect(inPane(m, corner), `corner at ${JSON.stringify(corner)}`).toBe(true);
  });

  test("the status says once per burst where the frame is, or that it had no room", async () => {
    // Each arrow read out would bury the result; none of them left a blind reader guessing.
    const m = await mount();
    await arrange(true);
    const said: string[] = [];
    const status = m.pane.querySelector('[role="status"]')!;
    const observer = new MutationObserver(() => said.push(status.textContent ?? ""));
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const pause = async () => {
      vi.advanceTimersByTime(500);
      await frames(1);
    };
    try {
      await press("{ArrowRight}{ArrowRight}{ArrowDown}");
      expect(said, "not while the keys come").toEqual([]);
      await pause();
      await press("{ArrowUp}{ArrowUp}");
      await pause();
      await press("{ArrowUp}");
      await pause();
      chooseLocale("tr");
      await press("{ArrowUp}");
      await pause();
      await press("{ArrowRight}");
      await pause();
      expect(said).toEqual([
        "Alpha moved: 128 across, 64 down",
        "Alpha moved: 128 across, 0 down",
        "No room to move Alpha that way",
        "Alpha o yöne taşınamıyor, yer yok",
        "Alpha taşındı: 192 sağa, 0 aşağı",
      ]);
      // The next frame's own announcement is newer than the burst before it.
      await press("{ArrowRight}{PageDown}");
      await pause();
      expect(statusOf(m.pane)).toBe("Beta, 2 / 3");
    } finally {
      observer.disconnect();
      vi.useRealTimers();
    }
  });

  test("PageDown makes the next frame current and ArrowDown then moves that one", async () => {
    const m = await mount();
    await arrange(true);
    const alpha = placeOn(m.container, "alpha");
    const beta = placeOn(m.container, "beta");
    await press("{PageDown}");
    expect(currentIds(m.container)).toEqual(["beta"]);
    await press("{ArrowDown}");
    expect(placeOn(m.container, "beta")).toEqual({ x: beta.x, y: beta.y + FRAME_GAP });
    expect(placeOn(m.container, "alpha")).toEqual(alpha);
    // Home, End and Space still walk the route.
    await press("{End}");
    expect(currentIds(m.container)).toEqual(["gamma"]);
    await press("{Home}");
    expect(currentIds(m.container)).toEqual(["alpha"]);
    await press(" ");
    expect(currentIds(m.container)).toEqual(["beta"]);
    expect(m.pane.hasAttribute("data-arrange")).toBe(true);
  });

  test("a frame moved past the pane's edge keeps its top-left in the pane", async () => {
    const m = await mount();
    await arrange(true);
    let moves = 0;
    for (let i = 1; i <= 24; i++) {
      const before = cameraOf(m.layer);
      await press("{ArrowRight}");
      expect(placeOn(m.container, "alpha").x).toBe(i * FRAME_GAP);
      const corner = cornerOf(m, "alpha");
      expect(inPane(m, corner), `press ${i}: corner at ${JSON.stringify(corner)}`).toBe(true);
      if (!same(cameraOf(m.layer), before)) moves++;
    }
    expect(moves, "the camera followed only when the corner would have left").toBeGreaterThan(0);
    expect(moves).toBeLessThan(24);
  });

  test("a reader who scrolled inside a tall frame does not jump when it moves", async () => {
    // The corner is above the pane already; a move that does not take it out keeps the camera.
    const tall = ["## Alpha", "", para("Alpha", 60), "", "## Beta", "", para("Beta", 2), ""].join(
      "\n",
    );
    const m = await mount({ markdown: tall });
    await arrange(true);
    const at = {
      x: m.pane.getBoundingClientRect().left + 300,
      y: m.pane.getBoundingClientRect().top + 300,
    };
    const target = document.elementFromPoint(at.x, at.y)!;
    target.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: at.x,
        clientY: at.y,
        deltaY: 900,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frames(2);
    expect(cornerOf(m, "alpha").y, "scrolled into the frame").toBeLessThan(0);
    m.pane.focus();
    const camera = cameraOf(m.layer);
    await press("{ArrowRight}");
    expect(placeOn(m.container, "alpha")).toEqual({ x: FRAME_GAP, y: 0 });
    expect(same(cameraOf(m.layer), camera)).toBe(true);
  });

  test("each arrow is written as it is pressed, before the write of the one before it is done", async () => {
    // A reload can come right after any of them, and a page that goes runs no more events:
    // a write waiting for a timer or for the last write's `complete` would be lost.
    const m = await mount();
    await arrange(true);
    await stored(m.key);
    const puts = countPuts();
    const written: number[] = [];
    for (let i = 1; i <= 3; i++) {
      m.pane.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      // Microtasks alone: no event of the transaction before has run.
      for (let n = 0; n < 5; n++) await Promise.resolve();
      written.push(puts.mock.calls.length);
    }
    expect(written).toEqual([1, 2, 3]);
    await expect
      .poll(() => stored(m.key))
      .toEqual(new Map([["alpha", { x: 3 * FRAME_GAP, y: 0 }]]));
  });

  test("a store that refuses every write says so once, not on every drop and arrow", async () => {
    // A closed connection after `versionchange` makes every write throw (decision 158, as 105).
    const m = await mount();
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("The database connection is closing.", "InvalidStateError");
    });
    await arrange(true);
    await drag(onText(m.container, "alpha"), { x: 60, y: 0 });
    await drag(onText(m.container, "alpha"), { x: 60, y: 0 });
    await press("{ArrowRight}");
    await expect.poll(() => m.notices.length).toBeGreaterThan(0);
    expect(m.notices).toEqual([
      "This map layout could not be saved in this browser. The frames stay where you put them until the page closes.",
    ]);
  });

  test("with arrange off, the arrows walk the route as before", async () => {
    // Decision 145's keys: the mode alone gives the arrows to the frame.
    const m = await mount();
    await arrange(true);
    await arrange(false);
    m.pane.focus();
    await press("{ArrowRight}");
    expect(currentIds(m.container)).toEqual(["beta"]);
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
    expect(await stored(m.key)).toEqual(new Map());
  });

  test("an arrow on a box that scrolls that way scrolls it, as on the route", async () => {
    const wide = [
      "## Alpha",
      "",
      "```ts",
      `const wide = "${"x".repeat(400)}";`,
      "```",
      "",
      "## Beta",
      "",
      "b",
      "",
    ].join("\n");
    const m = await mount({ markdown: wide });
    await arrange(true);
    const pre = frameEl(m.container, "alpha").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.scrollWidth > pre.clientWidth).toBe(true);
    pre.tabIndex = 0;
    pre.focus();
    await press("{ArrowRight}");
    expect(placeOn(m.container, "alpha")).toEqual({ x: 0, y: 0 });
  });
});

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const dialogButton = (name: string) =>
  [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find(
    (b) => b.textContent === name,
  );

describe("reset (decision 158, Reset)", () => {
  test("while arranging with a moved frame, the bar shows 'Reset layout' in place of 'Present the map'; with nothing moved it shows neither Reset nor a disabled button", async () => {
    const m = await mount();
    await arrange(true);
    expect(buttonNamed(m.container, "Reset layout"), "nothing moved").toBeUndefined();
    expect(buttonNamed(m.container, "Present the map")).toBeDefined();
    expect(m.container.querySelector("button[disabled], [aria-disabled='true']")).toBeNull();
    await press("{ArrowRight}");
    const reset = buttonNamed(m.container, "Reset layout")!;
    expect(reset, "a frame is moved").toBeDefined();
    expect(buttonNamed(m.container, "Present the map")).toBeUndefined();
    expect(m.pane.contains(reset), "in the bar").toBe(false);
    expect(reset.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(m.moved).toEqual([1]);
    // With the mode off the bar is the presenter's again.
    await arrange(false);
    expect(buttonNamed(m.container, "Reset layout")).toBeUndefined();
    expect(buttonNamed(m.container, "Present the map")).toBeDefined();
  });

  test("Reset asks in an alert dialog with Cancel focused; Cancel keeps the layout and the record", async () => {
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const m = await mount({ key });
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    expect(m.moved).toEqual([1]);
    await arrange(true);
    await userEvent.click(buttonNamed(m.container, "Reset layout")!);
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.querySelector("h2")?.textContent).toBe("Reset the map layout?");
    expect(dialog()!.textContent).toContain(
      "Every frame you moved goes back to its place in the column, in this browser. You cannot get the layout back.",
    );
    expect(document.activeElement?.textContent).toBe("Cancel");
    await userEvent.click(dialogButton("Cancel")!);
    await expect.poll(dialog).toBeNull();
    expect(placeOn(m.container, "beta")).toEqual({ x: 1500, y: 100 });
    expect(await stored(key)).toEqual(new Map([["beta", { x: 1500, y: 100 }]]));
  });

  test("confirming puts every frame back in its slot, deletes the record and fits the current frame", async () => {
    const m = await mount();
    const column = new Map(["alpha", "beta", "gamma"].map((id) => [id, placeOn(m.container, id)]));
    await arrange(true);
    await press("{ArrowRight}{ArrowRight}{PageDown}{ArrowDown}");
    await expect
      .poll(() => stored(m.key))
      .toEqual(
        new Map([
          ["alpha", { x: 2 * FRAME_GAP, y: 0 }],
          ["beta", { x: 0, y: column.get("beta")!.y + FRAME_GAP }],
        ]),
      );
    // A zoom by hand, so the fit shows.
    await press("+");
    expect(m.moved.at(-1)).toBe(2);
    await userEvent.click(buttonNamed(m.container, "Reset layout")!);
    await expect.poll(dialog).not.toBeNull();
    await userEvent.click(dialogButton("Reset layout")!);
    await expect.poll(dialog).toBeNull();
    await frames(2);
    // The Reset button that opened the dialog has gone: focus is not left on <body>.
    expect(document.activeElement, "focus on the pane").toBe(m.pane);
    for (const [id, place] of column) expect(placeOn(m.container, id), `${id}`).toEqual(place);
    await expect.poll(() => stored(m.key)).toEqual(new Map());
    expect(currentIds(m.container)).toEqual(["beta"]);
    await expect.poll(() => same(cameraOf(m.layer), fittedTo(m, "beta"))).toBe(true);
    expect(statusOf(m.pane)).toBe("Map layout reset.");
    expect(m.moved.at(-1)).toBe(0);
    expect(buttonNamed(m.container, "Present the map"), "nothing left to reset").toBeDefined();
  });

  test("after a confirmed reset the keys stay on the map: an arrow moves the current frame again", async () => {
    const m = await mount();
    await arrange(true);
    await press("{ArrowRight}");
    await userEvent.click(buttonNamed(m.container, "Reset layout")!);
    await expect.poll(dialog).not.toBeNull();
    await userEvent.click(dialogButton("Reset layout")!);
    await expect.poll(dialog).toBeNull();
    await frames(3);
    expect(document.activeElement, "focus on the pane").toBe(m.pane);
    await press("{ArrowRight}");
    expect(placeOn(m.container, "alpha")).toEqual({ x: FRAME_GAP, y: 0 });
  });

  test("Cancel gives focus back to the bar's Reset layout", async () => {
    const m = await mount();
    await arrange(true);
    await press("{ArrowRight}");
    const reset = buttonNamed(m.container, "Reset layout")!;
    await userEvent.click(reset);
    await expect.poll(dialog).not.toBeNull();
    await userEvent.click(dialogButton("Cancel")!);
    await expect.poll(dialog).toBeNull();
    await frames(3);
    expect(document.activeElement, "focus on the button that opened it").toBe(reset);
  });

  test("the app's resetOpen opens the same dialog, also with the mode off", async () => {
    // The palette's "Reset map layout…" (App) opens it through the state App holds.
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const m = await mount({ key });
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    flushSync(() => outside.setResetOpen?.(true));
    await expect.poll(dialog).not.toBeNull();
    await userEvent.click(dialogButton("Reset layout")!);
    await expect.poll(() => placeOn(m.container, "beta").x).toBe(0);
    await expect.poll(() => stored(key)).toEqual(new Map());
  });

  test("the dialog in Turkish", async () => {
    chooseLocale("tr");
    const key = layoutKey();
    await storeLayout(key, { beta: { x: 1500, y: 100 } });
    const m = await mount({ key });
    await drawnAt(m.container, "beta", { x: 1500, y: 100 });
    await arrange(true);
    expect(buttonNamed(m.container, "Çerçeveleri yerleştir")).toBeDefined();
    await userEvent.click(buttonNamed(m.container, "Yerleşimi sıfırla")!);
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.querySelector("h2")?.textContent).toBe("Harita yerleşimi sıfırlansın mı?");
    expect(dialog()!.textContent).toContain(
      "Taşıdığınız her çerçeve bu tarayıcıda sütundaki yerine döner. Yerleşim geri getirilemez.",
    );
    expect(dialogButton("Yerleşimi sıfırla")).toBeDefined();
    expect(document.activeElement?.textContent).toBe("Vazgeç");
    await userEvent.click(dialogButton("Vazgeç")!);
    await expect.poll(dialog).toBeNull();
  });
});
