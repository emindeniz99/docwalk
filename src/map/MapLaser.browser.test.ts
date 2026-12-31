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
import { LASER_SIZE } from "../annotate/laserTrail";
import { parseMarkdown } from "../sectioning/sectionize";
import MapView, { type MapHandle } from "./MapView";
import {
  COLUMN_PANE,
  currentIds,
  frame,
  frameEl,
  frames,
  mapContainer,
  para,
  PANE,
  placedMap,
  reduceMotion,
  statusOf,
} from "./testMap";

/**
 * Decision 149, the map's own laser. `L` and the app (the palette) switch it
 * through MapView's `laser` prop, as App holds it; Escape switches it off.
 * While it is on, a mouse, pen or one finger points and does nothing else,
 * and the wheel, two fingers and the route's keys work as before. The dot is
 * drawn in screen pixels over the pane, so it keeps one size at every zoom.
 * With the laser off nothing here changes the map: MapView.browser.test.ts
 * and MapRoute.browser.test.ts run unchanged for that.
 */

const outside: {
  setLaser: ((on: boolean) => void) | null;
  handle: MapHandle | null;
} = { setLaser: null, handle: null };
let reactRoot: ReactRoot | null = null;

afterEach(() => {
  vi.restoreAllMocks();
  reactRoot?.unmount();
  reactRoot = null;
  outside.setLaser = null;
  outside.handle = null;
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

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

interface Mounted {
  container: HTMLElement;
  pane: HTMLElement;
  layer: HTMLElement;
  /** Every laser state MapView asked for, in order. */
  asked: boolean[];
}

/** MapView with the laser held outside it, as App holds it, once its first placement is shown. */
async function mount(markdown = DOC, size = PANE): Promise<Mounted> {
  const container = await mapContainer(size);
  const root = parseMarkdown(markdown);
  const asked: boolean[] = [];
  function Harness() {
    const [laser, setLaser] = useState(false);
    const [handle, setHandle] = useState<MapHandle | null>(null);
    useEffect(() => {
      outside.setLaser = setLaser;
    }, []);
    useEffect(() => {
      outside.handle = handle;
    }, [handle]);
    return h(MapView, {
      ref: setHandle,
      root,
      laser,
      onLaserChange: (on: boolean) => {
        asked.push(on);
        setLaser(on);
      },
    });
  }
  const react = createRoot(container);
  reactRoot = react;
  flushSync(() => react.render(h(Harness)));
  const { pane, layer } = await placedMap(container);
  return { container, pane, layer, asked };
}

/** Switches the laser from outside, as the palette entry does through App. */
async function switchLaser(on: boolean) {
  flushSync(() => outside.setLaser?.(on));
  await frames(1);
}

/**
 * Sends `keys` to the focused element; says whether the last key was
 * prevented once dispatched, and whether it reached a listener bubbling on
 * window, where App's own Escape listens.
 */
async function press(keys: string): Promise<{ prevented: boolean; reachedWindow: boolean }> {
  let last: KeyboardEvent | null = null;
  let reachedWindow = false;
  const onCapture = (event: KeyboardEvent) => {
    last = event;
    reachedWindow = false;
  };
  const onBubble = () => {
    reachedWindow = true;
  };
  window.addEventListener("keydown", onCapture, true);
  window.addEventListener("keydown", onBubble);
  try {
    await userEvent.keyboard(keys);
  } finally {
    window.removeEventListener("keydown", onCapture, true);
    window.removeEventListener("keydown", onBubble);
  }
  await frames(2);
  return { prevented: (last as KeyboardEvent | null)?.defaultPrevented ?? false, reachedWindow };
}

const isOn = (pane: HTMLElement) => pane.hasAttribute("data-laser");

const dot = (root: ParentNode = document) =>
  root.querySelector<SVGCircleElement>(".docwalk-map-laser circle");
const trail = (root: ParentNode = document) =>
  root.querySelector<SVGPathElement>(".docwalk-map-laser path");

/** The layer's transform: the camera, as the view wrote it. */
const cameraOf = (layer: HTMLElement) => layer.style.transform;

function centreOf(el: Element) {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: box.width };
}

/** A pointer event of `type` sent to whatever is under the point, as a real pointer is. */
function pointer(type: string, x: number, y: number, init: PointerEventInit = {}) {
  const target = document.elementFromPoint(x, y) ?? document.body;
  const event = new PointerEvent(type, {
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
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

/** A point inside the pane, away from its edges. */
function inside(pane: HTMLElement, fx = 0.4, fy = 0.5) {
  const p = pane.getBoundingClientRect();
  return { x: p.left + p.width * fx, y: p.top + p.height * fy };
}

describe("switching the laser (decision 149, Switching it on)", () => {
  beforeEach(reduceMotion);

  test("L on the pane switches it on and off, marks the pane and says so politely", async () => {
    const m = await mount();
    m.pane.focus();
    expect(isOn(m.pane)).toBe(false);
    expect((await press("l")).prevented).toBe(true);
    expect(isOn(m.pane)).toBe(true);
    expect(statusOf(m.pane)).toBe("Laser on");
    await press("l");
    expect(isOn(m.pane)).toBe(false);
    expect(statusOf(m.pane)).toBe("Laser off");
    expect(m.asked).toEqual([true, false]);
  });

  test("the cursor goes while the laser is on, over the frames' text and links too", async () => {
    // The dot replaces the cursor, as on the slides (annotate/layer.css).
    const m = await mount();
    const link = frameEl(m.container, "alpha").querySelector("a")!;
    expect(getComputedStyle(m.pane).cursor).not.toBe("none");
    await switchLaser(true);
    expect(getComputedStyle(m.pane).cursor).toBe("none");
    expect(getComputedStyle(link).cursor).toBe("none");
  });

  test("L is a letter in a text field and is left alone with Ctrl, Cmd, Alt or Shift", async () => {
    // Ctrl/Cmd + L is the browser's address bar; Alt + L may type a character;
    // Shift + L is left alone as the slides' L leaves it (useAnnotationShortcuts).
    const m = await mount();
    const field = document.createElement("input");
    frameEl(m.container, "alpha").append(field);
    field.focus();
    await press("l");
    expect(isOn(m.pane)).toBe(false);
    for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey"] as const) {
      const event = new KeyboardEvent("keydown", {
        key: "l",
        [mod]: true,
        bubbles: true,
        cancelable: true,
      });
      m.pane.dispatchEvent(event);
      await frames(1);
      expect(isOn(m.pane), `${mod}`).toBe(false);
      expect(event.defaultPrevented, `${mod}`).toBe(false);
    }
    expect(m.asked).toEqual([]);
  });

  test("Escape switches it off and goes no further; with the laser off the map leaves Escape alone", async () => {
    // App's own Escape (leaving Present) listens on window: an Escape that switched
    // the laser off must not also do that.
    const m = await mount();
    m.pane.focus();
    await press("l");
    const on = await press("{Escape}");
    expect(isOn(m.pane)).toBe(false);
    expect(on.prevented).toBe(true);
    expect(on.reachedWindow).toBe(false);
    expect(statusOf(m.pane)).toBe("Laser off");
    const off = await press("{Escape}");
    expect(off.reachedWindow).toBe(true);
    expect(off.prevented).toBe(false);
  });

  test("switched from outside (the palette), the pane follows and says so", async () => {
    const m = await mount();
    await switchLaser(true);
    expect(isOn(m.pane)).toBe(true);
    expect(statusOf(m.pane)).toBe("Laser on");
    await switchLaser(false);
    expect(isOn(m.pane)).toBe(false);
    expect(statusOf(m.pane)).toBe("Laser off");
  });

  test("off, no overlay exists and a pointer draws nothing", async () => {
    const m = await mount();
    const at = inside(m.pane);
    pointer("pointermove", at.x, at.y);
    await frames(2);
    expect(m.pane.querySelector(".docwalk-map-laser")).toBeNull();
  });
});

describe("pointing with a mouse or pen (decision 149, Pointing)", () => {
  beforeEach(reduceMotion);

  test("the dot follows the pointer in pane pixels and has one size at two zooms", async () => {
    const m = await mount();
    m.pane.focus();
    await press("l");
    const at = inside(m.pane, 0.3, 0.4);
    pointer("pointermove", at.x, at.y);
    await frames(1);
    const first = centreOf(dot()!);
    expect(Math.abs(first.x - at.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(first.y - at.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(first.size - LASER_SIZE)).toBeLessThanOrEqual(0.5);
    // Zoom in twice: the layer scales, the dot does not.
    const before = cameraOf(m.layer);
    await press("++");
    expect(cameraOf(m.layer)).not.toBe(before);
    const next = inside(m.pane, 0.6, 0.3);
    pointer("pointermove", next.x, next.y);
    await frames(1);
    const second = centreOf(dot()!);
    expect(Math.abs(second.x - next.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(second.y - next.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(second.size - first.size)).toBeLessThanOrEqual(0.5);
  });

  test("the overlay is outside the scaled layer and never takes the pointer", async () => {
    const m = await mount();
    await switchLaser(true);
    const overlay = m.pane.querySelector<SVGSVGElement>(".docwalk-map-laser")!;
    expect(m.layer.contains(overlay)).toBe(false);
    expect(overlay.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(overlay).pointerEvents).toBe("none");
  });

  test("a mouse drag from empty map points: the camera and the current frame stay, nothing is selected", async () => {
    // With the laser off this same drag pans (MapView.browser.test.ts).
    const m = await mount();
    m.pane.focus();
    await press("l");
    const alpha = frameEl(m.container, "alpha");
    const camera = cameraOf(m.layer);
    await userEvent.dragAndDrop(alpha, alpha, {
      sourcePosition: { x: 8, y: 8 },
      targetPosition: { x: 208, y: 108 },
    });
    await frames(2);
    expect(cameraOf(m.layer)).toBe(camera);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expect(isOn(m.pane)).toBe(true);
  });

  test("a mouse drag over text selects nothing and moves nothing", async () => {
    const m = await mount();
    m.pane.focus();
    await press("l");
    const text = frameEl(m.container, "alpha").querySelector<HTMLElement>(".docwalk-slide-body p")!;
    const box = text.getBoundingClientRect();
    const camera = cameraOf(m.layer);
    await userEvent.dragAndDrop(text, text, {
      sourcePosition: { x: 2, y: box.height / 2 },
      targetPosition: { x: box.width * 0.6, y: box.height / 2 },
    });
    await frames(2);
    expect(window.getSelection()?.toString() ?? "").toBe("");
    expect(cameraOf(m.layer)).toBe(camera);
  });

  test("a click on a code block opens no focus view, and a click on the whole map chooses no frame", async () => {
    // A narrow pane, so Beta is on screen at the whole map (decision 190).
    const m = await mount(DOC, COLUMN_PANE);
    const pre = frameEl(m.container, "alpha").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.dataset["docwalkFocus"], { timeout: 20_000 }).toBe("code");
    m.pane.focus();
    await press("l");
    await userEvent.click(pre);
    await frames(2);
    expect(document.querySelector(".docwalk-focus")).toBeNull();
    // On the whole map (`0`) a click anywhere in a frame would choose it (decision 145).
    await press("0");
    const camera = cameraOf(m.layer);
    await userEvent.click(frameEl(m.container, "beta").querySelector<HTMLElement>("h2")!);
    await frames(2);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expect(cameraOf(m.layer)).toBe(camera);
  });

  test("a click on a link follows nothing: no heading is focused and the map stays", async () => {
    const m = await mount();
    m.pane.focus();
    await press("l");
    const hash = location.hash;
    const camera = cameraOf(m.layer);
    await userEvent.click(frameEl(m.container, "alpha").querySelector<HTMLElement>("a")!);
    await frames(2);
    const heading = m.container.querySelector("#user-content-gamma");
    expect(document.activeElement).not.toBe(heading);
    expect(location.hash).toBe(hash);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expect(cameraOf(m.layer)).toBe(camera);
  });

  test("a keyboard activation of a link still follows it while the laser is on", async () => {
    // Only the pointer is the laser's; Enter on a focused link is a key (decision 149).
    const m = await mount();
    await switchLaser(true);
    const link = frameEl(m.container, "alpha").querySelector<HTMLElement>("a")!;
    link.focus();
    await press("{Enter}");
    await expect
      .poll(() => document.activeElement)
      .toBe(m.container.querySelector("#user-content-gamma"));
  });

  test("the dot hides when the pointer leaves the pane and on pointercancel", async () => {
    const m = await mount();
    await switchLaser(true);
    const at = inside(m.pane);
    pointer("pointermove", at.x, at.y);
    expect(dot()).not.toBeNull();
    m.pane.dispatchEvent(
      new PointerEvent("pointerleave", { pointerId: 1, pointerType: "mouse", clientX: 0 }),
    );
    expect(dot()).toBeNull();
    pointer("pointermove", at.x, at.y, { pointerType: "pen" });
    expect(dot(), "a pen points too").not.toBeNull();
    pointer("pointercancel", at.x, at.y, { pointerType: "pen" });
    expect(dot()).toBeNull();
  });

  test("the wheel still pans and ArrowRight still walks the route", async () => {
    const m = await mount();
    m.pane.focus();
    await press("l");
    const at = inside(m.pane);
    const camera = cameraOf(m.layer);
    const target = document.elementFromPoint(at.x, at.y)!;
    target.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: at.x,
        clientY: at.y,
        deltaY: 80,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frames(2);
    expect(cameraOf(m.layer)).not.toBe(camera);
    await press("{ArrowRight}");
    expect(currentIds(m.container)).toEqual(["beta"]);
    expect(isOn(m.pane)).toBe(true);
  });

  test("with reduced motion the map's laser draws the dot alone", async () => {
    const m = await mount();
    await switchLaser(true);
    const at = inside(m.pane);
    for (let i = 0; i < 6; i++) {
      pointer("pointermove", at.x + i * 15, at.y);
      await frame();
    }
    expect(dot()).not.toBeNull();
    expect(trail()).toBeNull();
  });
});

describe("the trail on the map (decision 149)", () => {
  test("without reduced motion a moving mouse leaves the slides' trail", async () => {
    const m = await mount();
    await switchLaser(true);
    const at = inside(m.pane);
    for (let i = 0; i < 6; i++) {
      pointer("pointermove", at.x + i * 15, at.y);
      await frame();
    }
    await frame();
    expect(trail()).not.toBeNull();
  });
});

describe("pointing with a finger (decision 149, Pointing)", () => {
  beforeEach(reduceMotion);
  // Synthetic PointerEvents bypass `touch-action`: these tests prove the
  // wiring, not that a browser delivers the moves.

  test("one finger points and does not pan; the dot goes when it lifts", async () => {
    const m = await mount();
    await switchLaser(true);
    const at = inside(m.pane);
    const camera = cameraOf(m.layer);
    touch("pointerdown", 1, at.x, at.y);
    touch("pointermove", 1, at.x + 40, at.y + 30);
    await frames(2);
    expect(cameraOf(m.layer)).toBe(camera);
    const c = centreOf(dot()!);
    expect(Math.abs(c.x - (at.x + 40))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(c.y - (at.y + 30))).toBeLessThanOrEqual(0.5);
    touch("pointerup", 1, at.x + 40, at.y + 30);
    expect(dot()).toBeNull();
    expect(currentIds(m.container)).toEqual(["alpha"]);
  });

  test("two fingers still zoom, and the dot hides while they are down", async () => {
    const m = await mount();
    await switchLaser(true);
    const alpha = frameEl(m.container, "alpha");
    const before = alpha.getBoundingClientRect().width;
    const at = inside(m.pane);
    touch("pointerdown", 1, at.x - 50, at.y);
    touch("pointermove", 1, at.x - 50, at.y);
    expect(dot()).not.toBeNull();
    touch("pointerdown", 2, at.x + 50, at.y);
    expect(dot()).toBeNull();
    // From 100 px apart to 150 px apart.
    touch("pointermove", 2, at.x + 100, at.y);
    expect(dot()).toBeNull();
    touch("pointerup", 2, at.x + 100, at.y);
    await frames(2);
    // The finger left down neither pans nor points until it lifts.
    const zoomed = cameraOf(m.layer);
    touch("pointermove", 1, at.x - 20, at.y + 20);
    expect(dot()).toBeNull();
    touch("pointerup", 1, at.x - 20, at.y + 20);
    await frames(2);
    expect(cameraOf(m.layer)).toBe(zoomed);
    expect(alpha.getBoundingClientRect().width / before).toBeCloseTo(1.5, 3);
  });
});

describe("leaving the map (decision 149)", () => {
  beforeEach(reduceMotion);

  test("unmounting removes the overlay, and a late pointer event draws nothing and throws nothing", async () => {
    const m = await mount();
    await switchLaser(true);
    const at = inside(m.pane);
    pointer("pointermove", at.x, at.y);
    expect(dot()).not.toBeNull();
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener("error", onError);
    try {
      flushSync(() => reactRoot?.unmount());
      reactRoot = null;
      expect(document.querySelector(".docwalk-map-laser")).toBeNull();
      // To the pane, where the laser listens, and on to window: a listener left on either would run.
      for (const type of ["pointermove", "pointerdown", "pointerup", "pointercancel"])
        m.pane.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 1,
            pointerType: "mouse",
            clientX: at.x,
            clientY: at.y,
            bubbles: true,
          }),
        );
      await frames(2);
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(errors).toEqual([]);
    expect(dot()).toBeNull();
  });
});

/** A pointer's click on `el`, as a mouse release sends it (`detail` 1). */
function clickOn(el: Element) {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, button: 0 });
  el.dispatchEvent(event);
  return event;
}

describe("after the review of row 149", () => {
  beforeEach(reduceMotion);

  test("the laser going on mid-drag ends the drag: the camera stays after L", async () => {
    const m = await mount();
    m.pane.focus();
    // On the pane's own edge: empty map, where a mouse drag pans (decision 142).
    const p = m.pane.getBoundingClientRect();
    const from = { x: p.left + 4, y: p.top + 4 };
    pointer("pointerdown", from.x, from.y);
    pointer("pointermove", from.x + 30, from.y + 20);
    await frames(2);
    await press("l");
    expect(isOn(m.pane)).toBe(true);
    const camera = cameraOf(m.layer);
    pointer("pointermove", from.x + 130, from.y + 80);
    pointer("pointermove", from.x + 230, from.y + 140);
    await frames(2);
    expect(cameraOf(m.layer)).toBe(camera);
    pointer("pointerup", from.x + 230, from.y + 140);
  });

  test("a pointing press on a heading chooses no frame when the laser goes off before the release", async () => {
    // A narrow pane, so Beta is on screen at the whole map (decision 190).
    const m = await mount(DOC, COLUMN_PANE);
    m.pane.focus();
    // The whole map: a click on a frame's heading would choose it (decision 145).
    await press("0");
    await press("l");
    const heading = frameEl(m.container, "beta").querySelector<HTMLElement>("h2")!;
    const at = centreOf(heading);
    pointer("pointerdown", at.x, at.y);
    await press("{Escape}");
    expect(isOn(m.pane)).toBe(false);
    pointer("pointerup", at.x, at.y);
    const click = clickOn(heading);
    await frames(2);
    expect(click.defaultPrevented).toBe(true);
    expect(currentIds(m.container)).toEqual(["alpha"]);
  });

  test("a pointing press on a link follows nothing when the laser goes off before the release", async () => {
    const m = await mount();
    m.pane.focus();
    await press("l");
    const link = frameEl(m.container, "alpha").querySelector<HTMLElement>("a")!;
    const hash = location.hash;
    const at = centreOf(link);
    pointer("pointerdown", at.x, at.y);
    await press("{Escape}");
    expect(isOn(m.pane)).toBe(false);
    pointer("pointerup", at.x, at.y);
    clickOn(link);
    await frames(2);
    expect(location.hash).toBe(hash);
    expect(document.activeElement).not.toBe(m.container.querySelector("#user-content-gamma"));
    expect(currentIds(m.container)).toEqual(["alpha"]);
  });

  test("while the laser is on, text cannot be selected and the context menu is held back", async () => {
    const m = await mount();
    const text = frameEl(m.container, "alpha").querySelector<HTMLElement>(".docwalk-slide-body p")!;
    const before = getComputedStyle(text).userSelect;
    expect(before).not.toBe("none");
    const menu = () => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      text.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(menu()).toBe(false);
    await switchLaser(true);
    expect(getComputedStyle(text).userSelect).toBe("none");
    expect(getComputedStyle(m.pane).userSelect).toBe("none");
    expect(menu()).toBe(true);
    await switchLaser(false);
    expect(getComputedStyle(text).userSelect).toBe(before);
    expect(menu()).toBe(false);
  });

  test("a middle click on a link opens nothing while the laser is on", async () => {
    const m = await mount();
    const link = frameEl(m.container, "alpha").querySelector<HTMLElement>("a")!;
    const middle = () => {
      const event = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
      link.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(middle()).toBe(false);
    await switchLaser(true);
    expect(middle()).toBe(true);
    await switchLaser(false);
    expect(middle()).toBe(false);
  });

  test("switched on from outside the pane (the palette), the pane takes focus so Escape reaches it", async () => {
    const outsideButton = document.createElement("button");
    outsideButton.textContent = "Palette trigger";
    document.body.append(outsideButton);
    outsideButton.focus();
    const m = await mount();
    // The first mount, laser off, leaves focus where it was.
    expect(document.activeElement).toBe(outsideButton);
    await switchLaser(true);
    expect(document.activeElement).toBe(m.pane);
    await press("{Escape}");
    expect(isOn(m.pane)).toBe(false);
  });

  test("while a finger points, a mouse or pen moving elsewhere does not move the dot", async () => {
    const m = await mount();
    await switchLaser(true);
    const at = inside(m.pane);
    touch("pointerdown", 1, at.x, at.y);
    const held = centreOf(dot()!);
    pointer("pointermove", at.x + 150, at.y + 60, { pointerType: "pen", pointerId: 2 });
    pointer("pointermove", at.x - 150, at.y - 60, { pointerType: "mouse", pointerId: 3 });
    const now = centreOf(dot()!);
    expect(Math.abs(now.x - held.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(now.y - held.y)).toBeLessThanOrEqual(0.5);
    touch("pointerup", 1, at.x, at.y);
  });
});

/**
 * Decision 256: the phone remote's pad is the whole visible pane. The deck's
 * stage, where its laser showed, is hidden while the map shows, so a presenter
 * pointing from across the room saw nothing.
 */
describe("the phone remote's laser on the map (decision 256)", () => {
  /** A point of the pad as the app hands it on, or null when the laser goes off. */
  const phone = async (point: { x: number; y: number } | null) => {
    flushSync(() => outside.handle!.phoneLaser(point));
    await frames(1);
  };
  const dots = (root: ParentNode) => [...root.querySelectorAll(".docwalk-map-laser circle")];
  /** The pad's point in the page: its share of the pane's width and height. */
  const onPane = (pane: HTMLElement, x: number, y: number) => {
    const box = pane.getBoundingClientRect();
    return {
      x: box.left + pane.clientLeft + x * pane.clientWidth,
      y: box.top + pane.clientTop + y * pane.clientHeight,
    };
  };

  test("a point shows the map's dot and trail there, with the map's own laser off", async () => {
    const m = await mount();
    await phone({ x: 0.25, y: 0.75 });
    const centre = centreOf(dot(m.pane)!);
    const at = onPane(m.pane, 0.25, 0.75);
    expect(Math.abs(centre.x - at.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(centre.y - at.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(centre.size - LASER_SIZE)).toBeLessThanOrEqual(0.5);
    // The phone's pointing takes neither the presenter's mouse nor the switch.
    expect(isOn(m.pane)).toBe(false);
    expect(getComputedStyle(m.pane).cursor).not.toBe("none");
    expect(m.asked).toEqual([]);

    await phone({ x: 0.5, y: 0.5 });
    await expect.poll(() => trail(m.pane)?.getAttribute("d") ?? "").not.toBe("");
    await phone(null);
    expect(dot(m.pane)).toBeNull();
    await expect.poll(() => trail(m.pane)).toBeNull();
  });

  test("the phone's dot and the map's own come and go apart", async () => {
    const m = await mount();
    await switchLaser(true);
    const own = inside(m.pane, 0.6, 0.3);
    pointer("pointermove", own.x, own.y);
    await phone({ x: 0.2, y: 0.2 });
    expect(dots(m.pane)).toHaveLength(2);
    await phone(null);
    expect(dots(m.pane)).toHaveLength(1);
    expect(Math.abs(centreOf(dots(m.pane)[0] as SVGCircleElement).x - own.x)).toBeLessThanOrEqual(
      0.5,
    );
    await phone({ x: 0.2, y: 0.2 });
    await switchLaser(false);
    expect(dots(m.pane)).toHaveLength(1);
    expect(
      Math.abs(centreOf(dots(m.pane)[0] as SVGCircleElement).x - onPane(m.pane, 0.2, 0.2).x),
    ).toBeLessThanOrEqual(0.5);
  });
});
