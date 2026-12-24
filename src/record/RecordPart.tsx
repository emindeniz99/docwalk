import { Circle, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { observeFocus } from "../deck/focusEvents";
import { FOCUS_VIEW_CLASS } from "../deck/focusView";
import { downloadBlob } from "../export/download";
import { recordingFileName } from "../export/filename";
import { m } from "../paraglide/messages.js";
import { formatClock } from "../presenter/pacing";
import { IconButton } from "../shell/IconButton";
import type { Notice } from "../shell/useDocument";
import {
  openCapture,
  RecordError,
  type Capture,
  type EndedBy,
  type RecordProblem,
} from "./capture";
import "./record.css";

const PROBLEMS: Record<RecordProblem, () => string> = {
  "tab-refused": m.record_tab_refused,
  "other-surface": m.record_other_surface,
  "mic-refused": m.record_mic_refused,
  "mic-refused-by-system": m.record_mic_refused_system,
  "mic-missing": m.record_mic_missing,
};

const problemText = (error: unknown) =>
  error instanceof RecordError
    ? PROBLEMS[error.problem]()
    : m.record_failed({ reason: error instanceof Error ? error.message : String(error) });

interface RecordPartProps {
  /** The dialog. */
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** The deck's element: all that is recorded, a focus view aside. */
  stage: () => Element | null;
  /** The place in the presenting bar for the Stop button. */
  slot: HTMLElement | null;
  /** The document's title, which names the file. */
  title: string;
  /** Presents from the current slide; resolves once full screen has answered. */
  present: () => Promise<void>;
  presenting: boolean;
  setNotice: (notice: Notice) => void;
  /** Hears how to stop when a recording starts, and null when it is over. */
  onRecording: (stop: (() => void) | null) => void;
}

/**
 * Recording a walkthrough (decision 219): the dialog that asks, and while it
 * records the mark, the Stop button in the presenting bar and the way the
 * recording ends. Loaded on first use.
 *
 * All of it stands outside the deck's element, and the browser records that
 * element alone, so none of it is in the picture.
 */
export function RecordPart({
  isOpen,
  onOpenChange,
  stage,
  slot,
  title,
  present,
  presenting,
  setNotice,
  onRecording,
}: RecordPartProps) {
  const [phase, setPhase] = useState<"ask" | "asking" | "ready" | "recording">("ask");
  const [problem, setProblem] = useState<string | null>(null);
  const capture = useRef<Capture | null>(null);
  // Counts the dialog's askings, so an answer that comes after it closed is let go of.
  const asking = useRef(0);
  const waiting = useRef<AbortController | null>(null);
  const live = useRef({ presenting, title });
  useEffect(() => {
    live.current = { presenting, title };
  });

  /** Takes the capture away from the part, so whichever end comes first is the only one. */
  const take = useCallback(() => {
    const taken = capture.current;
    capture.current = null;
    asking.current++;
    waiting.current?.abort();
    return taken;
  }, []);
  /** Lets go of a capture that recorded nothing yet, and starts over. */
  const drop = useCallback(() => {
    void take()?.finish();
    setPhase("ask");
  }, [take]);

  const save = useCallback(
    async (by: EndedBy | "presenter") => {
      const taken = take();
      if (!taken) return;
      const file = await taken.finish();
      setPhase("ask");
      onRecording(null);
      if (!file) {
        setNotice({ message: m.record_nothing(), tone: "error" });
        return;
      }
      const name = recordingFileName(live.current.title, file.extension);
      downloadBlob(file.blob, name);
      const text =
        by === "microphone"
          ? m.record_saved_no_mic
          : by === "recorder"
            ? m.record_saved_cut
            : m.record_saved;
      setNotice({
        message: text({ name }),
        tone: "info",
        // docwalk cannot see whether the download went through, and the talk exists nowhere else.
        action: { label: m.record_download_again(), run: () => downloadBlob(file.blob, name) },
      });
    },
    [take, onRecording, setNotice],
  );

  const recording = phase === "recording";
  const ended = useRef<(by: EndedBy) => void>(() => {});
  useEffect(() => {
    ended.current = (by) => {
      // An end the presenter asked for has taken the capture already.
      if (!capture.current) return;
      if (recording) return void save(by);
      // Stop sharing between the prompts and the start: back to the question.
      drop();
      // Once Start is pressed the dialog is gone, and the presenter would talk on unrecorded.
      if (!isOpen) return setNotice({ message: m.record_nothing(), tone: "error" });
      setProblem(by === "microphone" ? m.record_mic_missing() : m.record_tab_refused());
    };
  });

  const ask = async () => {
    const deck = stage();
    if (!deck) return;
    const turn = ++asking.current;
    const wait = new AbortController();
    waiting.current = wait;
    setPhase("asking");
    setProblem(null);
    try {
      const opened = await openCapture(
        deck,
        {
          onEnded: (by) => ended.current(by),
          // On the presenter's screen only, as every notice.
          onFrozen: () => setNotice({ message: m.record_frozen(), tone: "error" }),
        },
        wait.signal,
      );
      waiting.current = null;
      if (asking.current !== turn) return void opened.finish();
      capture.current = opened;
      setPhase("ready");
    } catch (error) {
      if (asking.current !== turn) return;
      setPhase("ask");
      setProblem(problemText(error));
    }
  };

  const start = async () => {
    onOpenChange(false);
    await present();
    try {
      await capture.current?.record();
    } catch (error) {
      drop();
      setNotice({ message: problemText(error), tone: "error" });
      return;
    }
    // The capture can end, or the presenter leave, while the recorder starts.
    if (!capture.current || !live.current.presenting) return drop();
    setPhase("recording");
    onRecording(() => void save("presenter"));
  };

  // The recording is the talk: it ends with it.
  useEffect(() => {
    if (recording && !presenting) void save("presenter");
  }, [recording, presenting, save]);

  // A focus view opens outside the deck, so the picture moves to it and back.
  useEffect(() => {
    if (!recording) return;
    // One can be open already: a phone or a click was faster than the recorder.
    const open = document.querySelector(`.${FOCUS_VIEW_CLASS}`);
    if (open) capture.current?.show(open);
    return observeFocus((event) => {
      const next =
        event.kind === "open"
          ? document.querySelector(`.${FOCUS_VIEW_CLASS}`)
          : event.kind === "close"
            ? stage()
            : null;
      if (next) capture.current?.show(next);
    });
  }, [recording, stage]);

  useEffect(() => {
    if (!recording) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [recording]);

  useEffect(() => () => void take()?.finish(), [take]);

  const close = (open: boolean) => {
    if (!open) {
      drop();
      setProblem(null);
    }
    onOpenChange(open);
  };

  return (
    <>
      <ModalOverlay
        isOpen={isOpen}
        onOpenChange={close}
        isDismissable
        className="docwalk-record-overlay"
      >
        <Modal className="docwalk-record-modal">
          <Dialog className="docwalk-record-dialog">
            <Heading slot="title" className="docwalk-record-title">
              {m.record_title()}
            </Heading>
            <p>{m.record_body()}</p>
            {/* Always mounted, so what the prompts led to is announced (WCAG 4.1.3). */}
            <p role="status">
              {phase === "ready"
                ? m.record_ready()
                : phase === "asking"
                  ? m.record_asking()
                  : m.record_asks()}
            </p>
            {problem && (
              <p role="alert" className="docwalk-record-problem">
                {problem}
              </p>
            )}
            <div className="docwalk-record-actions">
              {/* One button for both steps, so focus stays where the next press is. */}
              <Button
                data-variant="primary"
                className="docwalk-button"
                autoFocus
                onPress={() => {
                  if (phase === "ready") void start();
                  else if (phase === "ask") void ask();
                }}
              >
                {phase === "ready" ? m.record_start() : m.record_continue()}
              </Button>
              <Button slot="close" className="docwalk-button">
                {m.cancel()}
              </Button>
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>
      <div className="docwalk-record-mark" data-on={recording || undefined}>
        <span role="status" className="docwalk-record-spoken">
          {recording ? m.record_on() : ""}
        </span>
        {recording && <Elapsed />}
      </div>
      {recording &&
        slot &&
        createPortal(
          <IconButton
            label={m.record_stop()}
            className="docwalk-annotate-button docwalk-record-stop"
            onPress={() => {
              // This button goes with the recording; keep focus on the deck, as Exit does.
              stage()?.querySelector<HTMLElement>(".reveal")?.focus();
              void save("presenter");
            }}
          >
            <Square size={16} fill="currentColor" aria-hidden="true" />
          </IconButton>,
          slot,
        )}
    </>
  );
}

/** The dot and the time recorded, for the eye: a screen reader would read every second. */
function Elapsed() {
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span aria-hidden="true">
      <Circle size={10} fill="currentColor" className="docwalk-record-dot" />
      {formatClock(now - since)}
    </span>
  );
}
