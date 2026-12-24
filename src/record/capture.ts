import { withLength } from "./mp4Length";

/**
 * The capture behind a recorded walkthrough (decision 219): this tab, narrowed
 * to one element, and the microphone, drawn and encoded into one file in memory.
 * Nothing here sends anything anywhere (rule 8).
 */

/** The parts of Element Capture and MediaRecorder that TypeScript's DOM library does not describe yet. */
interface RestrictionTargets {
  RestrictionTarget: { fromElement(element: Element): Promise<unknown> };
}
interface TabTrack extends MediaStreamTrack {
  /** Missing on the track of a window or a screen. */
  restrictTo?: (target: unknown) => Promise<void>;
}
interface TabOptions extends DisplayMediaStreamOptions {
  preferCurrentTab: boolean;
  selfBrowserSurface: "include";
  surfaceSwitching: "exclude";
}
interface RecorderOptions extends MediaRecorderOptions {
  videoKeyFrameIntervalDuration: number;
}

export type RecordProblem =
  | "tab-refused"
  | "other-surface"
  | "mic-refused"
  | "mic-refused-by-system"
  | "mic-missing";

export class RecordError extends Error {
  readonly problem: RecordProblem;
  constructor(problem: RecordProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** What ended by itself: the tab (the browser's Stop sharing), the microphone, or the recorder. */
export type EndedBy = "tab" | "microphone" | "recorder";

export interface CaptureEvents {
  /** The tab, the microphone or the recorder ended by itself. */
  onEnded: (by: EndedBy) => void;
  /** The browser refused to move the picture to the element on show, so it stands still from here. */
  onFrozen: () => void;
}

export interface Walkthrough {
  blob: Blob;
  extension: "mp4" | "webm";
}

export interface Capture {
  /** The element the picture shows from now on. */
  show(element: Element): void;
  /** Starts the recording, once the picture is the stage as it stands now. */
  record(): Promise<void>;
  /** Ends the recording, lets go of the tab and the microphone, and gives the file; null without a recording. */
  finish(): Promise<Walkthrough | null>;
}

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;
const VIDEO_BITS = 4_000_000;
/** Chrome writes an MP4 out at key frames; at its default, 100 frames, still slides kept 68 s back. */
const KEY_FRAME_MS = 5000;
const CATCH_UP_MS = 2000;

/** Best first: MP4 opens everywhere; AAC is missing from Chrome on Linux. */
const TYPES = [
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/mp4;codecs=avc1.640028,opus",
  "video/webm",
];

const named = (error: unknown, ...names: string[]) =>
  error instanceof DOMException && names.includes(error.name);

/**
 * Asks for this tab, then for the microphone, and lets go of everything when
 * either is refused, or when `signal` says that nobody waits for the answers
 * any more.
 */
export async function openCapture(
  stage: Element,
  { onEnded, onFrozen }: CaptureEvents,
  signal: AbortSignal,
): Promise<Capture> {
  const options: TabOptions = {
    video: { frameRate: FPS },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
  };
  const tab = await navigator.mediaDevices.getDisplayMedia(options).catch((error: unknown) => {
    throw named(error, "NotAllowedError") ? new RecordError("tab-refused") : error;
  });
  const [picture] = tab.getVideoTracks() as [TabTrack];
  const tracks: MediaStreamTrack[] = [picture];
  const letGo = () => {
    for (const track of tracks) track.stop();
  };
  const restrict = async (element: Element) => {
    const { RestrictionTarget } = globalThis as unknown as RestrictionTargets;
    const target = await RestrictionTarget.fromElement(element);
    // Only a track of this very tab takes the restriction; the browser refuses it on another tab.
    if (!picture.restrictTo) throw new RecordError("other-surface");
    await picture.restrictTo(target);
  };
  // The microphone's prompt can stay unanswered; the tab must not stay captured behind it.
  signal.addEventListener("abort", letGo);
  try {
    await restrict(stage).catch(() => {
      throw new RecordError("other-surface");
    });
    if (signal.aborted) throw new RecordError("tab-refused");
    const voice = await navigator.mediaDevices
      .getUserMedia({ audio: true })
      .catch((error: unknown) => {
        if (named(error, "NotFoundError")) throw new RecordError("mic-missing");
        if (!named(error, "NotAllowedError")) throw error;
        // Chrome's own text when the system keeps the microphone from the whole browser (macOS).
        const bySystem = /by system/i.test((error as DOMException).message);
        throw new RecordError(bySystem ? "mic-refused-by-system" : "mic-refused");
      });
    tracks.push(...voice.getAudioTracks());
    // Stop sharing, pressed while the microphone was asked for: nobody heard it, and the file
    // would have no picture.
    if (picture.readyState === "ended") throw new RecordError("tab-refused");
  } catch (error) {
    letGo();
    throw error;
  }
  picture.addEventListener("ended", () => onEnded("tab"));
  tracks[1]?.addEventListener("ended", () => onEnded("microphone"));

  let shown = stage;
  // One restriction at a time, in order: a focus view that closes at once must not win over the deck.
  let turn = Promise.resolve();
  const show = (element: Element) => {
    shown = element;
    turn = turn
      .then(() => restrict(element))
      .catch(() => {
        // A view that is gone again is not on show any more, and the next restriction is on its way.
        if (shown === element) onFrozen();
      });
  };

  const screen = document.createElement("video");
  screen.muted = true;
  screen.srcObject = tab;
  void screen.play().catch(() => {});

  /**
   * Waits for a picture taken from now on, of the stage at its present size: the last ones captured
   * before presenting show the editor's preview with its comment marks, and the file would open on
   * it. The shape alone cannot tell them apart when the preview has the screen's. A capture that
   * stays behind for `CATCH_UP_MS` is recorded as it is.
   */
  const caughtUp = () =>
    new Promise<void>((resolve) => {
      const since = performance.now();
      let next = 0;
      const done = () => {
        clearTimeout(giveUp);
        screen.cancelVideoFrameCallback(next);
        resolve();
      };
      const giveUp = setTimeout(done, CATCH_UP_MS);
      const look = (now: number, { captureTime = now }: VideoFrameCallbackMetadata) => {
        const shape = screen.videoWidth / screen.videoHeight;
        const ratio = shape / (shown.clientWidth / shown.clientHeight);
        if (captureTime >= since && Math.abs(ratio - 1) < 0.01) done();
        else next = screen.requestVideoFrameCallback(look);
      };
      next = screen.requestVideoFrameCallback(look);
    });

  let over = false;
  let end: (() => Promise<Walkthrough | null>) | null = null;
  const record = async () => {
    await caughtUp();
    // Let go of meanwhile: a recorder started now would run on with nobody to stop it.
    if (over) return;
    // The element changes size (the card frame, full screen left) and an H.264 MP4 breaks at the
    // first new frame size, so the picture is fitted into a canvas that keeps one.
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D;
    context.imageSmoothingQuality = "high";
    const draw = () => {
      const { videoWidth, videoHeight } = screen;
      context.fillStyle = getComputedStyle(shown).backgroundColor;
      context.fillRect(0, 0, WIDTH, HEIGHT);
      const scale = Math.min(WIDTH / videoWidth, HEIGHT / videoHeight);
      const [w, h] = [videoWidth * scale, videoHeight * scale];
      if (videoWidth > 0) context.drawImage(screen, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    };
    let frame = 0;
    const onFrame = () => {
      draw();
      frame = screen.requestVideoFrameCallback(onFrame);
    };
    onFrame();

    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
    const settings: RecorderOptions = {
      mimeType,
      videoBitsPerSecond: VIDEO_BITS,
      videoKeyFrameIntervalDuration: KEY_FRAME_MS,
    };
    const recorder = new MediaRecorder(
      new MediaStream([...canvas.captureStream(FPS).getVideoTracks(), ...tracks.slice(1)]),
      settings,
    );
    const pieces: Blob[] = [];
    recorder.addEventListener("dataavailable", ({ data }) => pieces.push(data));
    const stopped = new Promise<void>((resolve) => {
      recorder.addEventListener("stop", () => {
        resolve();
        onEnded("recorder");
      });
    });
    recorder.start(KEY_FRAME_MS);
    const began = performance.now();
    end = async () => {
      // A recorder the browser stopped itself has fired its event already.
      if (recorder.state !== "inactive") recorder.stop();
      const seconds = (performance.now() - began) / 1000;
      await stopped;
      screen.cancelVideoFrameCallback(frame);
      const blob = new Blob(pieces, { type: recorder.mimeType });
      const extension = recorder.mimeType.startsWith("video/mp4") ? "mp4" : "webm";
      if (blob.size === 0) return null;
      return { blob: extension === "mp4" ? await withLength(blob, seconds) : blob, extension };
    };
  };

  const finish = async () => {
    over = true;
    // The tracks go last: a recorder that loses them first can drop what it has not written yet.
    const file = await end?.();
    letGo();
    return file ?? null;
  };
  return { show, record, finish };
}
