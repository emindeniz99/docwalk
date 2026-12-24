import { act, createElement as h, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { emitFocus } from "../deck/focusEvents";
import type { Notice } from "../shell/useDocument";
import { RecordPart } from "./RecordPart";
import { canRecord } from "./support";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Recording a walkthrough (decision 219), with the browser's capture faked: this
 * headless browser has no tab to capture and no prompt to answer. The tracks are
 * real ones (a canvas and an oscillator) and the MediaRecorder is the browser's.
 * e2e/record.spec.ts records the real tab and plays the file.
 *
 * What matters here is what the presenter was promised: nothing but this tab's
 * deck is recorded, a problem is said before the talk and not after it, and the
 * tab and the microphone are let go of whichever way it ends.
 */

let root: Root | null = null;
let restricted: Element[] = [];
let tab: MediaStreamTrack;
let microphone: MediaStreamTrack;
let audio: AudioContext;
let notices: (Notice | null)[] = [];
let saved: string[] = [];
let setPresenting: (on: boolean) => void = () => {};
/** The palette's way to stop, while a recording runs. */
let stopRecording: (() => void) | null = null;
/** Keeps the tab's pictures coming, as a real capture does. */
let painting: ReturnType<typeof setInterval> | undefined;

/** A tab track as Chromium makes one: it can be restricted when it is this very tab. */
function tabTrack({ own = true } = {}): MediaStreamTrack {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext("2d")!;
  painting = setInterval(() => context.fillRect(0, 0, 320, 180), 50);
  const [track] = canvas.captureStream(30).getVideoTracks();
  return Object.assign(track!, {
    restrictTo: async (target: { element: Element }) => {
      if (!own) throw new DOMException("Invalid target.", "NotAllowedError");
      restricted.push(target.element);
    },
  });
}

/** Somebody talking, as far as a recorder can tell. */
function voice(): MediaStream {
  const out = audio.createMediaStreamDestination();
  const sound = audio.createOscillator();
  sound.connect(out);
  sound.start();
  [microphone] = out.stream.getAudioTracks() as [MediaStreamTrack];
  return out.stream;
}

const media = () => ({
  tab: vi.spyOn(navigator.mediaDevices, "getDisplayMedia").mockImplementation(async () => {
    tab = tabTrack();
    return new MediaStream([tab]);
  }),
  microphone: vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockImplementation(async () => voice()),
});
let ask: ReturnType<typeof media>;

function Harness() {
  const [presenting, present] = useState(false);
  const [isOpen, setOpen] = useState(true);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPresenting = present;
  }, []);
  return h(
    "div",
    null,
    h("span", { ref: setSlot }),
    h(
      "div",
      { className: "docwalk-deck", style: { width: 320, height: 180 } },
      h("div", { className: "reveal", tabIndex: 0 }),
    ),
    h(RecordPart, {
      isOpen,
      onOpenChange: setOpen,
      stage: () => document.querySelector(".docwalk-deck"),
      slot,
      title: "Ledger redesign",
      present: async () => present(true),
      presenting,
      setNotice: (notice: Notice | null) => void notices.push(notice),
      onRecording: (stop: (() => void) | null) => void (stopRecording = stop),
    }),
  );
}

beforeEach(async () => {
  restricted = [];
  notices = [];
  saved = [];
  stopRecording = null;
  audio = new AudioContext();
  vi.stubGlobal(
    "RestrictionTarget",
    Object.assign(() => {}, { fromElement: async (element: Element) => ({ element }) }),
  );
  ask = media();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(h(Harness)));
});

afterEach(async () => {
  clearInterval(painting);
  await act(async () => root?.unmount());
  root = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  await audio.close();
});

const button = (name: string) => page.getByRole("button", { name });
const press = (name: string) => act(async () => userEvent.click(button(name)));

/** What the dialog says went wrong. */
const said = (text: RegExp) =>
  expect.element(page.getByRole("alert").filter({ hasText: text })).toBeVisible();

async function ready() {
  await press("Continue");
  await expect.element(button("Start recording")).toBeVisible();
}
async function recording() {
  await ready();
  await press("Start recording");
  await expect.element(button("Stop recording")).toBeVisible();
  // Encoders take a moment: a recording of a few frames is an empty file.
  await new Promise((resolve) => setTimeout(resolve, 700));
}
/** Waits for `check`. Each look is an `act` of its own: React holds updates back until one ends. */
const settled = (check: () => void) =>
  vi.waitFor(async () => {
    await act(async () => {});
    check();
  }, 5000);

describe("before the talk", () => {
  test("only this tab's deck is captured, and the prompt puts this tab first", async () => {
    await ready();
    expect(restricted).toEqual([document.querySelector(".docwalk-deck")]);
    const [options] = ask.tab.mock.calls[0] as [Record<string, unknown>];
    // The room's sound and the system's are not the walkthrough; the voice comes from the microphone.
    // No button to share another tab instead during the talk: that track would not be restricted.
    expect(options).toMatchObject({
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
      surfaceSwitching: "exclude",
    });
  });

  test("another tab is refused before the microphone is even asked for", async () => {
    ask.tab.mockImplementation(async () => {
      tab = tabTrack({ own: false });
      return new MediaStream([tab]);
    });
    await press("Continue");
    await said(/That was not this tab/);
    expect(tab.readyState).toBe("ended");
    expect(ask.microphone).not.toHaveBeenCalled();
    // The way on is the same button, so a second try needs no new menu trip.
    await expect.element(button("Continue")).toBeEnabled();
  });

  test("a window or a screen, which cannot be restricted, is refused the same way", async () => {
    ask.tab.mockImplementation(async () => {
      tab = tabTrack();
      Object.assign(tab, { restrictTo: undefined });
      return new MediaStream([tab]);
    });
    await press("Continue");
    await said(/That was not this tab/);
    expect(tab.readyState).toBe("ended");
  });

  test.for([
    ["NotAllowedError", "Permission denied", /The microphone is blocked for this page/],
    // Chrome's own words when macOS blocks it: the site settings alone would not help.
    ["NotAllowedError", "Permission denied by system", /computer's system settings/],
    ["NotFoundError", "Requested device not found", /docwalk found no microphone/],
  ] as const)(
    "a microphone problem (%s: %s) is said before the talk, and the tab is let go",
    async ([name, message, text]) => {
      // Recording on without a voice would show only when a colleague plays the file.
      ask.microphone.mockRejectedValue(new DOMException(message, name));
      await press("Continue");
      await said(text);
      expect(tab.readyState).toBe("ended");
      await expect.element(button("Start recording")).not.toBeInTheDocument();
    },
  );

  test("a refused tab prompt says so and leaves the way on", async () => {
    ask.tab.mockRejectedValue(new DOMException("no", "NotAllowedError"));
    await press("Continue");
    await said(/not allowed to record/);
    await expect.element(button("Continue")).toBeEnabled();
  });

  test("Cancel after the prompts lets go of the tab and the microphone", async () => {
    await ready();
    await press("Cancel");
    expect([tab.readyState, microphone.readyState]).toEqual(["ended", "ended"]);
  });

  test("a prompt answered after the dialog closed leaves nothing on", async () => {
    let answer: (stream: MediaStream) => void = () => {};
    ask.microphone.mockImplementation(
      () => new Promise<MediaStream>((resolve) => (answer = resolve)),
    );
    await press("Continue");
    await settled(() => expect(ask.microphone).toHaveBeenCalled());
    await press("Cancel");
    await act(async () => answer(voice()));
    await settled(() => expect(microphone.readyState).toBe("ended"));
    expect(tab.readyState).toBe("ended");
  });

  test("Cancel lets go of the tab at once, also while the microphone's prompt goes unanswered", async () => {
    // The browser keeps that prompt up for as long as nobody answers it.
    ask.microphone.mockImplementation(() => new Promise<MediaStream>(() => {}));
    await press("Continue");
    await settled(() => expect(ask.microphone).toHaveBeenCalled());
    await press("Cancel");
    expect(tab.readyState).toBe("ended");
  });

  test("Stop sharing while the microphone is asked for is said, not recorded as a talk without a picture", async () => {
    ask.microphone.mockImplementation(async () => {
      tab.stop();
      return voice();
    });
    await press("Continue");
    await said(/not allowed to record/);
    expect(microphone.readyState).toBe("ended");
    await expect.element(button("Start recording")).not.toBeInTheDocument();
  });

  test("a capture that ends between Start and the first picture is said, and no recorder is left running", async () => {
    // The dialog is closed by then: without a notice the presenter talks on, unrecorded.
    const started = vi.spyOn(MediaRecorder.prototype, "start");
    await ready();
    // A stage of another shape than the picture, so the start waits for a new one.
    document.querySelector<HTMLElement>(".docwalk-deck")!.style.cssText = "width:90px;height:300px";
    await press("Start recording");
    await act(async () => tab.dispatchEvent(new Event("ended")));
    expect(notices.at(-1)).toMatchObject({ tone: "error" });
    expect([tab.readyState, microphone.readyState]).toEqual(["ended", "ended"]);
    await new Promise((resolve) => setTimeout(resolve, 2300));
    expect(started).not.toHaveBeenCalled();
  });
});

describe("during and after the talk", () => {
  test("Stop saves one file named after the document and lets go of everything", async () => {
    await recording();
    await expect.element(page.getByText("0:00")).toBeInTheDocument();
    await press("Stop recording");
    await settled(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatch(/^ledger-redesign\.(mp4|webm)$/);
    expect([tab.readyState, microphone.readyState]).toEqual(["ended", "ended"]);
    expect(notices.at(-1)).toMatchObject({
      message: `Recording saved: ${saved[0]}`,
      tone: "info",
    });
    // The presenter goes on with the keys: focus is on the deck, not lost with the button.
    expect(document.activeElement).toBe(document.querySelector(".reveal"));
    expect(stopRecording).toBeNull();
  });

  test("the file can be downloaded again, since docwalk cannot see that a download failed", async () => {
    await recording();
    await press("Stop recording");
    await settled(() => expect(saved).toHaveLength(1));
    notices.at(-1)?.action?.run();
    expect(saved).toEqual([saved[0], saved[0]]);
  });

  test("a recorder that gives up says so, with the talk so far", async () => {
    // Otherwise "Recording saved" is all the presenter sees, in the middle of the talk.
    const recorders: MediaRecorder[] = [];
    const start = MediaRecorder.prototype.start;
    vi.spyOn(MediaRecorder.prototype, "start").mockImplementation(function (
      this: MediaRecorder,
      slice,
    ) {
      recorders.push(this);
      start.call(this, slice);
    });
    await recording();
    await act(async () => recorders[0]!.stop());
    await settled(() => expect(saved).toHaveLength(1));
    expect(notices.at(-1)?.message).toContain("The browser stopped the recording");
  });

  test("a focus view that was open before the first picture is in it", async () => {
    await ready();
    const view = document.createElement("div");
    view.className = "docwalk-focus";
    document.body.append(view);
    await press("Start recording");
    await expect.element(button("Stop recording")).toBeVisible();
    await settled(() => expect(restricted.at(-1)).toBe(view));
  });

  test("the recorder stops before its tracks, or the end of the talk can be missing", async () => {
    // Chromium gave an empty file for a short talk whose microphone was stopped first.
    const atStop: string[] = [];
    const stop = MediaRecorder.prototype.stop;
    vi.spyOn(MediaRecorder.prototype, "stop").mockImplementation(function (this: MediaRecorder) {
      this.addEventListener("stop", () => atStop.push(tab.readyState, microphone.readyState));
      stop.call(this);
    });
    await recording();
    await press("Stop recording");
    await settled(() => expect(saved).toHaveLength(1));
    expect(atStop).toEqual(["live", "live"]);
    expect([tab.readyState, microphone.readyState]).toEqual(["ended", "ended"]);
  });

  test("the recorder writes the file as the talk goes, not in one piece at the end", async () => {
    // Chrome writes an MP4 out at key frames only, and a player seeks to them. At its default a
    // talk of still slides had none for 68 s.
    const options: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "MediaRecorder",
      class extends MediaRecorder {
        constructor(stream: MediaStream, given: MediaRecorderOptions) {
          super(stream, given);
          options.push({ ...given });
        }
      },
    );
    await recording();
    expect(options).toHaveLength(1);
    expect(options[0]!["videoKeyFrameIntervalDuration"]).toBeLessThanOrEqual(10_000);
  });

  test("a picture that the browser will not move is said while the presenter can still act", async () => {
    // The voice goes on, so nothing else tells them that the file shows the old slide.
    await recording();
    const view = document.createElement("div");
    view.className = "docwalk-focus";
    document.body.append(view);
    const refused = () => Promise.reject(new DOMException("Invalid target."));
    Object.assign(tab, { restrictTo: refused });
    emitFocus({ kind: "open", slide: "summary/1", block: "code", n: 1 });
    await settled(() =>
      expect(notices.at(-1)).toMatchObject({
        message: expect.stringContaining("stands still"),
        tone: "error",
      }),
    );
  });

  test("leaving the presentation ends the recording and saves it", async () => {
    // Exit and Escape: what follows the talk (the editor, the mail behind it) is not part of it.
    await recording();
    await act(async () => setPresenting(false));
    await settled(() => expect(saved).toHaveLength(1));
    expect(microphone.readyState).toBe("ended");
  });

  test("the palette's stop does the same", async () => {
    await recording();
    await act(async () => stopRecording?.());
    await settled(() => expect(saved).toHaveLength(1));
  });

  test.for([
    ["the browser's Stop sharing", () => tab, "Recording saved"],
    ["a microphone that goes away", () => microphone, "The microphone stopped"],
  ] as const)("%s keeps the talk so far", async ([, track, text]) => {
    await recording();
    // A track that ends by itself fires `ended`; one the page stops does not.
    await act(async () => track().dispatchEvent(new Event("ended")));
    await settled(() => expect(saved).toHaveLength(1));
    expect(notices.at(-1)?.message).toContain(text);
    expect([tab.readyState, microphone.readyState]).toEqual(["ended", "ended"]);
  });

  test("the picture follows a focus view, which opens outside the deck, and comes back", async () => {
    await recording();
    const view = document.createElement("div");
    view.className = "docwalk-focus";
    document.body.append(view);
    emitFocus({ kind: "open", slide: "summary/1", block: "code", n: 1 });
    await settled(() => expect(restricted.at(-1)).toBe(view));
    emitFocus({ kind: "close" });
    await settled(() => expect(restricted.at(-1)).toBe(document.querySelector(".docwalk-deck")));
  });

  test("closing the tab asks first, but only while there is something to lose", async () => {
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    await recording();
    expect(leave()).toBe(true);
    await press("Stop recording");
    await settled(() => expect(leave()).toBe(false));
    expect(saved).toHaveLength(1);
  });
});

test("a browser without Element Capture is not offered the recording", () => {
  // There the capture would show every notice (Firefox, Safari, phones).
  expect(canRecord()).toBe(true);
  vi.stubGlobal("RestrictionTarget", undefined);
  expect(canRecord()).toBe(false);
});
