import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * Recording a walkthrough (decision 219), with the browser's real capture: a
 * full Chromium that answers its own prompts (`--auto-accept-this-tab-capture`)
 * and a fake microphone that beeps. The headless shell the other tests use
 * refuses to restrict a capture to an element. The recorded file is played back
 * and its pictures compared with the presenter's screen, because the promise is
 * about what a colleague sees and hears.
 *
 * Firefox and WebKit have no Element Capture, so there the action must be
 * absent; the recorder's own logic runs on Firefox with a stand-in for the capture.
 */

const DOC = `# Walkthrough

## First point

${"Alpha words that fill the first slide from edge to edge. ".repeat(9)}

## Second point

- short

## Third point

\`\`\`ts
${Array.from({ length: 9 }, (_, i) => `const line${i} = "${"x".repeat(40)}";`).join("\n")}
\`\`\`
`;

/** The headers a deployed page gets, so the test runs under the real permissions and content policy. */
async function deployedHeaders(): Promise<Record<string, string>> {
  const file = await readFile(join(import.meta.dirname, "../public/_headers"), "utf8");
  return Object.fromEntries(
    file
      .split("\n")
      .slice(1)
      .filter((line) => line.includes(": "))
      .map((line) => [
        line.trim().slice(0, line.trim().indexOf(": ")),
        line.slice(line.indexOf(": ") + 2),
      ]),
  );
}

async function openRecorder(browser: Browser, baseURL: string | undefined): Promise<Page> {
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    viewport: { width: 1280, height: 720 },
    permissions: ["microphone"],
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const headers = await deployedHeaders();
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
    },
  );
  return page;
}

const launch = { ignoreDefaultArgs: ["--mute-audio"] };
const FAKE_MICROPHONE = "--use-fake-device-for-media-stream";

async function startRecording(page: Page, whenReady = async () => {}) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Record a walkthrough" }).click();
  const dialog = page.getByRole("dialog", { name: "Record a walkthrough" });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("button", { name: "Start recording" })).toBeFocused();
  await whenReady();
  await dialog.getByRole("button", { name: "Start recording" }).click();
  await expect(page.locator(".docwalk-record-mark")).toContainText("Recording");
}

/** The bar hides when idle (decision 75); a mouse that moves brings it back. */
async function showBar(page: Page) {
  await page.mouse.move(400, 300);
  await page.mouse.move(420, 310);
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-chrome", "shown");
}

/** The current slide's words, once the slide has stopped moving. */
async function onSlide(page: Page, title: string) {
  await expect(page.locator(".reveal .slides > section.present h2")).toHaveText(title);
  await page.waitForTimeout(1200);
}

/** A picture as 64x36 grey values, so a comparison sees the layout and not the encoder. */
type Thumb = number[];
const distance = (a: Thumb, b: Thumb) =>
  a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;

interface Played {
  width: number;
  height: number;
  seconds: number;
  frames: Thumb[];
  /** When each of them is in the file, in seconds. */
  shownAt: number[];
  /** Vermilion pixels in the lower half of each frame, above the progress bar: the pen's marks. */
  ink: number[];
  /** The loudest sample, and how long the sound is. */
  peak: number;
  heard: number;
}

/** Plays a recording in a page of its own and looks at it at `times`; reads `screens` the same way. */
async function play(page: Page, file: Buffer, type: string, times: number[], screens: Buffer[]) {
  const viewer = await page.context().newPage();
  const result = await viewer.evaluate(
    async ({ video, type: mime, at, shots }) => {
      const thumb = (source: CanvasImageSource) => {
        const canvas = new OffscreenCanvas(64, 36);
        const context = canvas.getContext("2d")!;
        context.imageSmoothingQuality = "high";
        context.drawImage(source, 0, 0, 64, 36);
        const { data } = context.getImageData(0, 0, 64, 36);
        return Array.from({ length: 64 * 36 }, (_, i) => data[4 * i]!);
      };
      const bytes = Uint8Array.from(atob(video), (c) => c.charCodeAt(0));
      const element = document.createElement("video");
      element.muted = true;
      // `seeked` can come before the new picture is on show, and `drawImage` then gives the one
      // before it (5 of 600 seeks here, and once in CI). So each step waits for its picture too.
      const nextPicture = () =>
        new Promise<number>((resolve) =>
          element.requestVideoFrameCallback((_now, { mediaTime }) => resolve(mediaTime)),
        );
      const failed = new Promise<never>((_resolve, reject) => {
        element.onerror = () => reject(new Error(element.error?.message));
      });
      const loaded = nextPicture();
      element.src = URL.createObjectURL(new Blob([bytes], { type: mime }));
      await Promise.race([loaded, failed]);
      const frames: number[][] = [];
      const shownAt: number[] = [];
      const ink: number[] = [];
      const inkOf = (source: HTMLVideoElement) => {
        const [w, h] = [source.videoWidth, source.videoHeight];
        const context = new OffscreenCanvas(w, h).getContext("2d")!;
        context.drawImage(source, 0, 0);
        const { data } = context.getImageData(0, h / 2, w, h / 3);
        let n = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i]! - data[i + 2]! > 100) n++;
        return n;
      };
      for (const second of at) {
        const picture = nextPicture();
        const seeked = new Promise((resolve) => (element.onseeked = resolve));
        element.currentTime = second;
        await seeked;
        shownAt.push(await picture);
        frames.push(thumb(element));
        ink.push(inkOf(element));
      }
      const sound = await new OfflineAudioContext(1, 48_000, 48_000).decodeAudioData(bytes.buffer);
      const samples = sound.getChannelData(0);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      const pictures: number[][] = [];
      for (const shot of shots) {
        const image = new Image();
        image.src = `data:image/png;base64,${shot}`;
        await image.decode();
        pictures.push(thumb(image));
      }
      return {
        played: {
          width: element.videoWidth,
          height: element.videoHeight,
          seconds: element.duration,
          frames,
          shownAt,
          ink,
          peak,
          heard: sound.duration,
        },
        pictures,
      };
    },
    {
      video: file.toString("base64"),
      type,
      at: times,
      shots: screens.map((shot) => shot.toString("base64")),
    },
  );
  await viewer.close();
  return result satisfies { played: Played; pictures: Thumb[] };
}

test("the file plays, with the voice, the slides in turn and a focus view, and nothing laid over them", async ({
  playwright,
  browserName,
  baseURL,
}, info) => {
  test.skip(browserName !== "chromium", "only Chromium has Element Capture");
  const path = process.env["DOCWALK_CHROMIUM_FULL_PATH"];
  const browser = await playwright.chromium.launch({
    ...launch,
    ...(path ? { executablePath: path } : { channel: "chromium" }),
    args: [FAKE_MICROPHONE, "--auto-accept-this-tab-capture"],
  });
  try {
    const page = await openRecorder(browser, baseURL);
    await ready(page, docLink(DOC));
    await page.locator(".docwalk-outline-item", { hasText: "First point" }).click();
    await startRecording(page);
    const began = Date.now();
    const seen: { at: number; screen: Buffer }[] = [];
    /** What the presenter sees of the stage now, and when that is in the recording. */
    const look = async () => {
      const at = (Date.now() - began) / 1000;
      const screen = await page.screenshot();
      await page.waitForTimeout(700);
      seen.push({ at, screen });
    };
    // The bar and the mark stay up only on the presenter's screen; out of the comparison, too.
    await page.addStyleTag({
      content: ".docwalk-preview-head, .docwalk-record-mark { opacity: 0 !important }",
    });

    await onSlide(page, "First point");
    await look();
    // The stage changes size when full screen ends or the card frame's bar hides. An H.264 file
    // whose pictures change size stops playing there.
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.waitForTimeout(500);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.keyboard.press("ArrowRight");
    await onSlide(page, "Second point");
    await look();
    // A mark, drawn while the recording runs.
    await page.keyboard.press("p");
    await page.mouse.move(300, 450);
    await page.mouse.down();
    await page.mouse.move(900, 520, { steps: 12 });
    await page.mouse.up();
    await page.keyboard.press("Escape");
    // What a notice, the palette or a dialog does: something drawn over the whole stage.
    await page.evaluate(() => {
      const cover = document.createElement("div");
      cover.id = "cover";
      cover.style.cssText = "position:fixed;inset:0;background:#000;z-index:2000";
      document.querySelector(".docwalk-banners")!.append(cover);
    });
    await page.waitForTimeout(1200);
    await look();
    await page.evaluate(() => document.querySelector("#cover")!.remove());
    await page.keyboard.press("ArrowRight");
    await onSlide(page, "Third point");
    await page.locator(".reveal section.present pre").click();
    await expect(page.locator(".docwalk-focus")).toBeVisible();
    await page.waitForTimeout(1200);
    await look();
    await page.keyboard.press("Escape");
    await onSlide(page, "Third point");
    await look();

    const saving = page.waitForEvent("download");
    await showBar(page);
    await page.getByRole("button", { name: "Stop recording" }).click();
    const download = await saving;
    expect(download.suggestedFilename()).toMatch(/^walkthrough\.(mp4|webm)$/);
    await expect(page.locator(".docwalk-notice")).toContainText("Recording saved");
    // Beside the traces, so CI uploads the file when the test fails.
    const kept = info.outputPath(download.suggestedFilename());
    await download.saveAs(kept);
    const file = await readFile(kept);

    const { played, pictures } = await play(
      page,
      file,
      download.suggestedFilename().endsWith("mp4") ? "video/mp4" : "video/webm",
      [0.01, ...seen.map(({ at }) => at + 0.3)],
      seen.map(({ screen }) => screen),
    );
    expect([played.width, played.height]).toEqual([1920, 1080]);
    // As long as the talk, picture and voice.
    const talk = seen.at(-1)!.at + 0.7;
    expect(played.seconds).toBeGreaterThan(talk);
    expect(played.heard).toBeGreaterThan(talk);
    // Firefox and Safari's engine take the length from the file's own header and seek no further.
    if (download.suggestedFilename().endsWith("mp4"))
      for (const box of ["mvhd", "mdhd"]) {
        const at = file.indexOf(box) + 4;
        expect(file[at], "Chrome writes 64-bit times").toBe(1);
        const length = Number(file.readBigUInt64BE(at + 24)) / file.readUInt32BE(at + 20);
        expect(Math.abs(length - played.heard), `${box} says ${length} s`).toBeLessThan(0.5);
      }
    expect(played.peak, "the microphone's beeps are in the file").toBeGreaterThan(0.01);

    /** Which of the presenter's screens a picture in the file is, with the black one left out. */
    const closest = (frame: Thumb) => {
      const far = pictures.map((screen) => distance(frame, screen));
      const nearest = far.indexOf(Math.min(...far));
      expect(far[nearest], "it is that screen, not merely the least different one").toBeLessThan(7);
      return nearest;
    };
    // The file opens on the slide, not on the editor's preview the capture saw a moment before.
    const [opening, first, second, covered, focus, third] = played.frames as [
      Thumb,
      Thumb,
      Thumb,
      Thumb,
      Thumb,
      Thumb,
    ];
    expect(
      [opening, first, second, focus, third].map(closest),
      `pictures from ${played.shownAt.join(", ")} s`,
    ).toEqual([0, 0, 1, 3, 4]);
    // The presenter's screen was black; the file still shows the slide, and the mark on it.
    expect(distance(pictures[2]!, covered)).toBeGreaterThan(100);
    expect(distance(covered, second)).toBeLessThan(7);
    expect(played.ink[2]).toBe(0);
    expect(played.ink[3]).toBeGreaterThan(500);
  } finally {
    await browser.close();
  }
});

test("another tab picked in the browser's prompt is never recorded", async ({
  playwright,
  browserName,
  baseURL,
}) => {
  test.skip(browserName !== "chromium", "only Chromium has Element Capture");
  const path = process.env["DOCWALK_CHROMIUM_FULL_PATH"];
  const browser = await playwright.chromium.launch({
    ...launch,
    ...(path ? { executablePath: path } : { channel: "chromium" }),
    args: [FAKE_MICROPHONE, "--auto-select-tab-capture-source-by-title=Private mail"],
  });
  try {
    const page = await openRecorder(browser, baseURL);
    const other = await page.context().newPage();
    await other.setContent("<title>Private mail</title><p>Not for the walkthrough</p>");
    // The flag picks a tab in the ordinary prompt only, not in the one that offers this tab first.
    await page.addInitScript(() => {
      const real = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
      const seen: MediaStreamTrack[] = [];
      Object.assign(window, { captured: seen });
      navigator.mediaDevices.getDisplayMedia = async (options) => {
        const stream = await real({ ...options, preferCurrentTab: false } as typeof options);
        seen.push(...stream.getTracks());
        return stream;
      };
    });
    await page.bringToFront();
    await ready(page, docLink(DOC));
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Record a walkthrough" }).click();
    const dialog = page.getByRole("dialog", { name: "Record a walkthrough" });
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.getByRole("alert")).toContainText("That was not this tab");
    const states = await page.evaluate(() =>
      (window as unknown as { captured: MediaStreamTrack[] }).captured.map((t) => t.readyState),
    );
    expect(states).toEqual(["ended"]);
  } finally {
    await browser.close();
  }
});

test("a browser that cannot keep notices out of the picture does not offer to record", async ({
  page,
  browserName,
}) => {
  // Chromium's own answer to this is the real recording above.
  if (browserName === "chromium")
    await page.addInitScript(() => Reflect.deleteProperty(window, "RestrictionTarget"));
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Open presenter view" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Record a walkthrough" })).toHaveCount(0);
});

/** A capture and a microphone made in the page, for the engines and tests that have no real one. */
async function standInCapture(page: Page) {
  await page.addInitScript(() => {
    const shown: string[] = [];
    Object.assign(window, {
      shown,
      RestrictionTarget: Object.assign(() => {}, {
        fromElement: async (element: Element) => element,
      }),
    });
    const tab = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext("2d")!;
      let n = 0;
      setInterval(() => {
        context.fillStyle = n++ % 2 ? "#fff" : "#000";
        context.fillRect(0, 0, 640, 360);
      }, 100);
      const stream = canvas.captureStream(30);
      Object.assign(stream.getVideoTracks()[0]!, {
        restrictTo: async (element: Element) => void shown.push(element.className),
      });
      return stream;
    };
    const voice = async () => {
      const audio = new AudioContext();
      const out = audio.createMediaStreamDestination();
      const sound = audio.createOscillator();
      sound.connect(out);
      sound.start();
      return out.stream;
    };
    const devices = navigator.mediaDevices ?? {};
    Object.defineProperty(devices, "getDisplayMedia", { value: tab });
    Object.defineProperty(devices, "getUserMedia", { value: voice });
    if (!navigator.mediaDevices)
      Object.defineProperty(navigator, "mediaDevices", { value: devices });
  });
}

test("the recorder runs on this engine once its capture is stood in for", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "Playwright's WebKit has no MediaRecorder to run");
  // Nobody reaches this on Firefox today. It keeps the flow, the canvas and the choice
  // of file type honest for the day it ships Element Capture.
  await standInCapture(page);
  const accessible = async () => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations.filter(({ impact }) => impact === "serious" || impact === "critical"),
    ).toEqual([]);
  };
  await ready(page, docLink(DOC));
  await startRecording(page, accessible);
  await accessible();
  // Focus is on the deck, so the talk can go on with the keys.
  await page.keyboard.press("ArrowRight");
  await onSlide(page, "First point");
  await page.waitForTimeout(1000);
  const saving = page.waitForEvent("download");
  // Leaving the presentation is an end of the recording too.
  await showBar(page);
  await page.getByRole("button", { name: /^Exit/ }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toMatch(/^walkthrough\.(mp4|webm)$/);
  expect((await readFile(await download.path())).length).toBeGreaterThan(1000);
  await expect(page.getByRole("button", { name: "Stop recording" })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual([
    "docwalk-deck",
  ]);
});

test("the presenting bar keeps one row with the Stop button in it, three-digit counters too", async ({
  page,
  browserName,
}) => {
  // Two rows cover a line more of the slide each time the bar shows (decision 133).
  test.skip(browserName === "webkit", "Playwright's WebKit has no MediaRecorder to run");
  await standInCapture(page);
  await page.addInitScript(() => {
    localStorage.setItem("docwalk.keepPresentControls", "true");
    // In a window: the browser does not resize one that is full screen.
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("refused here"));
  });
  const sections = Array.from({ length: 129 }, (_, i) => `## Section ${i + 1}\n\nText.\n`);
  await ready(page, docLink(`# Big\n\n${sections.join("\n")}`));
  await page.locator(".docwalk-outline-item", { hasText: "Section 127" }).click();
  await expect(page.locator(".docwalk-preview-head strong")).toHaveText("128 / 130");
  await startRecording(page);
  for (const width of [1000, 1030, 1060, 1130, 1240]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
    const tops = await page
      .locator(".docwalk-preview-head button:visible")
      .evaluateAll((buttons) => buttons.map((b) => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(tops).size, `one row at ${width} px: ${tops.join(" ")}`).toBe(1);
  }
  // Exit gives up its word for the room, never its name.
  await expect(page.getByRole("button", { name: /^Exit/ })).toBeVisible();
});
