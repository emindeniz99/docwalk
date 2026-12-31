import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { App } from "../App";
import { chooseLocale } from "../i18n/locale";
import { releaseDraft } from "../share/draft";
import { DRAFT_STORAGE_KEY } from "../share/types";
import { setSlideTone } from "./presentChrome";
import { scheduleTone, toneHz } from "./slideTone";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The slide tone (decision 209) tells a presenter who cannot see the screen
 * that the slide moved, and about how far the talk is. Nobody listens here:
 * the sound itself is rendered into a buffer by an OfflineAudioContext and
 * measured, and the app tests put a recording stub in the place of
 * AudioContext and read which pitches docwalk asked for.
 */

describe("the pitch says how far the talk is", () => {
  test("it rises on every slide, from C4 on the first to C6 on the last", () => {
    const total = 60;
    const steps = Array.from({ length: total }, (_, i) => toneHz(i, total));
    expect(steps[0]).toBeCloseTo(261.63, 1);
    expect(steps.at(-1)).toBeCloseTo(1046.5, 1);
    const cents = steps.slice(1).map((hz, i) => 1200 * Math.log2(hz / steps[i]!));
    // Equal steps for the ear, and none too small to hear (about 10 cents) in a long deck.
    for (const step of cents) expect(step).toBeCloseTo(2400 / (total - 1), 3);
    expect(cents[0]).toBeGreaterThan(20);
  });

  test("a deck of one slide has a pitch too", () => {
    expect(toneHz(0, 1)).toBeCloseTo(261.63, 1);
  });
});

describe("the sound itself", () => {
  const RATE = 44_100;
  /** One second of sound with a tone at each of `times`, as samples. */
  async function render(hz: number, times: number[] = [0]): Promise<Float32Array> {
    const ctx = new OfflineAudioContext(1, RATE, RATE);
    for (const at of times) scheduleTone(ctx, hz, at);
    return (await ctx.startRendering()).getChannelData(0);
  }
  const peak = (samples: Float32Array) => samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);

  test("it is the pitch it was asked for, soft, and over in a third of a second", async () => {
    const samples = await render(440);
    let rises = 0;
    for (let i = 1; i < RATE / 10; i++) if (samples[i - 1]! < 0 && samples[i]! >= 0) rises++;
    expect(Math.abs(rises - 44)).toBeLessThanOrEqual(1);
    expect(peak(samples)).toBeGreaterThan(0.05);
    expect(peak(samples)).toBeLessThanOrEqual(0.1);
    // Silence after it: a tone that rings on would sit under the next sentence.
    expect(peak(samples.subarray(RATE * 0.35))).toBe(0);
  });

  test("it starts and ends without a click", async () => {
    // A jump between two samples is a click, louder to the ear than the tone. The steepest
    // step a sine of this pitch makes at full level is 2πf/rate times that level.
    const samples = await render(440);
    let jump = 0;
    for (let i = 1; i < samples.length; i++)
      jump = Math.max(jump, Math.abs(samples[i]! - samples[i - 1]!));
    expect(jump).toBeLessThan(((2 * Math.PI * 440) / RATE) * 0.11);
    expect(samples[0]).toBe(0);
  });

  test("a held arrow key does not add the tones up to something loud", async () => {
    // Key repeat sends about 30 slide changes a second.
    const samples = await render(
      440,
      Array.from({ length: 20 }, (_, i) => i / 30),
    );
    expect(peak(samples)).toBeLessThan(0.4);
  });
});

// ---- In the app -----------------------------------------------------------

const DOC =
  "# Tone checks\n\n## First point\n\nAlpha paragraph.\n\n## Second point\n\nBeta paragraph.\n\n## Third point\n\nGamma paragraph.\n";

let root: Root | null = null;
const startUrl = location.href;

beforeEach(async () => {
  await page.viewport(1280, 800);
  localStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ markdown: DOC, source: { kind: "paste" } }),
  );
  vi.spyOn(Element.prototype, "requestFullscreen").mockRejectedValue(new TypeError("refused"));
});

afterEach(() => {
  act(() => {
    chooseLocale("en");
    setSlideTone(false);
    root?.unmount();
  });
  root = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", startUrl);
  document.body.replaceChildren();
  localStorage.clear();
  releaseDraft();
});

/** A stand-in for AudioContext that keeps what docwalk asked it to play. */
function stubAudio({ state = "running" }: { state?: "running" | "suspended" } = {}) {
  const heard: number[] = [];
  const contexts: { state: string }[] = [];
  const waiting: (() => void)[] = [];
  class FakeAudioContext {
    state: string = state;
    currentTime = 0;
    destination = {};
    constructor() {
      contexts.push(this);
    }
    createGain() {
      const gain = { setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} };
      return { gain, connect: (to: unknown) => to };
    }
    createOscillator() {
      const frequency = { value: 0 };
      return {
        frequency,
        connect: (to: unknown) => to,
        start: () => heard.push(frequency.value),
        stop() {},
      };
    }
    resume() {
      return new Promise<void>((resolve) => {
        waiting.push(() => {
          this.state = "running";
          resolve();
        });
      });
    }
    async close() {
      this.state = "closed";
    }
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  return { heard, contexts, letGo: () => act(async () => waiting.splice(0).forEach((go) => go())) };
}

async function mountApp() {
  const container = document.createElement("div");
  container.style.height = "800px";
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(App)));
  await deckReady(container);
  return container;
}

const deckReady = (el: HTMLElement) =>
  expect
    .poll(() => el.querySelector(".docwalk-statusbar")?.textContent, { timeout: 30_000 })
    .toMatch(/4 (slides|slayt)/);
const slideNumber = (el: HTMLElement) =>
  el.querySelector(".docwalk-preview-count strong")?.textContent?.split(" / ")[0];
const presentButton = (el: HTMLElement) => el.querySelector<HTMLElement>(".docwalk-present")!;

async function press(el: HTMLElement, key: string, lands: string) {
  await userEvent.keyboard(`{${key}}`);
  await expect.poll(() => slideNumber(el)).toBe(lands);
}

const hz = (index: number) => expect.closeTo(toneHz(index, 4), 3);

describe("while presenting", () => {
  test("off by default: nothing plays and no audio is opened", async () => {
    const audio = stubAudio();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await press(el, "ArrowRight", "2");
    expect(audio.contexts).toHaveLength(0);
  });

  test("each change plays the pitch of the slide it lands on, a jump once", async () => {
    setSlideTone(true);
    const audio = stubAudio();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    // The presenter pressed Present; the slide has not moved.
    expect(audio.heard).toEqual([]);
    await press(el, "ArrowRight", "2");
    await press(el, "End", "4");
    await press(el, "PageUp", "3");
    expect(audio.heard).toEqual([hz(1), hz(3), hz(2)]);
    expect(audio.contexts).toHaveLength(1);
  });

  test("a key at the end of the deck, where nothing moves, is silent", async () => {
    setSlideTone(true);
    const audio = stubAudio();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await press(el, "End", "4");
    await press(el, "ArrowRight", "4");
    expect(audio.heard).toEqual([hz(3)]);
  });

  test("a rebuild that returns to the same slide is silent", async () => {
    // A rebuilt deck starts on its first slide and is put back on the presenter's. Tones for
    // that would tell a blind presenter that the talk jumped.
    setSlideTone(true);
    const audio = stubAudio();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await press(el, "ArrowRight", "2");
    await press(el, "ArrowRight", "3");
    const before = el.querySelector(".reveal");
    act(() => chooseLocale("tr"));
    await expect.poll(() => el.querySelector(".reveal")).not.toBe(before);
    await deckReady(el);
    await expect.poll(() => slideNumber(el)).toBe("3");
    expect(audio.heard).toEqual([hz(1), hz(2)]);
    await press(el, "ArrowRight", "4");
    expect(audio.heard).toEqual([hz(1), hz(2), hz(3)]);
  });

  test("the editor preview is silent, and leaving the talk closes the audio", async () => {
    setSlideTone(true);
    const audio = stubAudio();
    const el = await mountApp();
    el.querySelector<HTMLElement>(".reveal")!.focus();
    await press(el, "ArrowRight", "2");
    expect(audio.contexts).toHaveLength(0);
    await userEvent.click(presentButton(el));
    await press(el, "ArrowRight", "3");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => audio.contexts[0]?.state).toBe("closed");
    el.querySelector<HTMLElement>(".reveal")!.focus();
    await press(el, "ArrowLeft", "2");
    expect(audio.heard).toEqual([hz(2)]);
  });

  test("changes made while the audio wakes up sound once, for the slide on show", async () => {
    // Opening the sound card took 200 ms here; two quick steps must not play as a chord.
    setSlideTone(true);
    const audio = stubAudio({ state: "suspended" });
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    // The clock stands still, so a slow test machine cannot make a tone late.
    vi.spyOn(performance, "now").mockReturnValue(5_000);
    await press(el, "ArrowRight", "2");
    await press(el, "ArrowRight", "3");
    await audio.letGo();
    expect(audio.heard).toEqual([hz(2)]);
  });

  test("a tone the browser holds back is dropped, not played late", async () => {
    setSlideTone(true);
    const audio = stubAudio({ state: "suspended" });
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await press(el, "ArrowRight", "2");
    await new Promise((resolve) => setTimeout(resolve, 1_050));
    await audio.letGo();
    expect(audio.heard).toEqual([]);
    await press(el, "ArrowRight", "3");
    expect(audio.heard).toEqual([hz(2)]);
  });

  test("a browser without Web Audio presents as before", async () => {
    setSlideTone(true);
    vi.stubGlobal("AudioContext", undefined);
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await press(el, "ArrowRight", "2");
    await press(el, "ArrowRight", "3");
    expect(document.querySelector(".docwalk-app")?.getAttribute("data-view")).toBe("present");
  });
});

describe("while the map is presented (decision 257)", () => {
  // Four frames on the map and three slides: a pitch that follows the deck would not match.
  const MAP_DOC =
    "# Tone checks\n\n## First point\n\nAlpha.\n\n### Detail\n\nDeep.\n\n## Second point\n\nBeta.\n";

  /** The app on its map view, once a frame is current. */
  async function mountMap() {
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ markdown: MAP_DOC, source: { kind: "paste" } }),
    );
    history.replaceState(null, "", "?view=map");
    const container = document.createElement("div");
    container.style.height = "800px";
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(h(App)));
    await onFrame(container, "tone-checks");
    return container;
  }
  const onFrame = (el: HTMLElement, id: string) =>
    expect
      .poll(
        () =>
          el.querySelector('[data-map-frame][aria-current="true"]')?.getAttribute("data-map-frame"),
        { timeout: 30_000 },
      )
      .toBe(id);
  const presentMapButton = (el: HTMLElement) =>
    el.querySelector<HTMLElement>(".docwalk-map-present")!;
  async function walk(el: HTMLElement, key: string, lands: string) {
    await userEvent.keyboard(`{${key}}`);
    await onFrame(el, lands);
  }

  test("each new frame plays the pitch of its place among the frames", async () => {
    setSlideTone(true);
    const audio = stubAudio();
    const el = await mountMap();
    await userEvent.click(presentMapButton(el));
    await expect.poll(() => audio.contexts.length).toBe(1);
    // The presenter pressed the button; the map has not moved.
    expect(audio.heard).toEqual([]);
    await walk(el, "ArrowRight", "first-point");
    await walk(el, "ArrowRight", "detail");
    await walk(el, "End", "second-point");
    // The last frame stays: nothing moved, nothing sounds.
    await walk(el, "ArrowRight", "second-point");
    await walk(el, "Home", "tone-checks");
    expect(audio.heard).toEqual([hz(1), hz(2), hz(3), hz(0)]);
    expect(audio.contexts).toHaveLength(1);
  });

  test("the map that is not presented is silent, and leaving closes the audio", async () => {
    setSlideTone(true);
    const audio = stubAudio();
    const el = await mountMap();
    el.querySelector<HTMLElement>(".docwalk-map-pane")!.focus();
    await walk(el, "ArrowRight", "first-point");
    expect(audio.contexts).toHaveLength(0);
    await userEvent.click(presentMapButton(el));
    await walk(el, "ArrowRight", "detail");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => audio.contexts[0]?.state).toBe("closed");
    el.querySelector<HTMLElement>(".docwalk-map-pane")!.focus();
    await walk(el, "ArrowRight", "second-point");
    expect(audio.heard).toEqual([hz(2)]);
  });

  test("a rebuild that keeps the frame is silent", async () => {
    setSlideTone(true);
    const audio = stubAudio();
    const el = await mountMap();
    await userEvent.click(presentMapButton(el));
    await walk(el, "ArrowRight", "first-point");
    const before = el.querySelector("[data-map-frame]");
    act(() => chooseLocale("tr"));
    await expect.poll(() => el.querySelector("[data-map-frame]")).not.toBe(before);
    await onFrame(el, "first-point");
    el.querySelector<HTMLElement>(".docwalk-map-pane")!.focus();
    await walk(el, "ArrowRight", "detail");
    expect(audio.heard).toEqual([hz(1), hz(2)]);
  });

  test("with the switch off no audio is opened", async () => {
    const audio = stubAudio();
    const el = await mountMap();
    await userEvent.click(presentMapButton(el));
    await walk(el, "ArrowRight", "first-point");
    expect(audio.contexts).toHaveLength(0);
  });
});

describe("the switch", () => {
  test("is in More actions, off, and this browser keeps it", async () => {
    stubAudio();
    const el = await mountApp();
    const item = async () => {
      await userEvent.click(el.querySelector<HTMLElement>('[aria-label="More actions"]')!);
      return [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find(
        (i) => i.textContent === "Play a tone on each slide change",
      )!;
    };
    const off = await item();
    expect(off.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(off);
    expect(localStorage.getItem("docwalk.slideTone")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect((await item()).getAttribute("aria-checked")).toBe("true");
  });

  test("is in the palette while presenting", async () => {
    const audio = stubAudio();
    const el = await mountApp();
    await userEvent.click(presentButton(el));
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Slide tone: on{Enter}");
    await expect.poll(() => localStorage.getItem("docwalk.slideTone")).toBe("true");
    await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull();
    await press(el, "ArrowRight", "2");
    expect(audio.heard).toEqual([hz(1)]);
  });
});
