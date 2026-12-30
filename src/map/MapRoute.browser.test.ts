import { createElement as h, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
// Same fonts as the app, so heights match what readers see.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { type Camera, fitFrame } from "./camera";
import { FRAME_WIDTH } from "./layout";
import MapView, { type MapHandle } from "./MapView";
import { roomFrame } from "../remote/types";
import { ZOOM_STEP } from "./route";
import {
  boundsOf,
  cameraOf,
  COLUMN_PANE,
  currentIds,
  expectAt,
  fittedTo,
  frame,
  frameEl,
  frames,
  mapContainer,
  para,
  PANE,
  paneSize,
  drawnAt,
  layoutKey,
  placedMap,
  press,
  reduceMotion,
  same,
  statusOf,
  storeLayout,
} from "./testMap";

// The frames each `drawDiagrams` call names: what the view asks Mermaid to draw, counted where
// it asks, since drawing itself is queued and slow. Every call still reaches the real one.
const asked = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock("./frames", async (importOriginal) => {
  const real = await importOriginal<typeof import("./frames")>();
  return {
    ...real,
    renderFrames: (...args: Parameters<typeof real.renderFrames>) => {
      const handle = real.renderFrames(...args);
      return {
        ...handle,
        drawDiagrams: (ids: Iterable<string>) => {
          const named = [...ids];
          asked.calls.push(named);
          return handle.drawDiagrams(named);
        },
      };
    },
  };
});

/**
 * Decision 145, the route on the map: one current frame, marked for the eye
 * and for assistive technology and announced when it changes; keys and
 * clicks that change it; a camera move to it; and the deck section it maps
 * to, reported to the app and taken from it. Where the camera ends is
 * compared with camera.ts's own fit of the frame's placed rectangle, read
 * back from the layer, never with fixed pixel positions.
 */

const outside: {
  setCurrent: ((id: string | null) => void) | null;
  setRequest: ((request: { sectionId: string; seq: number }) => void) | null;
  handle: MapHandle | null;
  setMarkdown: ((markdown: string) => void) | null;
} = { setCurrent: null, setRequest: null, handle: null, setMarkdown: null };
let requests = 0;

let reactRoot: ReactRoot | null = null;
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
  asked.calls.length = 0;
  reactRoot?.unmount();
  reactRoot = null;
  outside.setCurrent = null;
  outside.setRequest = null;
  outside.handle = null;
  outside.setMarkdown = null;
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

/**
 * Three columns; the first and the last have `###` frames under the `##`
 * one, which the deck at `auto` shows inside the column's slide.
 */
const ROUTE = [
  "## Alpha",
  "",
  para("Alpha", 2),
  "",
  "See [the gamma detail](#gamma-detail).",
  "",
  "### Alpha one",
  "",
  para("Alpha one", 2),
  "",
  "### Alpha two",
  "",
  para("Alpha two", 2),
  "",
  "## Beta",
  "",
  para("Beta", 2),
  "",
  "## Gamma",
  "",
  para("Gamma", 2),
  "",
  "### Gamma detail",
  "",
  para("Gamma detail", 2),
  "",
].join("\n");

const ROUTE_IDS = ["alpha", "alpha-one", "alpha-two", "beta", "gamma", "gamma-detail"];

/** Room for two frames of a column, so a click can reach the second at reading zoom. */
const TALL_PANE = { width: 1200, height: 1500 };

interface Mounted {
  container: HTMLElement;
  pane: HTMLElement;
  layer: HTMLElement;
  /** Every `onCurrent` call, in order. */
  calls: string[];
  /** Every `onFrame` report, in order (decision 153). */
  reports: { frame: string; head: boolean }[];
  /** The title each of those reports carried, for the phone remote (decision 179). */
  titles: string[];
  /** Both callbacks in the order they came: `frame:<id>` and `section:<id>`. */
  log: string[];
  /** The app's current deck section changing from outside (a rebuilt deck, a hash change). */
  setCurrent: (id: string | null) => Promise<void>;
  /**
   * The reader choosing a section in the shell (an outline entry, a palette
   * result), as App's goTo does it: the deck goes there and the map gets a
   * request of its own (decision 148).
   */
  choose: (id: string) => Promise<void>;
  /** The phone remote's Next (1) or Previous (-1) as the presenter hands it to the map (decision 152). */
  step: (direction: 1 | -1) => Promise<boolean>;
  /** The document edited: the map's plan and the deck's sections are made again. */
  edit: (markdown: string) => Promise<void>;
}

interface Options {
  current?: string | null;
  size?: { width: number; height: number };
  /**
   * As App does: `onCurrent` moves the deck, whose new current section comes
   * back as `current` once React has rendered.
   */
  feedback?: boolean;
  /** The deck's level; the map sections the document itself. */
  level?: Parameters<typeof sectionize>[1];
  /** The map's laser, as App holds it (decision 149). */
  laser?: boolean;
  /** The frame a link opened the page on (`?frame=`), which App hands the map (decision 153). */
  openFrame?: string | null;
  /** The document key the map reads its stored layout under (decision 158). */
  layoutKey?: string | null;
}

/** MapView with the deck's sections at `auto`, once its first placement is shown. */
async function mountRoute(
  markdown: string,
  {
    current = null,
    size = PANE,
    feedback = false,
    level = "auto",
    laser = false,
    openFrame = null,
    layoutKey: key = null,
  }: Options = {},
): Promise<Mounted> {
  const container = await mapContainer(size);
  const calls: string[] = [];
  const reports: { frame: string; head: boolean }[] = [];
  const titles: string[] = [];
  const log: string[] = [];
  function Harness() {
    const [text, setText] = useState(markdown);
    const root = useMemo(() => parseMarkdown(text), [text]);
    const deckPlan = useMemo(() => sectionize(root, level), [root]);
    const deckSections = deckPlan.sections;
    const [handle, setHandle] = useState<MapHandle | null>(null);
    useEffect(() => {
      outside.handle = handle;
    }, [handle]);
    const [now, setNow] = useState<string | null>(current);
    const [request, setRequest] = useState<{ sectionId: string; seq: number } | null>(null);
    useEffect(() => {
      outside.setCurrent = setNow;
      outside.setRequest = setRequest;
      outside.setMarkdown = setText;
    }, []);
    return h(MapView, {
      ref: setHandle,
      root,
      current: now,
      deckSections,
      deckLevels: deckPlan.levels,
      request,
      laser,
      openFrame,
      layoutKey: key,
      onFrame: (report: { frame: string; head: boolean; title: string }) => {
        reports.push({ frame: report.frame, head: report.head });
        titles.push(report.title);
        log.push(`frame:${report.frame}`);
      },
      onCurrent: (id: string) => {
        calls.push(id);
        log.push(`section:${id}`);
        if (feedback) setNow(id);
      },
    });
  }
  const react = createRoot(container);
  reactRoot = react;
  flushSync(() => react.render(h(Harness)));
  const { pane, layer } = await placedMap(container);
  return {
    container,
    pane,
    layer,
    calls,
    reports,
    titles,
    log,
    setCurrent: async (id) => {
      flushSync(() => outside.setCurrent?.(id));
      await frames(2);
    },
    choose: async (id) => {
      requests += 1;
      const seq = requests;
      flushSync(() => {
        outside.setCurrent?.(id);
        outside.setRequest?.({ sectionId: id, seq });
      });
      await frames(2);
    },
    step: async (direction) => {
      const took = outside.handle!.step(direction);
      await frames(2);
      return took;
    },
    edit: async (text) => {
      flushSync(() => outside.setMarkdown?.(text));
      await frames(4);
    },
  };
}

/** The column at the pane's width from its top, as `0` shows it (decision 190). */
const wholeMap = (m: Mounted) =>
  fitFrame({ x: 0, y: 0, width: FRAME_WIDTH }, boundsOf(m.layer), paneSize(m.pane));

/**
 * The map zoomed out as far as it goes, by hand: forty Ctrl + wheel steps at
 * the pane's centre in one task, so the layer is written once, at the end.
 */
async function zoomOutFully(m: Mounted) {
  const p = m.pane.getBoundingClientRect();
  for (let i = 0; i < 40; i++) {
    m.pane.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 100,
        ctrlKey: true,
        clientX: p.left + p.width / 2,
        clientY: p.top + p.height / 2,
        bubbles: true,
        cancelable: true,
      }),
    );
  }
  await frames(2);
}

describe("the opening frame (decision 145, Address)", () => {
  beforeEach(reduceMotion);

  test("the map opens on the frame of the deck's current section, fitted as the opening view fits a frame", async () => {
    const m = await mountRoute(ROUTE, { current: "gamma" });
    expect(currentIds(m.container)).toEqual(["gamma"]);
    expectAt(m, fittedTo(m, "gamma"));
  });

  test("with no current section the map opens on the first frame", async () => {
    const m = await mountRoute(ROUTE);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expectAt(m, fittedTo(m, "alpha"));
  });

  test("a map that opened before the deck had a slide goes to the first section that arrives at once, and later ones with the move", async () => {
    // The map's chunk can load before the deck is built: `current` is null at
    // opening. The deck's first slide is still the opening view; an outline
    // entry after it is the reader's choice and is said.
    const m = await mountRoute(ROUTE);
    await m.setCurrent("alpha");
    expect(currentIds(m.container)).toEqual(["alpha"]);
    await m.setCurrent("beta");
    expect(currentIds(m.container)).toEqual(["beta"]);
    expectAt(m, fittedTo(m, "beta"));
    expect(statusOf(m.pane)).toBe("Beta, 4 of 6");
  });

  test("opening says nothing: the status is empty until the frame changes", async () => {
    // A polite status that spoke on open would talk over the view's own name.
    const m = await mountRoute(ROUTE, { current: "beta" });
    expect(statusOf(m.pane)).toBe("");
  });
});

describe("a map that opened before the deck had a slide (decisions 145 and 148)", () => {
  // Motion is not reduced here, so a move would show as in-between cameras.
  test("the first section to arrive places the map at once and says nothing; the next one moves it and is said", async () => {
    const m = await mountRoute(ROUTE);
    const start = cameraOf(m.layer);
    flushSync(() => outside.setCurrent?.("beta"));
    const beta = fittedTo(m, "beta");
    const first = await recordUntil(m.layer, () => same(cameraOf(m.layer), beta), 3);
    expect(currentIds(m.container)).toEqual(["beta"]);
    expect(same(first.at(-1)!, beta)).toBe(true);
    expect(first.filter((c) => !same(c, start) && !same(c, beta))).toEqual([]);
    expect(statusOf(m.pane)).toBe("");
    flushSync(() => outside.setCurrent?.("gamma"));
    const gamma = fittedTo(m, "gamma");
    const second = await recordUntil(m.layer, () => same(cameraOf(m.layer), gamma));
    expect(same(second.at(-1)!, gamma)).toBe(true);
    expect(second.filter((c) => !same(c, beta) && !same(c, gamma)).length).toBeGreaterThan(0);
    expect(statusOf(m.pane)).toBe("Gamma, 5 of 6");
  });
});

describe("the keys from a frame (decision 145, Keys)", () => {
  beforeEach(reduceMotion);

  /** Key, the deck section the map opens on (or End first for the last frame), the frame reached. */
  const STEPS: [string, string, string][] = [
    ["{ArrowRight}", "alpha", "alpha-one"],
    ["{ArrowDown}", "alpha", "alpha-one"],
    ["{PageDown}", "alpha", "alpha-one"],
    [" ", "alpha", "alpha-one"],
    ["{ArrowLeft}", "beta", "alpha-two"],
    ["{ArrowUp}", "beta", "alpha-two"],
    ["{PageUp}", "beta", "alpha-two"],
    // As on the slides: reveal.js reads Shift + Space as the previous slide.
    ["{Shift>} {/Shift}", "beta", "alpha-two"],
    ["{Home}", "gamma", "alpha"],
    ["{End}", "alpha", "gamma-detail"],
    // No wrap: the ends stay.
    ["{ArrowRight}", "end", "gamma-detail"],
    ["{ArrowLeft}", "alpha", "alpha"],
  ];
  for (const [key, from, to] of STEPS) {
    test(`${key} from ${from} goes to ${to}, fitted, and the key is taken`, async () => {
      // The last frame is a ### frame, no deck section: reached with End.
      const m = await mountRoute(ROUTE, { current: from === "end" ? null : from });
      m.pane.focus();
      if (from === "end") await press("{End}");
      expect(await press(key), "the map handles the key").toBe(true);
      expect(currentIds(m.container)).toEqual([to]);
      expectAt(m, fittedTo(m, to));
    });
  }

  test("every frame is reached once, in document order, by Right alone", async () => {
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    const seen = [currentIds(m.container)[0]];
    for (let i = 1; i < ROUTE_IDS.length; i++) {
      await press("{ArrowRight}");
      seen.push(currentIds(m.container)[0]);
    }
    expect(seen).toEqual(ROUTE_IDS);
  });

  test("Plus, = and minus zoom by the focus views' step around the pane's centre, at once", async () => {
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    const start = cameraOf(m.layer);
    const size = paneSize(m.pane);
    const centre = (c: Camera) => ({
      x: (size.width / 2 - c.x) / c.scale,
      y: (size.height / 2 - c.y) / c.scale,
    });
    expect(await press("+")).toBe(true);
    const zoomed = cameraOf(m.layer);
    expect(zoomed.scale / start.scale).toBeCloseTo(ZOOM_STEP, 4);
    expect(centre(zoomed).x).toBeCloseTo(centre(start).x, 1);
    expect(centre(zoomed).y).toBeCloseTo(centre(start).y, 1);
    await press("-");
    expect(cameraOf(m.layer).scale).toBeCloseTo(start.scale, 4);
    await press("=");
    expect(cameraOf(m.layer).scale / start.scale).toBeCloseTo(ZOOM_STEP, 4);
    // A zoom is no frame change.
    expect(currentIds(m.container)).toEqual(["alpha"]);
  });

  test("with Ctrl, Cmd or Alt the keys are left to the browser and the app", async () => {
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    const before = m.layer.style.transform;
    for (const key of [
      "{Control>}{ArrowRight}{/Control}",
      "{Meta>}{ArrowRight}{/Meta}",
      "{Alt>}{ArrowRight}{/Alt}",
      "{Control>}0{/Control}",
    ]) {
      expect(await press(key), `${key}`).toBe(false);
      expect(currentIds(m.container), `${key}`).toEqual(["alpha"]);
      expect(m.layer.style.transform, `${key}`).toBe(before);
    }
  });

  test("a key typed in a text field moves nothing, in the page or inside a frame", async () => {
    const m = await mountRoute(ROUTE);
    const before = m.layer.style.transform;
    const inPage = document.createElement("input");
    document.body.append(inPage);
    const inFrame = document.createElement("input");
    frameEl(m.container, "alpha").querySelector(".docwalk-slide-body")!.append(inFrame);
    for (const input of [inPage, inFrame]) {
      input.focus();
      expect(await press("{ArrowRight}")).toBe(false);
      await press("0");
      expect(currentIds(m.container)).toEqual(["alpha"]);
      expect(m.layer.style.transform).toBe(before);
    }
  });

  // The pane's check is the annotation keys' own `isTextEntry`: a custom text widget answers
  // to its role, and an input that takes no typed text answers to no key of its own.
  test("a role=textbox widget in a frame keeps its keys, as a text field does", async () => {
    const m = await mountRoute(ROUTE);
    const before = m.layer.style.transform;
    const widget = document.createElement("div");
    widget.setAttribute("role", "textbox");
    widget.tabIndex = 0;
    frameEl(m.container, "alpha").querySelector(".docwalk-slide-body")!.append(widget);
    widget.focus();
    expect(await press("{ArrowRight}")).toBe(false);
    await press("0");
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expect(m.layer.style.transform).toBe(before);
  });

  test("a checkbox in a frame takes no key of its own, so the route's keys work from it", async () => {
    const m = await mountRoute(ROUTE);
    const box = document.createElement("input");
    box.type = "checkbox";
    frameEl(m.container, "alpha").querySelector(".docwalk-slide-body")!.append(box);
    box.focus();
    expect(document.activeElement).toBe(box);
    expect(await press("{ArrowRight}")).toBe(true);
    expect(currentIds(m.container)).toEqual(["alpha-one"]);
  });
});

describe("the whole map (decision 145, Keys)", () => {
  beforeEach(reduceMotion);

  test("0 shows the column at the pane's width from its first frame; 0 again returns to the current frame", async () => {
    // Decision 190: fitted to the pane's height, the column of a long document was a strip
    // too thin to read. At the pane's width the reader scrolls down through the document.
    const m = await mountRoute(ROUTE, { current: "beta" });
    m.pane.focus();
    expect(await press("0")).toBe(true);
    expectAt(m, wholeMap(m));
    // The scale a frame is read at, so the text is as readable as on the current frame.
    expect(cameraOf(m.layer).scale).toBeCloseTo(fittedTo(m, "beta").scale, 5);
    const p = m.pane.getBoundingClientRect();
    const first = frameEl(m.container, "alpha").getBoundingClientRect();
    expect(first.left).toBeGreaterThanOrEqual(p.left);
    expect(first.right).toBeLessThanOrEqual(p.right);
    expect(Math.abs(first.width - (p.width - 2 * 24))).toBeLessThan(1);
    expect(Math.abs(first.top - (p.top + 24))).toBeLessThan(1);
    // The rest lies below, reached by scrolling down.
    expect(frameEl(m.container, "beta").getBoundingClientRect().top).toBeGreaterThan(p.bottom);
    // The current frame stays current, and marked, while the map is whole.
    expect(currentIds(m.container)).toEqual(["beta"]);
    expect(await press("0")).toBe(true);
    expectAt(m, fittedTo(m, "beta"));
  });

  test("0 then Enter returns to the current frame", async () => {
    const m = await mountRoute(ROUTE, { current: "beta" });
    m.pane.focus();
    await press("0");
    expect(await press("{Enter}")).toBe(true);
    expect(currentIds(m.container)).toEqual(["beta"]);
    expectAt(m, fittedTo(m, "beta"));
  });

  for (const [key, to] of [
    ["{ArrowRight}", "gamma"],
    ["{ArrowLeft}", "alpha-two"],
    ["{Home}", "alpha"],
    ["{End}", "gamma-detail"],
  ] as const) {
    test(`0 then ${key} goes to ${to} from the current frame`, async () => {
      const m = await mountRoute(ROUTE, { current: "beta" });
      m.pane.focus();
      await press("0");
      expect(await press(key)).toBe(true);
      expect(currentIds(m.container)).toEqual([to]);
      expectAt(m, fittedTo(m, to));
    });
  }

  test("a zoom ends the whole map: Enter after it is no longer taken", async () => {
    // The chosen rule: the whole map ends with any zoom or pan by the reader
    // or a move to a frame; Enter and 0 again return only from the whole map.
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    await press("0");
    await press("+");
    const zoomed = m.layer.style.transform;
    expect(await press("{Enter}")).toBe(false);
    expect(m.layer.style.transform).toBe(zoomed);
  });

  // Zoomed all the way out, every frame of a long document is a few dozen pixels wide, so a
  // diagram there is a smudge; asking Mermaid for all of them at once is the cost of that smudge.
  test(
    "a diagram too small on screen to read is not asked for zoomed far out, and is when zoomed in on",
    { timeout: 90_000 },
    async () => {
      const count = 24;
      const doc = Array.from({ length: count }, (_, i) => [
        `## Section ${i + 1}`,
        "",
        ...diagram("LR"),
        "",
      ])
        .flat()
        .join("\n");
      const m = await mountRoute(doc);
      const first = frameEl(m.container, "section-1");
      await expect
        .poll(() => first.querySelector(".docwalk-diagram svg"), { timeout: 20_000 })
        .not.toBeNull();
      // The opening view's own diagrams are drawn and the layout has settled before the key.
      const drawn = () =>
        [...new Set(asked.calls.flat())].every(
          (id) => frameEl(m.container, id).querySelector(".docwalk-diagram svg") !== null,
        );
      await expect.poll(drawn, { timeout: 20_000 }).toBe(true);
      await frames(10);
      m.pane.focus();
      asked.calls.length = 0;
      await zoomOutFully(m);
      await frames(10);
      const small = frameEl(m.container, "section-1").getBoundingClientRect().width;
      expect(small, "a frame zoomed far out is too small to read").toBeLessThan(100);
      expect([...new Set(asked.calls.flat())], "frames asked for zoomed far out").toEqual([]);
      // Going to a frame far from the opening view draws its diagram.
      const target = frameEl(m.container, "section-12");
      expect(target.querySelector(".docwalk-diagram")).toBeNull();
      await userEvent.click(target.querySelector("h2")!);
      await expect
        .poll(() => target.querySelector(".docwalk-diagram svg"), { timeout: 20_000 })
        .not.toBeNull();
      expect(asked.calls.flat()).toContain("section-12");
      expect(new Set(asked.calls.flat()).size).toBeLessThan(count);
    },
  );

  // Decision 176: a fitted frame is the pane's width less the margins, so on a 360 px phone it
  // is 312 px wide, under 157's 320 px. That threshold is for frames zoomed out, where nothing
  // can be read; at the scale the map opens and reads at, a diagram must draw on any pane.
  test(
    "a 360 px pane draws the diagram of the frame it opens on",
    { timeout: 60_000 },
    async () => {
      const doc = ["## One", "", ...diagram("LR"), "", "## Two", "", para("Two", 2), ""].join("\n");
      const m = await mountRoute(doc, { size: { width: 360, height: 640 } });
      const one = frameEl(m.container, "one");
      expect(one.getBoundingClientRect().width, "the fitted frame on screen").toBeLessThan(320);
      expectAt(m, fittedTo(m, "one"));
      await expect
        .poll(() => one.querySelector(".docwalk-diagram svg"), { timeout: 20_000 })
        .not.toBeNull();
    },
  );
});

const WIDE = [
  "## Wide",
  "",
  "```text",
  `log ${"key=value ".repeat(60)}`,
  "```",
  "",
  "## Next",
  "",
  "Text.",
  "",
].join("\n");

describe("keys a focused block uses itself (decision 145, Keys)", () => {
  beforeEach(reduceMotion);

  test("an arrow scrolls a wide code block while it can, and goes to the next frame at its edge", async () => {
    // A keyboard user reads a long line by scrolling the block (decision 144).
    const m = await mountRoute(WIDE);
    const pre = frameEl(m.container, "wide").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.tabIndex, { timeout: 20_000 }).toBe(0);
    expect(pre.scrollWidth).toBeGreaterThan(pre.clientWidth);
    pre.focus();
    expect(await press("{ArrowRight}"), "the block scrolls").toBe(false);
    expect(currentIds(m.container)).toEqual(["wide"]);
    pre.scrollLeft = pre.scrollWidth;
    await frames(1);
    expect(await press("{ArrowRight}"), "at the edge the route takes it").toBe(true);
    expect(currentIds(m.container)).toEqual(["next"]);
  });

  test("a right-to-left box keeps the arrows that scroll it, and hands over the others", async () => {
    // Such a box starts at its right end: its scrollLeft runs from 0 down to a negative number.
    // Read as a left-to-right one, Left walked the route instead of reading on, and Right, with
    // nothing to scroll, was left to the box. docwalk keeps code left to right, so the test
    // turns a block itself.
    const m = await mountRoute(`## Before\n\n${WIDE}`);
    const pre = frameEl(m.container, "wide").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.tabIndex, { timeout: 10_000 }).toBe(0);
    pre.style.direction = "rtl";
    m.pane.focus();
    await press("{PageDown}");
    const at = async (scrollLeft: number) => {
      pre.focus();
      pre.scrollLeft = scrollLeft;
      await frames(1);
    };
    await at(0);
    expect(await press("{ArrowLeft}"), "the block scrolls towards its left end").toBe(false);
    await expect.poll(() => pre.scrollLeft).toBeLessThan(0);
    expect(currentIds(m.container)).toEqual(["wide"]);
    await at(-pre.scrollWidth);
    expect(await press("{ArrowRight}"), "the block scrolls back").toBe(false);
    await at(-pre.scrollWidth);
    expect(await press("{ArrowLeft}"), "at the left end the route takes it").toBe(true);
    expect(currentIds(m.container)).toEqual(["before"]);
    await at(0);
    // The route walks on from "before", where the last key left it.
    expect(await press("{ArrowRight}"), "at the right end the route takes it").toBe(true);
    expect(currentIds(m.container)).toEqual(["wide"]);
  });

  test("Enter on a code block opens the focus view and moves nothing; keys in the view stay there", async () => {
    const m = await mountRoute(WIDE);
    const pre = frameEl(m.container, "wide").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.dataset["docwalkFocus"], { timeout: 20_000 }).toBe("code");
    pre.focus();
    const before = m.layer.style.transform;
    await press("{Enter}");
    const overlay = document.querySelector<HTMLElement>(".docwalk-focus");
    expect(overlay?.dataset["kind"]).toBe("code");
    await press("{ArrowRight}");
    await press("0");
    expect(currentIds(m.container)).toEqual(["wide"]);
    expect(m.layer.style.transform).toBe(before);
    await press("{Escape}");
    expect(document.querySelector(".docwalk-focus")).toBeNull();
  });
});

describe("the current frame's marks (decision 145, Current frame)", () => {
  beforeEach(reduceMotion);

  test("aria-current is on exactly one frame, and moves with the current frame", async () => {
    const m = await mountRoute(ROUTE);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    m.pane.focus();
    await press("{End}");
    expect(currentIds(m.container)).toEqual(["gamma-detail"]);
    expect(frameEl(m.container, "alpha").hasAttribute("aria-current")).toBe(false);
  });

  test("the current frame has a ring of the same screen width at reading zoom and zoomed far out", async () => {
    // The layer is scaled; a ring of a fixed map width would vanish when the
    // map is zoomed out. Compared ring to ring, never with a pixel count.
    const m = await mountRoute(ROUTE);
    const el = frameEl(m.container, "alpha");
    const ringOf = () => {
      const style = getComputedStyle(el);
      return {
        style: style.outlineStyle,
        onScreen: Number.parseFloat(style.outlineWidth) * cameraOf(m.layer).scale,
      };
    };
    const reading = ringOf();
    expect(reading.style).not.toBe("none");
    expect(reading.onScreen).toBeGreaterThanOrEqual(1);
    await zoomOutFully(m);
    const whole = ringOf();
    expect(cameraOf(m.layer).scale).toBeLessThan(0.5);
    // Within a pixel: the engine may snap an outline's width to whole pixels.
    expect(Math.abs(whole.onScreen - reading.onScreen)).toBeLessThan(1);
    expect(getComputedStyle(frameEl(m.container, "beta")).outlineStyle).toBe("none");
  });

  test("the status says the new frame's title and place, once it changes", async () => {
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    await press("{ArrowRight}");
    expect(statusOf(m.pane)).toBe("Alpha one, 2 of 6");
    await press("{End}");
    expect(statusOf(m.pane)).toBe("Gamma detail, 6 of 6");
    // One status, in the pane and outside the scaled layer.
    expect(m.pane.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(m.layer.querySelector('[role="status"]')).toBeNull();
  });

  test("a frame with no title is named by its place", async () => {
    const m = await mountRoute("Lead text before any heading.\n\n## A\n\nText.\n");
    m.pane.focus();
    await press("{ArrowRight}");
    expect(statusOf(m.pane)).toBe("A, 2 of 2");
    await press("{ArrowLeft}");
    expect(statusOf(m.pane)).toBe("Section 1 of 2");
  });
});

describe("the deck section the map reports and follows (decision 145, Address)", () => {
  beforeEach(reduceMotion);

  test("stepping through a column's ### frames reports nothing; a new column reports its section once", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    m.pane.focus();
    await press("{ArrowRight}");
    await press("{ArrowRight}");
    expect(m.calls).toEqual([]);
    await press("{ArrowRight}");
    expect(m.calls).toEqual(["beta"]);
    await press("{ArrowLeft}");
    expect(m.calls).toEqual(["beta", "alpha"]);
  });

  test("the section coming back from the app does not move the map off a ### frame", async () => {
    // onCurrent -> App -> current: the deck's section is the column's, and the
    // map must stay on the column's third frame, not bounce to its head.
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    m.pane.focus();
    await press("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowLeft}");
    await frames(3);
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    expectAt(m, fittedTo(m, "alpha-two"));
  });

  test("a current section from outside moves the map only when it maps to another section", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha" });
    m.pane.focus();
    await press("{ArrowRight}{ArrowRight}");
    const there = m.layer.style.transform;
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    // The deck's slide comes back unchanged (a rebuilt deck): nothing moves.
    await m.setCurrent(null);
    await m.setCurrent("alpha");
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    expect(m.layer.style.transform).toBe(there);
    await m.setCurrent("gamma");
    expect(currentIds(m.container)).toEqual(["gamma"]);
    expectAt(m, fittedTo(m, "gamma"));
    expect(statusOf(m.pane)).toBe("Gamma, 5 of 6");
    // A section the app chose is not reported back.
    expect(m.calls).toEqual([]);
  });
});

describe("the frame the map reports (decision 153)", () => {
  beforeEach(reduceMotion);

  test("every frame the reader makes current is reported, with whether it is the one its section's address opens", async () => {
    // The shell names a frame in the link and in the room only when it is not the head.
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    expect(m.reports).toEqual([{ frame: "alpha", head: true }]);
    m.pane.focus();
    await press("{ArrowRight}");
    await press("{ArrowRight}");
    expect(m.reports.at(-1)).toEqual({ frame: "alpha-two", head: false });
    await press("{ArrowRight}");
    expect(m.reports.at(-1)).toEqual({ frame: "beta", head: true });
    await press("{End}");
    expect(m.reports.at(-1)).toEqual({ frame: "gamma-detail", head: false });
    expect(m.reports.map((r) => r.frame)).toEqual([
      "alpha",
      "alpha-one",
      "alpha-two",
      "beta",
      "gamma-detail",
    ]);
  });

  test("each report carries the frame's title, a ### frame's too, for the phone remote (decision 179)", async () => {
    // The phone shows where the presenter is. On the map that is a frame, and three
    // frames of one column would otherwise all read as the column's slide title.
    const m = await mountRoute(ROUTE, { current: "alpha" });
    m.pane.focus();
    await press("{ArrowRight}");
    await press("{ArrowRight}");
    await press("{ArrowRight}");
    expect(m.titles).toEqual(["Alpha", "Alpha one", "Alpha two", "Beta"]);
  });

  test("a section the app reports is `onCurrent`'s alone: a ### frame still reports no section", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    m.pane.focus();
    await press("{ArrowRight}{ArrowRight}");
    expect(m.calls).toEqual([]);
    expect(m.reports.at(-1)).toEqual({ frame: "alpha-two", head: false });
  });

  test("a move that changes the frame and the section reports the frame first, then the section", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    m.pane.focus();
    await press("{ArrowRight}{ArrowRight}{ArrowRight}");
    expect(m.log).toEqual([
      "frame:alpha",
      "frame:alpha-one",
      "frame:alpha-two",
      "frame:beta",
      "section:beta",
    ]);
  });

  test("a frame chosen in the shell and a section from outside are reported too", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha" });
    await m.setCurrent("gamma");
    expect(m.reports.at(-1)).toEqual({ frame: "gamma", head: true });
    await m.choose("beta");
    expect(m.reports.at(-1)).toEqual({ frame: "beta", head: true });
  });

  test("nothing is reported while the deck has no current section: the address is unknown", async () => {
    const m = await mountRoute(ROUTE, { current: null });
    expect(m.reports).toEqual([]);
    await m.setCurrent("beta");
    expect(m.reports).toEqual([{ frame: "beta", head: true }]);
  });

  test("a section that arrives after the map opened on the same frame still reports it", async () => {
    // The map opened on the first frame before the deck had a slide; the deck's
    // first section is that frame's own, so the map moves nothing, yet it is now known.
    const m = await mountRoute(ROUTE, { current: null });
    await m.setCurrent("alpha");
    expect(m.reports).toEqual([{ frame: "alpha", head: true }]);
  });
});

describe("the frame the room is told (decision 153, The room)", () => {
  test("a column's head frame is no frame to name: only the others are", () => {
    // A state on a column's first frame reads as it does today (row 153), and a
    // state near the relay's frame limit pays nothing for a head.
    expect(roomFrame({ frame: "alpha", head: true })).toBeNull();
    expect(roomFrame({ frame: "alpha-two", head: false })).toBe("alpha-two");
    expect(roomFrame(null)).toBeNull();
  });
});

describe("a link that names a frame (decision 153, The link)", () => {
  beforeEach(reduceMotion);

  test("opens on that frame when the map has it and it lies in the section the address names", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha", openFrame: "alpha-two" });
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    expectAt(m, fittedTo(m, "alpha-two"));
    expect(m.reports.at(-1)).toEqual({ frame: "alpha-two", head: false });
    // The frame is a place inside the section: the deck is not asked to move.
    expect(m.calls).toEqual([]);
  });

  test("opens there when the deck's current section arrives after the map opened", async () => {
    const m = await mountRoute(ROUTE, { current: null, openFrame: "alpha-two" });
    await m.setCurrent("alpha");
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    expectAt(m, fittedTo(m, "alpha-two"));
  });

  test("a frame outside the address's section is ignored: the hash decides, and the map opens on the section's frame", async () => {
    const m = await mountRoute(ROUTE, { current: "beta", openFrame: "alpha-two" });
    expect(currentIds(m.container)).toEqual(["beta"]);
    expectAt(m, fittedTo(m, "beta"));
    const late = await mountRoute(ROUTE, { current: null, openFrame: "gamma-detail" });
    await late.setCurrent("alpha");
    expect(currentIds(late.container)).toEqual(["alpha"]);
  });

  test("a frame the map does not have is ignored: a heading an edit removed or renamed opens the section's frame", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha", openFrame: "alpha-three" });
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expectAt(m, fittedTo(m, "alpha"));
    expect(m.reports.at(-1)).toEqual({ frame: "alpha", head: true });
  });

  test("a section's own head frame as the link's frame is no different from none", async () => {
    const m = await mountRoute(ROUTE, { current: "gamma", openFrame: "gamma" });
    expect(currentIds(m.container)).toEqual(["gamma"]);
    expect(m.reports).toEqual([{ frame: "gamma", head: true }]);
  });

  test("applies to the opening view only: later sections from outside go to their head frames", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha", openFrame: "alpha-two" });
    await m.setCurrent("beta");
    expect(currentIds(m.container)).toEqual(["beta"]);
    await m.setCurrent("alpha");
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expectAt(m, fittedTo(m, "alpha"));
  });
});

describe("after an edit (decision 153, After an edit)", () => {
  beforeEach(reduceMotion);

  test("the map keeps its current frame while it exists, and says nothing new about it", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha" });
    m.pane.focus();
    await press("{ArrowRight}{ArrowRight}");
    expect(m.reports.at(-1)).toEqual({ frame: "alpha-two", head: false });
    const said = m.reports.length;
    await m.edit(ROUTE.replace("Alpha one paragraph 1", "Alpha one, edited, paragraph 1"));
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    expect(m.reports.length, "the same frame is not reported again").toBe(said);
  });

  test("a frame an edit removed gives way to the frame of its section, which is reported", async () => {
    const m = await mountRoute(ROUTE, { current: "alpha" });
    m.pane.focus();
    await press("{ArrowRight}{ArrowRight}");
    await m.edit(ROUTE.replace("### Alpha two", "### Alpha twoo"));
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expect(m.reports.at(-1)).toEqual({ frame: "alpha", head: true });
  });
});

describe("a choice in the shell (decision 148)", () => {
  beforeEach(reduceMotion);

  test("choosing the deck's current section moves the map to its frame, the column's head", async () => {
    // The reader is on a later frame of the column; the outline entry or
    // palette result for the column's section must still take them there.
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    m.pane.focus();
    await press("{ArrowRight}{ArrowRight}");
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    await m.choose("alpha");
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expectAt(m, fittedTo(m, "alpha"));
    expect(statusOf(m.pane)).toBe("Alpha, 1 of 6");
    expect(m.calls).toEqual([]);
  });

  test("the same choice twice moves the map twice", async () => {
    const m = await mountRoute(ROUTE, { current: "beta" });
    await m.choose("beta");
    const p = m.pane.getBoundingClientRect();
    m.pane.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 200,
        clientX: p.left + 40,
        clientY: p.top + 40,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frames(2);
    expect(same(cameraOf(m.layer), fittedTo(m, "beta"))).toBe(false);
    await m.choose("beta");
    expectAt(m, fittedTo(m, "beta"));
  });
});

describe("focus follows the route (decision 148)", () => {
  beforeEach(reduceMotion);

  test("a key that leaves the frame holding focus moves focus to the pane, and the next key still walks", async () => {
    const m = await mountRoute(ROUTE);
    const link = frameEl(m.container, "alpha").querySelector<HTMLElement>(
      'a[href="#gamma-detail"]',
    )!;
    link.focus();
    await frames(1);
    await press("{ArrowDown}");
    expect(currentIds(m.container)).toEqual(["alpha-one"]);
    expect(document.activeElement).toBe(m.pane);
    await press("{ArrowDown}");
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
  });
});

describe("the deck's slide levels (decision 148)", () => {
  beforeEach(reduceMotion);

  test("under a level override a frame the deck shows as a breadcrumb reports the slide after it", async () => {
    const md = "## Z\n\nz\n\n## A\n\n### A1\n\ntext\n";
    const m = await mountRoute(md, { current: "z", level: 3 });
    m.pane.focus();
    await press("{ArrowRight}");
    expect(currentIds(m.container)).toEqual(["a"]);
    expect(m.calls).toEqual(["a1"]);
  });
});

describe("the pointer (decision 145, Pointer)", () => {
  beforeEach(reduceMotion);

  test("a click on a frame's heading makes it current and moves to it", async () => {
    const m = await mountRoute(ROUTE, { size: TALL_PANE, feedback: true });
    const heading = frameEl(m.container, "alpha-one").querySelector<HTMLElement>("h3")!;
    await userEvent.click(heading);
    await frames(2);
    expect(currentIds(m.container)).toEqual(["alpha-one"]);
    expectAt(m, fittedTo(m, "alpha-one"));
  });

  test("a click on a frame's empty area makes it current; a click on its text does not", async () => {
    const m = await mountRoute(ROUTE, { size: TALL_PANE });
    const target = frameEl(m.container, "alpha-one");
    await userEvent.click(target.querySelector<HTMLElement>("p")!);
    await frames(2);
    expect(currentIds(m.container), "text at reading zoom").toEqual(["alpha"]);
    await userEvent.click(target, { position: { x: 8, y: 8 } });
    await frames(2);
    expect(currentIds(m.container), "the frame's padding").toEqual(["alpha-one"]);
    expectAt(m, fittedTo(m, "alpha-one"));
  });

  test("a click on the current frame's heading at reading zoom moves nothing", async () => {
    const m = await mountRoute(ROUTE, { size: TALL_PANE });
    const p = m.pane.getBoundingClientRect();
    // Away from the fit, so a move back would show.
    m.pane.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 30,
        clientX: p.left + 40,
        clientY: p.top + 40,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frames(2);
    const before = m.layer.style.transform;
    await userEvent.click(frameEl(m.container, "alpha").querySelector<HTMLElement>("h2")!);
    await frames(2);
    expect(m.layer.style.transform).toBe(before);
  });

  test("on the whole map a click anywhere in a frame goes there, and opens or follows nothing", async () => {
    const m = await mountRoute(ROUTE, { size: COLUMN_PANE });
    m.pane.focus();
    await press("0");
    // A link in Alpha, which would go to Gamma detail at reading zoom.
    const link = frameEl(m.container, "alpha").querySelector<HTMLElement>(
      'a[href="#gamma-detail"]',
    )!;
    await userEvent.click(link);
    await frames(2);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expectAt(m, fittedTo(m, "alpha"));
    expect(document.activeElement?.id).not.toBe("user-content-gamma-detail");
    await press("0");
    // Text in Beta: a reader picking a section, not selecting.
    await userEvent.click(frameEl(m.container, "beta").querySelector<HTMLElement>("p")!);
    await frames(2);
    expect(currentIds(m.container)).toEqual(["beta"]);
    expectAt(m, fittedTo(m, "beta"));
  });

  test("on the whole map a click on a code block goes to its frame and opens no focus view", async () => {
    // The code's frame first, so the whole map (decision 190) shows it.
    const m = await mountRoute(`## Code\n\n\`\`\`ts\nconst answer = 42;\n\`\`\`\n\n${ROUTE}`, {
      current: "beta",
    });
    const pre = frameEl(m.container, "code").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.dataset["docwalkFocus"], { timeout: 20_000 }).toBe("code");
    m.pane.focus();
    await press("0");
    await userEvent.click(pre);
    await frames(2);
    expect(document.querySelector(".docwalk-focus")).toBeNull();
    expect(currentIds(m.container)).toEqual(["code"]);
    expectAt(m, fittedTo(m, "code"));
  });

  test("a drag on the whole map pans, chooses no frame and ends the whole map", async () => {
    const m = await mountRoute(ROUTE, { size: COLUMN_PANE });
    m.pane.focus();
    await press("0");
    const beta = frameEl(m.container, "beta");
    await userEvent.dragAndDrop(beta, beta, {
      sourcePosition: { x: 2, y: 2 },
      targetPosition: { x: 82, y: 42 },
    });
    await frames(2);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expect(same(cameraOf(m.layer), wholeMap(m))).toBe(false);
    const panned = m.layer.style.transform;
    expect(await press("{Enter}")).toBe(false);
    expect(m.layer.style.transform).toBe(panned);
  });

  test("a selection left from before does not stop a click on the whole map from choosing its frame", async () => {
    // Row 148: only a selection that changed during the press is a drag.
    const m = await mountRoute(ROUTE, { size: COLUMN_PANE });
    m.pane.focus();
    getSelection()!.selectAllChildren(frameEl(m.container, "beta").querySelector("p")!);
    await press("0");
    await userEvent.click(frameEl(m.container, "beta"), { position: { x: 1, y: 1 } });
    await frames(2);
    expect(currentIds(m.container)).toEqual(["beta"]);
  });

  test("a selection left from before does not stop a click on a frame's empty area at reading zoom", async () => {
    const m = await mountRoute(ROUTE, { size: TALL_PANE });
    const target = frameEl(m.container, "alpha-one");
    getSelection()!.selectAllChildren(target.querySelector("p")!);
    await userEvent.click(target, { position: { x: 8, y: 8 } });
    await frames(2);
    expect(currentIds(m.container)).toEqual(["alpha-one"]);
  });

  test("a drag that selects a frame's heading still chooses nothing", async () => {
    const m = await mountRoute(ROUTE, { size: TALL_PANE });
    const heading = frameEl(m.container, "alpha-one").querySelector<HTMLElement>("h3")!;
    const box = heading.getBoundingClientRect();
    await userEvent.dragAndDrop(heading, heading, {
      sourcePosition: { x: 2, y: box.height / 2 },
      targetPosition: { x: box.width * 0.6, y: box.height / 2 },
    });
    await frames(2);
    expect(getSelection()!.toString().length).toBeGreaterThan(3);
    expect(currentIds(m.container)).toEqual(["alpha"]);
  });

  test("a pan released outside the pane does not swallow the next click", async () => {
    // Row 148: no click follows such a pan, so nothing may wait for one.
    const m = await mountRoute(ROUTE);
    const away = document.createElement("div");
    Object.assign(away.style, { width: "200px", height: "40px" });
    document.body.append(away);
    await userEvent.dragAndDrop(frameEl(m.container, "alpha"), away, {
      sourcePosition: { x: 2, y: 2 },
      targetPosition: { x: 100, y: 20 },
    });
    await frames(2);
    const link = frameEl(m.container, "alpha").querySelector<HTMLElement>(
      'a[href="#gamma-detail"]',
    )!;
    link.focus();
    await press("{Enter}");
    await frames(2);
    expect(currentIds(m.container)).toEqual(["gamma-detail"]);
  });
});

describe("links and Tab (decision 145, The move; WCAG 2.4.11)", () => {
  test("a link to a heading in another frame makes that frame current and moves to it", async () => {
    reduceMotion();
    const m = await mountRoute(ROUTE, { feedback: true });
    await userEvent.click(
      frameEl(m.container, "alpha").querySelector<HTMLElement>('a[href="#gamma-detail"]')!,
    );
    await frames(2);
    expect(currentIds(m.container)).toEqual(["gamma-detail"]);
    expect(document.activeElement?.id).toBe("user-content-gamma-detail");
    expect(m.calls).toEqual(["gamma"]);
  });

  test("Tab into a far frame makes that frame current at once, without a move", async () => {
    // The move is not reduced here: focus must never sit off screen while the camera travels.
    const far = [
      ...["One", "Two", "Three", "Four", "Five", "Six"].flatMap((name) => [
        `## Column ${name}`,
        "",
        para(name, 2),
        "",
      ]),
      "## Last",
      "",
      "Read [the far link](https://example.invalid/far) here.",
      "",
    ].join("\n");
    const m = await mountRoute(far);
    m.pane.focus();
    await userEvent.tab();
    expect(document.activeElement?.textContent).toBe("the far link");
    expect(currentIds(m.container)).toEqual(["last"]);
    await frames(1);
    const p = m.pane.getBoundingClientRect();
    const b = document.activeElement!.getBoundingClientRect();
    expect(b.left >= p.left && b.right <= p.right && b.top >= p.top && b.bottom <= p.bottom).toBe(
      true,
    );
  });
});

/** A Mermaid block, as the lines of a Markdown document. */
const diagram = (dir: string) => ["```mermaid", `flowchart ${dir}`, "  a --> b", "```"];

/** Records the layer's transform once per animation frame until `done` or `limit` frames. */
async function recordUntil(layer: HTMLElement, done: () => boolean, limit = 120) {
  const seen = [cameraOf(layer)];
  for (let i = 0; i < limit && !done(); i++) {
    await frame();
    seen.push(cameraOf(layer));
  }
  return seen;
}

describe("the move (decision 145, The move)", () => {
  test("the camera passes through in-between places and ends exactly on the frame's fit", async () => {
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    const start = cameraOf(m.layer);
    await userEvent.keyboard("{End}");
    const end = fittedTo(m, "gamma-detail");
    const seen = await recordUntil(m.layer, () => same(cameraOf(m.layer), end));
    expect(same(seen.at(-1)!, end)).toBe(true);
    expect(seen.filter((c) => !same(c, start) && !same(c, end)).length).toBeGreaterThan(0);
    await frames(5);
    expectAt(m, end);
  });

  test("with reduced motion the camera jumps: no place between the two ends", async () => {
    reduceMotion();
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    const start = cameraOf(m.layer);
    await userEvent.keyboard("{End}");
    const end = fittedTo(m, "gamma-detail");
    const seen = await recordUntil(m.layer, () => same(cameraOf(m.layer), end), 3);
    expect(same(seen.at(-1)!, end)).toBe(true);
    expect(seen.filter((c) => !same(c, start) && !same(c, end))).toEqual([]);
  });

  test("a wheel during the move stops it where it is and pans from there", async () => {
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    await userEvent.keyboard("{End}");
    const end = fittedTo(m, "gamma-detail");
    await frames(2);
    const p = m.pane.getBoundingClientRect();
    m.pane.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 5,
        clientX: p.left + 40,
        clientY: p.top + 40,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frames(30);
    const after = m.layer.style.transform;
    expect(same(cameraOf(m.layer), end)).toBe(false);
    await frames(5);
    expect(m.layer.style.transform).toBe(after);
  });

  test("a move started in a hidden tab, which gets no animation frames, still arrives", async () => {
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    const end = fittedTo(m, "gamma-detail");
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
    cleanups.push(() => {
      delete (document as { hidden?: boolean }).hidden;
    });
    m.pane.dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
    );
    // Read in the same task: no frame has run, and none would in a hidden tab.
    expect(currentIds(m.container)).toEqual(["gamma-detail"]);
    expectAt(m, end);
    raf.mockRestore();
  });

  test("a frame that moves while the camera travels to it is where the move ends", async () => {
    // A late image or an edit changes a height mid-move; the move must not end on a stale rectangle.
    const m = await mountRoute(ROUTE);
    m.pane.focus();
    const topBefore = Number.parseFloat(frameEl(m.container, "gamma-detail").style.top);
    await userEvent.keyboard("{End}");
    const more = document.createElement("p");
    more.textContent = "A late block. ".repeat(300);
    frameEl(m.container, "gamma").querySelector(".docwalk-slide-body")!.append(more);
    await expect
      .poll(() => Number.parseFloat(frameEl(m.container, "gamma-detail").style.top))
      .toBeGreaterThan(topBefore + 10);
    await frames(30);
    expectAt(m, fittedTo(m, "gamma-detail"));
  });

  test(
    "diagrams are drawn where the move ends, not in the frames it passes",
    { timeout: 60_000 },
    async () => {
      const doc = [
        "## Start",
        "",
        para("Start", 2),
        "",
        ...["One", "Two"].flatMap((n) => [`## Column ${n}`, "", para(n, 2), ""]),
        "## Middle",
        "",
        ...diagram("LR"),
        "",
        ...["Four", "Five"].flatMap((n) => [`## Column ${n}`, "", para(n, 2), ""]),
        "## Last",
        "",
        ...diagram("TD"),
        "",
      ].join("\n");
      const m = await mountRoute(doc);
      m.pane.focus();
      await userEvent.keyboard("{End}");
      const last = frameEl(m.container, "last");
      await expect
        .poll(() => last.querySelector(".docwalk-diagram svg"), { timeout: 20_000 })
        .not.toBeNull();
      const middle = frameEl(m.container, "middle");
      expect(middle.querySelector(".docwalk-diagram")).toBeNull();
      expect(middle.querySelector("pre > code.language-mermaid")).not.toBeNull();
    },
  );
});

/** A `## title` section holding a code block with one long line. */
const WIDE_BLOCK = (title: string) => [
  `## ${title}`,
  "",
  "```text",
  `log ${"key=value ".repeat(60)}`,
  "```",
];

describe("a step from the phone remote (decision 152)", () => {
  beforeEach(reduceMotion);

  /** Step, the deck section the map opens on, the frame reached: the arrow keys' own table. */
  const STEPS: [1 | -1, string, string][] = [
    [1, "alpha", "alpha-one"],
    [1, "alpha-one", "alpha-two"],
    [1, "alpha-two", "beta"],
    [-1, "beta", "alpha-two"],
    [-1, "gamma", "beta"],
    // No wrap: the ends stay.
    [-1, "alpha", "alpha"],
  ];
  for (const [direction, from, to] of STEPS) {
    test(`step ${direction} from ${from} goes to ${to}, fitted, as the arrow key does`, async () => {
      // A ### frame is no deck section: the map opens on its column's head and walks there.
      const head = from.startsWith("alpha-") ? "alpha" : from;
      const m = await mountRoute(ROUTE, { current: head });
      for (let i = ROUTE_IDS.indexOf(head); i < ROUTE_IDS.indexOf(from); i++) await m.step(1);
      expect(currentIds(m.container)).toEqual([from]);
      await m.step(direction);
      expect(currentIds(m.container)).toEqual([to]);
      expectAt(m, fittedTo(m, to));
    });
  }

  test("at the last frame it stays: no wrap, no move, nothing reported", async () => {
    const m = await mountRoute(ROUTE, { feedback: true });
    m.pane.focus();
    await press("{End}");
    const there = m.layer.style.transform;
    const reported = [...m.calls];
    await m.step(1);
    expect(currentIds(m.container)).toEqual(["gamma-detail"]);
    expect(m.layer.style.transform).toBe(there);
    expect(m.calls).toEqual(reported);
  });

  test("a remote's goto to the section already current takes the map off a ### frame to that section's frame", async () => {
    // Decision 152: on the map a goto moves the deck and the map follows to that section's
    // frame. The deck is on the section already, so its slide never changes and nothing
    // else would tell the map: the presenter asked for "Alpha" and kept seeing "Alpha two".
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    await m.step(1);
    await m.step(1);
    expect(currentIds(m.container)).toEqual(["alpha-two"]);
    outside.handle!.goTo("alpha");
    await frames(2);
    expect(currentIds(m.container)).toEqual(["alpha"]);
    expectAt(m, fittedTo(m, "alpha"));
    expect(m.reports.at(-1), "the room and the link read the head frame").toEqual({
      frame: "alpha",
      head: true,
    });
  });

  test("every frame is reached once in document order by steps alone, and back again", async () => {
    const m = await mountRoute(ROUTE);
    const seen = [currentIds(m.container)[0]];
    for (let i = 1; i < ROUTE_IDS.length; i++) {
      await m.step(1);
      seen.push(currentIds(m.container)[0]);
    }
    expect(seen).toEqual(ROUTE_IDS);
    for (let i = ROUTE_IDS.length - 2; i >= 0; i--) {
      await m.step(-1);
      expect(currentIds(m.container)).toEqual([ROUTE_IDS[i]]);
    }
  });

  test("a part made by a thematic break is a frame of the route, as it is for the arrow keys", async () => {
    const m = await mountRoute(
      [
        "## A",
        "",
        "Before the break.",
        "",
        "---",
        "",
        "After the break.",
        "",
        "## B",
        "",
        "Text.",
      ].join("\n"),
    );
    const ids = [...m.container.querySelectorAll<HTMLElement>("[data-map-frame]")].map(
      (el) => el.dataset["mapFrame"]!,
    );
    expect(ids).toHaveLength(3);
    await m.step(1);
    expect(currentIds(m.container)).toEqual([ids[1]]);
    await m.step(1);
    expect(currentIds(m.container)).toEqual([ids[2]]);
  });

  test("from the whole map it goes from the current frame, not from the first one", async () => {
    const m = await mountRoute(ROUTE, { current: "beta" });
    m.pane.focus();
    await press("0");
    expectAt(m, wholeMap(m));
    await m.step(1);
    expect(currentIds(m.container)).toEqual(["gamma"]);
    expectAt(m, fittedTo(m, "gamma"));
  });

  test("it moves with keyboard focus in a text field outside the pane, which the arrow keys cannot", async () => {
    // A remote press must not depend on focus: the pane's key rules skip a text field.
    const m = await mountRoute(ROUTE);
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(currentIds(m.container)).toEqual(["alpha"]);
    await m.step(1);
    expect(currentIds(m.container)).toEqual(["alpha-one"]);
    expectAt(m, fittedTo(m, "alpha-one"));
    expect(document.activeElement).toBe(field);
  });

  test("it moves with the laser on, which keeps the pane's keys but must not keep the remote out", async () => {
    const m = await mountRoute(ROUTE, { laser: true });
    expect(m.pane.hasAttribute("data-laser")).toBe(true);
    await m.step(1);
    expect(currentIds(m.container)).toEqual(["alpha-one"]);
    expectAt(m, fittedTo(m, "alpha-one"));
    expect(m.pane.hasAttribute("data-laser")).toBe(true);
  });

  test("a step inside a column reports nothing; one into another column reports its section once, as the keys do", async () => {
    // The deck follows at section level: the map reports a section, and the
    // deck's address (and so the phone's slide number) changes only then.
    const m = await mountRoute(ROUTE, { current: "alpha", feedback: true });
    await m.step(1);
    await m.step(1);
    expect(m.calls).toEqual([]);
    await m.step(1);
    expect(m.calls).toEqual(["beta"]);
    await m.step(-1);
    expect(m.calls).toEqual(["beta", "alpha"]);
  });

  test("a step at the first or last frame leaves an open code view open, as Next on the last slide does", async () => {
    // Nothing changes on the slides there (no slidechanged), so nothing closes the view.
    const last = await mountRoute(["## First", "", "Text.", "", ...WIDE_BLOCK("Last")].join("\n"));
    last.pane.focus();
    await press("{End}");
    const pre = frameEl(last.container, "last").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.dataset["docwalkFocus"], { timeout: 20_000 }).toBe("code");
    pre.focus();
    await press("{Enter}");
    expect(document.querySelector(".docwalk-focus")?.getAttribute("data-kind")).toBe("code");
    const took = await last.step(1);
    expect(document.querySelector(".docwalk-focus")?.getAttribute("data-kind")).toBe("code");
    expect(currentIds(last.container)).toEqual(["last"]);
    expect(took, "the map took the step, refitting in place").toBe(true);
  });

  test("a step before the first frame leaves an open code view open", async () => {
    const m = await mountRoute([...WIDE_BLOCK("First"), "", "## Second", "", "Text."].join("\n"));
    const pre = frameEl(m.container, "first").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.dataset["docwalkFocus"], { timeout: 20_000 }).toBe("code");
    pre.focus();
    await press("{Enter}");
    expect(document.querySelector(".docwalk-focus")?.getAttribute("data-kind")).toBe("code");
    const took = await m.step(-1);
    expect(document.querySelector(".docwalk-focus")?.getAttribute("data-kind")).toBe("code");
    expect(currentIds(m.container)).toEqual(["first"]);
    expect(took, "the map took the step, refitting in place").toBe(true);
  });

  test("a step the map is not ready for says so: false with no camera yet, true once it has one, also at an end", async () => {
    // The pane has no size, so there is no opening view and no camera to move.
    const container = document.createElement("div");
    container.style.display = "none";
    document.body.append(container);
    const held: { current: MapHandle | null } = { current: null };
    const react = createRoot(container);
    reactRoot = react;
    flushSync(() =>
      react.render(
        h(MapView, {
          root: parseMarkdown(ROUTE),
          ref: (instance: MapHandle | null) => {
            held.current = instance;
          },
        }),
      ),
    );
    await frames(3);
    expect(held.current!.step(1)).toBe(false);
    expect(held.current!.step(-1)).toBe(false);

    const m = await mountRoute(ROUTE);
    expect(await m.step(-1), "at the first frame").toBe(true);
    expect(await m.step(1)).toBe(true);
  });

  test("it closes an open code view, as a slide change does on the slides", async () => {
    const m = await mountRoute(WIDE);
    const pre = frameEl(m.container, "wide").querySelector<HTMLElement>("pre")!;
    await expect.poll(() => pre.dataset["docwalkFocus"], { timeout: 20_000 }).toBe("code");
    pre.focus();
    await press("{Enter}");
    expect(document.querySelector(".docwalk-focus")?.getAttribute("data-kind")).toBe("code");
    await m.step(1);
    expect(document.querySelector(".docwalk-focus")).toBeNull();
    expect(currentIds(m.container)).toEqual(["next"]);
    expectAt(m, fittedTo(m, "next"));
  });

  test(
    "it leaves an open diagram view open, as a slide change does on the slides",
    { timeout: 60_000 },
    async () => {
      const m = await mountRoute(
        ["## One", "", ...diagram("LR"), "", "## Two", "", para("Two", 2), ""].join("\n"),
      );
      const host = frameEl(m.container, "one");
      await expect
        .poll(() => host.querySelector(".docwalk-diagram svg"), { timeout: 20_000 })
        .not.toBeNull();
      await userEvent.click(host.querySelector<HTMLElement>(".docwalk-diagram")!);
      await expect
        .poll(() => document.querySelector(".docwalk-focus")?.getAttribute("data-kind"))
        .toBe("diagram");
      await m.step(1);
      expect(currentIds(m.container)).toEqual(["two"]);
      expect(document.querySelector(".docwalk-focus")?.getAttribute("data-kind")).toBe("diagram");
    },
  );
});

/** Gamma beside the column's top and alpha-two far to the right: their places are out of document order. */
async function moved(options: Options = {}) {
  const key = layoutKey();
  await storeLayout(key, { gamma: { x: 1500, y: 0 }, "alpha-two": { x: 3000, y: 0 } });
  const m = await mountRoute(ROUTE, { ...options, layoutKey: key });
  await drawnAt(m.container, "alpha-two", { x: 3000, y: 0 });
  return m;
}

describe("the route with a stored layout (decisions 145 and 158)", () => {
  beforeEach(reduceMotion);

  test("with frames moved out of order, Right and Left still walk document order and the status still says 'n of N'", async () => {
    const m = await moved();
    m.pane.focus();
    const seen = [currentIds(m.container)[0]];
    const said: (string | null)[] = [];
    for (let i = 1; i < ROUTE_IDS.length; i++) {
      await press("{ArrowRight}");
      seen.push(currentIds(m.container)[0]);
      said.push(statusOf(m.pane));
    }
    expect(seen).toEqual(ROUTE_IDS);
    expect(said[1]).toBe("Alpha two, 3 of 6");
    expect(said[3]).toBe("Gamma, 5 of 6");
    await press("{ArrowLeft}");
    expect(currentIds(m.container)).toEqual(["gamma"]);
    expectAt(m, fittedTo(m, "gamma"));
    await press("{ArrowLeft}");
    expect(currentIds(m.container)).toEqual(["beta"]);
  });

  test("`0` with a layout two frames wide shows the box's full width from its top", async () => {
    // Row 158 on 190: `0` fits the width of the box around every frame.
    const m = await moved({ current: "beta" });
    m.pane.focus();
    expect(boundsOf(m.layer).width).toBe(3000 + FRAME_WIDTH);
    expect(await press("0")).toBe(true);
    expectAt(
      m,
      fitFrame({ x: 0, y: 0, width: 3000 + FRAME_WIDTH }, boundsOf(m.layer), paneSize(m.pane)),
    );
    const p = m.pane.getBoundingClientRect();
    const right = frameEl(m.container, "alpha-two").getBoundingClientRect();
    expect(Math.abs(right.right - (p.right - 24))).toBeLessThan(1);
  });

  test("the frames' DOM order is document order whatever their places", async () => {
    // Tab and a screen reader read the document in order (145).
    const m = await moved();
    const order = [...m.container.querySelectorAll<HTMLElement>("[data-map-frame]")].map(
      (el) => el.dataset["mapFrame"],
    );
    expect(order).toEqual(ROUTE_IDS);
  });
});
