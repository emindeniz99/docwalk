import { act, createElement as h, useEffect, useState } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
// Same fonts as the app, so heights match what readers see.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { parseMarkdown } from "../sectioning/sectionize";
import { MOVE_MS } from "./route";
import MapView, { type MapHandle } from "./MapView";
import {
  cameraOf,
  currentIds,
  fittedTo,
  frames,
  mapContainer,
  para,
  placedMap,
  same,
} from "./testMap";

/**
 * Decision 154, the map's own "Present the map" control. MapView draws the
 * button in a bar above the pane (decision 178), outside the map, when the app
 * gives it `presenting`; a follow screen's map is given none. While the app says the
 * map is presented, the pane has a new size (the header and the outline are
 * gone), and the map fits its current frame to it, as it does at opening: a
 * map that only clamped its camera would keep the old scale in a pane twice
 * as large, and the presenter would read a small map in a big room.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const outside: {
  setOn: ((on: boolean) => void) | null;
  setLaser: ((on: boolean) => void) | null;
  handle: MapHandle | null;
} = { setOn: null, setLaser: null, handle: null };
let reactRoot: ReactRoot | null = null;

afterEach(() => {
  act(() => reactRoot?.unmount());
  reactRoot = null;
  outside.setOn = null;
  outside.setLaser = null;
  outside.handle = null;
  document.body.replaceChildren();
});

const DOC = ["## Alpha", "", para("Alpha", 2), "", "## Beta", "", para("Beta", 2), ""].join("\n");

const SMALL = { width: 800, height: 500 };
const LARGE = { width: 1500, height: 900 };

interface Mounted {
  container: HTMLElement;
  pane: HTMLElement;
  layer: HTMLElement;
  /** What the button asked for, in order. */
  asked: string[];
  /** The laser states the map asked the app for, in order. */
  laserAsked: boolean[];
  handle: () => MapHandle | null;
  resize: (size: { width: number; height: number }) => Promise<void>;
  /** The app switching the map's laser. */
  laser: (on: boolean) => Promise<void>;
  /** The app saying the map is (not) presented. */
  present: (on: boolean) => Promise<void>;
}

/** MapView as App mounts it, with or without the presenting control, in a box of `size`. */
async function mount({
  presenting = true,
  size = SMALL,
}: { presenting?: boolean; size?: { width: number; height: number } } = {}): Promise<Mounted> {
  const container = await mapContainer(size, LARGE);
  const asked: string[] = [];
  const laserAsked: boolean[] = [];
  const mapRoot = parseMarkdown(DOC);
  function Harness() {
    const [on, setOn] = useState(false);
    const [laser, setLaser] = useState(false);
    const [handle, setHandle] = useState<MapHandle | null>(null);
    useEffect(() => {
      outside.setOn = setOn;
      outside.setLaser = setLaser;
    }, []);
    useEffect(() => {
      outside.handle = handle;
    }, [handle]);
    return h(MapView, {
      ref: setHandle,
      root: mapRoot,
      laser,
      onLaserChange: (next: boolean) => laserAsked.push(next),
      ...(presenting
        ? {
            presenting: {
              on,
              start: () => asked.push("start"),
              stop: () => asked.push("stop"),
            },
          }
        : {}),
    });
  }
  const react = createRoot(container);
  reactRoot = react;
  act(() => react.render(h(Harness)));
  const { pane, layer } = await placedMap(container);
  return {
    container,
    pane,
    layer,
    asked,
    laserAsked,
    handle: () => outside.handle,
    resize: async (size) => {
      container.style.width = `${size.width}px`;
      container.style.height = `${size.height}px`;
      await frames(3);
    },
    laser: async (on) => {
      act(() => outside.setLaser?.(on));
      await frames(3);
    },
    present: async (on) => {
      act(() => outside.setOn?.(on));
      await frames(3);
    },
  };
}

const presentButton = (m: Mounted) =>
  [...m.container.querySelectorAll<HTMLElement>("button")].find((b) =>
    /Present the map|Exit/.test(b.textContent ?? ""),
  );

/** What opening the map on the current frame gives in the pane's present size. */
const fittedCurrent = (m: Mounted) => fittedTo(m, currentIds(m.container)[0]!);

/**
 * The pointer moves onto the button from elsewhere in the pane, so it really moves: a pointer
 * left resting there by an earlier test would open no tooltip (QuietTooltipTrigger).
 */
async function hoverButton(m: Mounted) {
  await userEvent.hover(m.pane);
  await userEvent.hover(presentButton(m)!);
}

describe("the Present the map button (decision 154)", () => {
  test("a map given no presenting control, as a follow screen's is, draws no button", async () => {
    const m = await mount({ presenting: false });
    expect(presentButton(m)).toBeUndefined();
  });

  for (const size of [SMALL, { width: 390, height: 700 }]) {
    test(`at ${size.width} px it is a 44 px target in a bar above the pane, so it covers no frame (decision 178)`, async () => {
      // Over a corner of the pane it hid the top right of the fitted frame, and on a phone
      // the frame's title row. Outside the pane's box nothing of the map can be under it,
      // fitted, zoomed or scrolled.
      const m = await mount({ size });
      const el = presentButton(m)!;
      expect(el, "a button beside the map").toBeDefined();
      expect(el.textContent).toBe("Present the map");
      expect(m.pane.contains(el), "outside the pane").toBe(false);
      const box = el.getBoundingClientRect();
      const pane = m.pane.getBoundingClientRect();
      const all = m.container.getBoundingClientRect();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.bottom, "above the pane's box").toBeLessThanOrEqual(pane.top);
      expect(box.left).toBeGreaterThanOrEqual(all.left);
      expect(box.right).toBeLessThanOrEqual(all.right);
      expect(box.top).toBeGreaterThanOrEqual(all.top);
      // The bar is slim: the map keeps the rest, and the frame is fitted to that.
      expect(pane.top - all.top, "the bar's height").toBeLessThanOrEqual(64);
      expect(Math.abs(pane.bottom - all.bottom)).toBeLessThan(1);
      expect(same(cameraOf(m.layer), fittedCurrent(m))).toBe(true);
      // Presented, Exit takes the same place.
      await m.present(true);
      const exit = presentButton(m)!.getBoundingClientRect();
      expect(exit.height).toBeGreaterThanOrEqual(44);
      expect(exit.bottom).toBeLessThanOrEqual(m.pane.getBoundingClientRect().top);
    });
  }

  test("pressing it asks the app to present, and once presented it is Exit, which asks to stop", async () => {
    const m = await mount();
    await userEvent.click(presentButton(m)!);
    expect(m.asked).toEqual(["start"]);
    await m.present(true);
    const exit = presentButton(m)!;
    expect(exit.textContent).toBe("Exit");
    expect(exit.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.click(exit);
    expect(m.asked).toEqual(["start", "stop"]);
  });

  test("with the laser on a press on the button is still a press: the laser points at nothing there", async () => {
    // The laser swallows a pointer's click on the map (decision 149); Exit must work while the
    // presenter points, or the only way out would be a key.
    const m = await mount();
    await m.present(true);
    await m.laser(true);
    await userEvent.click(presentButton(m)!);
    expect(m.asked).toEqual(["stop"]);
  });

  test("Exit names its key in its tooltip, as Exit does on the slides (decision 133)", async () => {
    // A tablet with no keyboard has the button; a keyboard has the tooltip.
    const m = await mount();
    await m.present(true);
    await hoverButton(m);
    await expect
      .poll(() => document.querySelector('[role="tooltip"]')?.textContent, { timeout: 5_000 })
      .toBe("Exit Esc");
  });

  test("Escape while Exit's tooltip is open still leaves, as on the slides", async () => {
    // React Aria closes an open tooltip on Escape and stops the key at the document, so the
    // app's own Escape never hears it: the button leaves for it (decision 133).
    const m = await mount();
    await m.present(true);
    await hoverButton(m);
    await expect.poll(() => document.querySelector('[role="tooltip"]')).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(m.asked).toEqual(["stop"]);
  });

  test("with the laser on, the Escape Exit's tooltip took goes to the laser, not to Exit", async () => {
    // Presented in the window (full screen refused, or after an earlier Escape) with the laser
    // on: that Escape is the laser's (decisions 149 and 154), and ending the presenting with
    // the laser still on would be the wrong answer to it. The tooltip stops the key before the
    // pane hears it, so the button hands it to the laser.
    const m = await mount();
    await m.present(true);
    await m.laser(true);
    await hoverButton(m);
    await expect.poll(() => document.querySelector('[role="tooltip"]')).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(m.asked, "still presented").toEqual([]);
    expect(m.laserAsked, "the laser asked to go off").toEqual([false]);

    // The laser is off now (the app says so); the next Escape leaves.
    await m.laser(false);
    await hoverButton(m);
    await expect.poll(() => document.querySelector('[role="tooltip"]')).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(m.asked).toEqual(["stop"]);
  });

  test("with the laser on, an Escape pressed on Exit itself is the laser's too", async () => {
    // Exit sits outside the pane (decision 178), so the pane's own Escape for the laser never
    // hears a key pressed on the button: without this the first Escape would end the
    // presenting and leave the laser on.
    const m = await mount();
    await m.present(true);
    await m.laser(true);
    act(() => presentButton(m)!.focus());
    await userEvent.keyboard("{Escape}");
    expect(m.asked, "still presented").toEqual([]);
    expect(m.laserAsked).toEqual([false]);
  });

  test("the pane takes keyboard focus when the app asks for it", async () => {
    const m = await mount();
    act(() => presentButton(m)!.focus());
    act(() => m.handle()?.focus());
    expect(document.activeElement).toBe(m.pane);
  });
});

describe("fitting the current frame to the pane's new size (decision 154)", () => {
  test("presenting refits the current frame to a pane that has grown", async () => {
    const m = await mount();
    const before = cameraOf(m.layer);
    expect(same(before, fittedCurrent(m)), "fitted at opening").toBe(true);

    await m.resize(LARGE);
    await m.present(true);
    const presented = cameraOf(m.layer);
    expect(presented.scale, "a larger pane shows the frame larger").toBeGreaterThan(before.scale);
    expect(same(presented, fittedCurrent(m))).toBe(true);
  });

  test("leaving refits it again, once the pane has its windowed size back", async () => {
    // In the app the order is this one: the app says the map is no longer presented, and the pane
    // shrinks after it (the header comes back, the window leaves full screen). A map that refitted
    // only when told would fit the old, large pane and keep that scale in the small one.
    const m = await mount();
    await m.resize(LARGE);
    await m.present(true);
    expect(cameraOf(m.layer).scale).toBeGreaterThan(0.9);

    await m.present(false);
    await m.resize(SMALL);
    expect(same(cameraOf(m.layer), fittedCurrent(m))).toBe(true);
    expect(cameraOf(m.layer).scale).toBeLessThan(0.7);
  });

  test("a resize with nothing presented only clamps, as before (the control for the test above)", async () => {
    const m = await mount();
    const before = cameraOf(m.layer);
    await m.resize(LARGE);
    expect(cameraOf(m.layer).scale).toBeCloseTo(before.scale, 6);
  });

  test("a resize while presented keeps the frame fitted", async () => {
    // Full screen settles in steps (the header goes, then the window changes size).
    const m = await mount();
    await m.present(true);
    await m.resize(LARGE);
    expect(same(cameraOf(m.layer), fittedCurrent(m))).toBe(true);
    await m.resize({ width: 1100, height: 700 });
    expect(same(cameraOf(m.layer), fittedCurrent(m))).toBe(true);
  });

  test("a zoom by hand survives a later resize while presented: it is only clamped", async () => {
    // A notice closing or opening above the map resizes the pane in mid-talk (the banner row
    // stays); the presenter's own zoom must not be thrown away by it.
    const m = await mount();
    await m.present(true);
    await m.resize(LARGE);
    const fitted = cameraOf(m.layer);
    act(() => m.pane.focus());
    await userEvent.keyboard("+");
    await frames(3);
    const zoomed = cameraOf(m.layer);
    expect(zoomed.scale, "zoomed in").toBeGreaterThan(fitted.scale);

    await m.resize({ width: 1400, height: 800 });
    expect(cameraOf(m.layer).scale).toBeCloseTo(zoomed.scale, 6);
    await m.resize(LARGE);
    expect(cameraOf(m.layer).scale).toBeCloseTo(zoomed.scale, 6);
  });

  test("a move along the route fits as before, and a later resize keeps that frame fitted", async () => {
    const m = await mount();
    await m.present(true);
    await m.resize(LARGE);
    act(() => m.pane.focus());
    await userEvent.keyboard("+");
    await frames(3);
    await userEvent.keyboard("{ArrowRight}");
    await new Promise((resolve) => setTimeout(resolve, MOVE_MS + 300));
    await frames(2);
    expect(same(cameraOf(m.layer), fittedCurrent(m))).toBe(true);

    await m.resize({ width: 1100, height: 700 });
    expect(same(cameraOf(m.layer), fittedCurrent(m))).toBe(true);
  });
});
