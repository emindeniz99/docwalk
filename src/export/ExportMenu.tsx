import {
  Download,
  FileCode,
  Hash,
  Images,
  NotebookText,
  PanelBottom,
  PenOff,
  Presentation,
  Printer,
  X,
} from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  Button,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  Separator,
  type Key,
} from "react-aria-components";
import { m } from "../paraglide/messages.js";
import { tellPartFailed } from "../shell/lazyPart";
import { downloadBlob } from "./download";
import "./export.css";
import { htmlFileName, pptxFileName } from "./filename";
import type { ExportOptions } from "./types";

export interface ExportMenuProps {
  /**
   * Called when the viewer picks an export: fresh clones of the paginated
   * slides (the exporters mutate them), with each slide's saved marks when
   * `withMarks` is true, and each section's speaker notes on its last slide
   * when `withNotes` is true (decision 114). `null` while there is no deck.
   */
  getOptions: (withMarks: boolean, withNotes: boolean) => ExportOptions | null;
  /** The document has saved marks (decision 105): the menu offers to leave them out. */
  hasMarks?: boolean;
  /** The document has speaker notes (decision 79): the menu offers the two jobs that carry them. */
  hasNotes?: boolean;
  isDisabled?: boolean;
  /** Starts a job from outside the menu, for the command palette. */
  ref?: Ref<ExportHandle>;
}

export interface ExportHandle {
  /** Runs the menu's item, with the menu's settings; does nothing while another export runs. */
  run: (job: Job) => void;
}

const INCLUDE_MARKS = "include-marks";
const TITLE_FOOTER = "title-footer";
const PNG_NUMBERS = "png-numbers";

/**
 * "Title in footer" (decision 188) and "Slide numbers on PNG images" (250) are this browser's
 * choices, never the document's (rule 1). Only "on" is stored, since off is the default.
 */
const FOOTER_KEY = "docwalk.exportTitleFooter";
const NUMBERS_KEY = "docwalk.exportPngNumbers";

function readChoice(key: string): boolean {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function storeChoice(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, "true");
    else localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable (private mode); the choice still applies for this visit.
  }
}

const ITEMS = [
  { id: "pdf", label: m.export_pdf, Icon: Printer },
  { id: "pdf-notes", label: m.export_pdf_notes, Icon: NotebookText },
  { id: "html", label: m.export_html, Icon: FileCode },
  { id: "pptx", label: m.export_pptx, Icon: Presentation },
  { id: "pptx-notes", label: m.export_pptx_notes, Icon: NotebookText },
  { id: "png", label: m.export_png, Icon: Images },
] as const;

/** Notes are a job, not a setting (decisions 114, 207): only these two ask for them. */
const WITH_NOTES: ReadonlySet<Job> = new Set(["pdf-notes", "pptx-notes"]);

type Job = (typeof ITEMS)[number]["id"];
const isJob = (key: Key): key is Job => ITEMS.some((item) => item.id === key);

/**
 * How long a finished export's message stays. It floats over the controls
 * under the header, so it must not stay for good; a screen reader has read
 * the live region long before.
 */
export const STATUS_FADE_MS = 5000;

/**
 * How long an exporter's code has to arrive on its first use. A dynamic import has no end of its
 * own, so on a stalled connection the menu stayed busy for good. The code of any one export is
 * under 30 kB compressed, so a link that works, however slow, brings it in this time.
 */
const CODE_TIMEOUT_MS = 30_000;

/** An exporter's code did not come: lost, replaced by a new version, or not in time. */
class CodeMissing extends Error {}

/**
 * The module `load` imports, or `CodeMissing`. An import cannot be cancelled: one that ends after
 * the limit has nothing waiting for it, so it starts no export and no download.
 */
async function loadCode<T>(load: () => Promise<T>): Promise<T> {
  let timer: number | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(
      () => reject(new Error("docwalk: the exporter's code did not arrive in time")),
      CODE_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([load(), limit]);
  } catch (error) {
    reportError(error);
    throw new CodeMissing();
  } finally {
    window.clearTimeout(timer);
  }
}

/** Export the deck (decision 9). Progress and results are announced in a live region next to the button. */
export function ExportMenu({
  getOptions,
  hasMarks = false,
  hasNotes = false,
  isDisabled = false,
  ref,
}: ExportMenuProps) {
  const [busy, setBusy] = useState(false);
  // The running export while it can be stopped (decision 207): nothing is saved before the end.
  const [stoppable, setStoppable] = useState<AbortController | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Saved marks go into exports unless the viewer leaves them out (decision 105); a reload asks again.
  const [withMarks, setWithMarks] = useState(true);
  // The document title in the printed footer is the viewer's choice, off until asked for
  // (decision 181) and remembered in this browser (decision 188).
  const [withFooter, setWithFooter] = useState(() => readChoice(FOOTER_KEY));
  // Numbers on PNG images, off and remembered in the same way (decision 250).
  const [withNumbers, setWithNumbers] = useState(() => readChoice(NUMBERS_KEY));
  // `fades`: the message reports a finished job and clears itself. Progress
  // stays until the job ends; a failure stays until the next export.
  const [status, setStatus] = useState({ text: "", fades: false });
  const say = (text: string, fades = false) => setStatus({ text, fades });

  useEffect(() => {
    if (!status.fades) return;
    const timer = window.setTimeout(() => setStatus({ text: "", fades: false }), STATUS_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  // Cancel goes away, with the job or when saving starts; focus on it would fall to the page.
  const endStoppable = () => {
    if (cancelRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
    setStoppable(null);
  };

  // Each exporter loads when its item is picked, so the page builder and
  // modern-screenshot stay out of the first load (decision 43).
  const run = async (job: Job) => {
    setBusy(true);
    let missing = false;
    let leftOut = false;
    // What was left out stays on the screen, as a failure does (decision 221).
    const sayDone = (text: string) => {
      // The one that asks to export again comes last: that helps what did not arrive, only.
      const notes = [
        ...(leftOut ? [m.export_pictures_left_out()] : []),
        ...(missing ? [m.export_missing()] : []),
      ];
      if (notes.length === 0) say(text, true);
      else say([text, ...notes].join(" ").trim());
    };
    const stop = new AbortController();
    try {
      // Inside the try: collecting the slides can throw too, and the viewer must hear about it.
      const collected = getOptions(hasMarks && withMarks, WITH_NOTES.has(job));
      const options = collected && {
        ...collected,
        footer: withFooter,
        numbers: withNumbers,
        onMissing: () => (missing = true),
        onLeftOut: () => (leftOut = true),
      };
      if (!options || options.slides.length === 0) {
        say(m.export_empty(), true);
      } else if (job === "pdf" || job === "pdf-notes") {
        say(m.export_preparing_print());
        const { printDeck } = await loadCode(() => import("./print"));
        await printDeck(options);
        sayDone("");
      } else if (job === "html") {
        say(m.export_building_html());
        const { exportHtml } = await loadCode(() => import("./html"));
        const name = htmlFileName(options.title);
        downloadBlob(await exportHtml(options), name);
        sayDone(m.export_downloaded({ name }));
      } else if (job === "pptx" || job === "pptx-notes") {
        say(m.export_preparing_images());
        setStoppable(stop);
        const { exportPptx } = await loadCode(() => import("./pptx"));
        const name = pptxFileName(options.title);
        const file = await exportPptx(options, {
          onSlide: (current, total) => say(m.export_rendering_slide({ current, total })),
          signal: stop.signal,
        });
        downloadBlob(file, name);
        sayDone(m.export_downloaded({ name }));
      } else {
        say(m.export_preparing_images());
        setStoppable(stop);
        const { exportPng } = await loadCode(() => import("./png"));
        const files = await exportPng(options, {
          onSlide: (current, total) => say(m.export_rendering_slide({ current, total })),
          signal: stop.signal,
          onSaving: () => {
            endStoppable();
            say(m.export_saving_images());
          },
        });
        sayDone(m.export_downloaded_png({ count: files.length }));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (stop.signal.aborted) say(m.export_cancelled(), true);
      else if (error instanceof CodeMissing) {
        // Said as for any part of the app whose code does not come (decision 206).
        say(tellPartFailed(m.part_load_failed()) ? "" : m.part_load_failed());
      } else say(m.export_failed({ reason: message }));
    } finally {
      endStoppable();
      setBusy(false);
    }
  };

  useImperativeHandle(ref, () => ({
    run: (job) => {
      if (!busy) void run(job);
    },
  }));

  return (
    <div className="docwalk-export-menu-root">
      <MenuTrigger>
        <Button
          ref={triggerRef}
          className="docwalk-button docwalk-export-trigger"
          isDisabled={isDisabled}
          isPending={busy}
        >
          <Download size={16} aria-hidden="true" />
          <span className="docwalk-button-label">{m.app_export()}</span>
        </Button>
        <Popover className="docwalk-popover" placement="bottom end">
          <Menu
            aria-label={m.app_export()}
            className="docwalk-menu docwalk-export-menu"
            onAction={(key) => {
              if (isJob(key)) void run(key);
            }}
          >
            <MenuSection>
              {ITEMS.filter(({ id }) => hasNotes || !WITH_NOTES.has(id)).map(
                ({ id, label, Icon }) => (
                  <MenuItem key={id} id={id} textValue={label()} className="docwalk-menu-item">
                    <Icon size={16} aria-hidden="true" />
                    {label()}
                  </MenuItem>
                ),
              )}
            </MenuSection>
            <Separator className="docwalk-menu-separator" />
            {/* Checkbox items, so their state is announced (as in the More menu). */}
            <MenuSection
              selectionMode="multiple"
              selectedKeys={[
                ...(withMarks ? [INCLUDE_MARKS] : []),
                ...(withFooter ? [TITLE_FOOTER] : []),
                ...(withNumbers ? [PNG_NUMBERS] : []),
              ]}
              onSelectionChange={(keys) => {
                setWithMarks(keys === "all" || keys.has(INCLUDE_MARKS));
                const footer = keys === "all" || keys.has(TITLE_FOOTER);
                if (footer !== withFooter) storeChoice(FOOTER_KEY, footer);
                setWithFooter(footer);
                const numbers = keys === "all" || keys.has(PNG_NUMBERS);
                if (numbers !== withNumbers) storeChoice(NUMBERS_KEY, numbers);
                setWithNumbers(numbers);
              }}
            >
              {hasMarks && (
                <MenuItem
                  id={INCLUDE_MARKS}
                  textValue={m.export_include_marks()}
                  className="docwalk-menu-item"
                >
                  <PenOff size={16} aria-hidden="true" />
                  {m.export_include_marks()}
                </MenuItem>
              )}
              <MenuItem
                id={TITLE_FOOTER}
                textValue={m.export_title_footer()}
                className="docwalk-menu-item"
              >
                <PanelBottom size={16} aria-hidden="true" />
                {m.export_title_footer()}
              </MenuItem>
              <MenuItem
                id={PNG_NUMBERS}
                textValue={m.export_png_numbers()}
                className="docwalk-menu-item"
              >
                <Hash size={16} aria-hidden="true" />
                {m.export_png_numbers()}
              </MenuItem>
            </MenuSection>
          </Menu>
        </Popover>
      </MenuTrigger>
      <span className="docwalk-export-progress">
        <span role="status" className="docwalk-export-status">
          {status.text}
        </span>
        {stoppable && (
          <Button
            ref={cancelRef}
            className="docwalk-button docwalk-export-cancel"
            onPress={() => stoppable.abort()}
          >
            <X size={16} aria-hidden="true" />
            {m.export_cancel()}
          </Button>
        )}
      </span>
    </div>
  );
}
