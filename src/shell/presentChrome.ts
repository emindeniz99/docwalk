import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { m } from "../paraglide/messages.js";

/**
 * Presenting chrome that steps aside (decision 75). On a phone the bar
 * above the slide (counter, address, overview, Exit) and the annotation
 * tools took a third of the screen, and iPhone Safari offers pages no
 * Fullscreen API to win the room back. So while presenting, the chrome
 * hides after a few idle seconds and the slide grows into the whole stage.
 *
 * The rules, in the order a presenter meets them:
 * - Hiding waits {@link CHROME_IDLE_MS} after the last activity, and never
 *   happens while a control has keyboard focus, a dialog or menu is open,
 *   the mouse rests on the bar, or a pen, laser or arrow stroke is under way.
 * - Moving a mouse or pen, a key that is not a navigation key, and a touch
 *   tap on the stage around the slide bring the chrome back. A tap toggles,
 *   so the same tap that showed it hides it again.
 * - Navigation keys and swipes never show it: a clicker or a swipe moves the
 *   slide and the room keeps the bigger slide.
 * - With a drawing tool selected, the slide belongs to the tool: a tap
 *   or a pointer moving over the slide draws (or points) and changes
 *   nothing; the stage around the slide still toggles the chrome. Without a
 *   tool, a tap on the slide toggles it too, unless it lands on a link, a
 *   diagram or an image, which do their own thing.
 * - A pen draws with no tool chosen, so it owns the slide as a tool does
 *   (decision 110). Once a pen has been used a finger owns nothing, whatever
 *   tool is chosen: a tap on the slide toggles the controls and a swipe moves
 *   the slide.
 * - Tab shows the chrome and focuses its first visible control (Shift+Tab: its
 *   last), so a keyboard user never tabs into nothing. Hidden controls stay in the
 *   accessibility tree, and focus reaching one by any route shows them.
 */
export const CHROME_IDLE_MS = 3000;

/** How long the first-time hint stays up once the chrome has hidden. */
const CHROME_HINT_MS = 5000;

const KEEP_CHROME_KEY = "docwalk.keepPresentControls";
const CHROME_HINT_KEY = "docwalk.presentControlsHintSeen";
/** Set ("true") when the viewer chose the card frame over the default fill (decision 77). */
const CARD_FRAME_KEY = "docwalk.presentCardFrame";
/** Set ("true") when the viewer turned the agenda slide on (decision 183). */
const AGENDA_KEY = "docwalk.agendaSlide";
/** Set ("true") when the viewer turned the section progress mark off (decision 183). */
const NO_PROGRESS_KEY = "docwalk.hideSectionProgress";
/** Set ("true") when the viewer turned the slide tone on (decision 209). */
const TONE_KEY = "docwalk.slideTone";
/** Set ("true") when the viewer turned dark slides on (decision 273). */
const DARK_KEY = "docwalk.darkSlides";
/** Set ("true") when the viewer turned the fade between slides on (decision 274). */
const FADE_KEY = "docwalk.slideFade";

/** The bar above the slide: counter, address, overview, Exit and the tools. */
const BAR = ".docwalk-preview-head";
/** The chrome that hides: the bar (with the tools) and reveal.js's arrows. */
const CHROME = `${BAR}, .reveal .controls`;
/** Open layers that keep the chrome up: the overview, the palette, a menu, diagram focus. */
const OPEN_LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
/**
 * Whether one of them, or an element of `more`, is open. The update prompt (decision 11) is an
 * alertdialog too, but it covers no slide and waits until answered, which on an unattended
 * screen is never.
 */
export const layerOpen = (more?: string) =>
  [...document.querySelectorAll(more ? `${OPEN_LAYER}, ${more}` : OPEN_LAYER)].some(
    (el) => !el.closest(".docwalk-toast-region"),
  );
/** The first-time hint (App.tsx): an empty live region until it shows. */
const HINT = ".docwalk-chrome-hint";
/** The slide the room is looking at. */
const CURRENT_SLIDE = ".reveal .slides > section.present";
/** Slide content that counts whole: images, diagrams, code and tables. */
const SOLID_CONTENT = "img, svg, pre, table, video, canvas";
/** Things on a slide a tap is meant for. */
const SLIDE_TARGET = "a, button, input, summary, img, pre, table, .docwalk-diagram";
const TABBABLE =
  'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), [tabindex]:not([tabindex="-1"])';

/**
 * Keys that only move through the deck: a clicker's keys (Page Up/Down,
 * arrows, B and period for a blank screen), Space, Home and End. Modifier
 * keys on their own are no request for anything either.
 */
const QUIET_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
  "b",
  "B",
  ".",
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "AltGraph",
  "CapsLock",
]);

/** True for a key press that should leave hidden chrome hidden. */
function isQuietKey(event: Pick<KeyboardEvent, "key">): boolean {
  return QUIET_KEYS.has(event.key);
}

// ---- The first-time hint and the slide's content (decision 134) ----------

/** Whether `box` shares any area with one of `others`; boxes that only touch do not. */
export function overlapsAny(box: DOMRectReadOnly, others: Iterable<DOMRectReadOnly>): boolean {
  for (const o of others) {
    if (o.left < box.right && box.left < o.right && o.top < box.bottom && box.top < o.bottom)
      return true;
  }
  return false;
}

/**
 * What the room reads on a slide, as boxes from the rendered page (rule 2):
 * one box per line of text, so the space beside a short last line stays
 * free, and images, diagrams, code and tables whole. Hidden text (speaker
 * notes) has no boxes; empty boxes are dropped.
 */
export function slideContentBoxes(slide: Element): DOMRect[] {
  const boxes: DOMRect[] = [];
  const keep = (box: DOMRect) => {
    if (box.width > 0 && box.height > 0) boxes.push(box);
  };
  const solid = [...slide.querySelectorAll(SOLID_CONTENT)];
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    // Text inside a solid element is covered by that element's box.
    if (!node.textContent?.trim() || solid.some((el) => el.contains(node))) continue;
    // A label clipped to 1 px (GitHub's `.sr-only` Footnotes heading) is read aloud,
    // never seen, though its text lays out past its box. Layout size, not screen
    // size: reveal.js scales the slide.
    const parent = node.parentElement;
    if (parent instanceof HTMLElement && parent.offsetWidth <= 1 && parent.offsetHeight <= 1)
      continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) keep(box);
  }
  // Nested solid elements (an svg in a diagram's pre) add nothing to their parent's box.
  for (const el of solid)
    if (!solid.some((outer) => outer !== el && outer.contains(el)))
      keep(el.getBoundingClientRect());
  return boxes;
}

/**
 * Whether the hint, shown now, would cover none of the current slide's
 * content. The hint is measured from a hidden copy of its element with its
 * text: the live region itself stays empty, so nothing is announced for a
 * hint that does not show.
 */
function hintFits(root: HTMLElement): boolean {
  const hint = root.querySelector(HINT);
  const slide = root.querySelector(CURRENT_SLIDE);
  if (!hint || !slide) return true;
  const probe = hint.cloneNode(false) as HTMLElement;
  probe.removeAttribute("role");
  probe.setAttribute("aria-hidden", "true");
  probe.style.visibility = "hidden";
  probe.textContent = m.present_controls_hint();
  hint.after(probe);
  const box = probe.getBoundingClientRect();
  probe.remove();
  return !overlapsAny(box, slideContentBoxes(slide));
}

// ---- Stored preferences ---------------------------------------------------

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function write(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, "true");
    else localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable (private mode); the setting still applies for this visit.
  }
}

const listeners = new Set<() => void>();
let keepVisible: boolean | null = null;

function getKeepVisible(): boolean {
  keepVisible ??= read(KEEP_CHROME_KEY);
  return keepVisible;
}

/**
 * "Always show presenting controls" in the More menu: a per-browser
 * preference for people who would rather keep the bar, not a secret, so it
 * lives in `localStorage`.
 */
export function setKeepChromeVisible(on: boolean): void {
  keepVisible = on;
  write(KEEP_CHROME_KEY, on);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useKeepChromeVisible(): boolean {
  return useSyncExternalStore(subscribe, getKeepVisible, () => false);
}

/**
 * How the presented slide sits on the screen (decision 77). `fill`, the
 * default, gives the slide the whole screen: no margin, no card, and the
 * ground behind it painted the slide's own colour, so a screen that is not
 * 16:9 shows no bars. `card` is decision 49's white card on the dark stage.
 */
export type PresentFrame = "fill" | "card";

let cardFrame: boolean | null = null;

function getFrame(): PresentFrame {
  cardFrame ??= read(CARD_FRAME_KEY);
  return cardFrame ? "card" : "fill";
}

/** "Fill the screen when presenting" in the More menu and the palette; kept like the setting above. */
export function setPresentFrame(frame: PresentFrame): void {
  cardFrame = frame === "card";
  write(CARD_FRAME_KEY, cardFrame);
  for (const listener of listeners) listener();
}

export function usePresentFrame(): PresentFrame {
  return useSyncExternalStore(subscribe, getFrame, () => "fill");
}

let agendaSlide: boolean | null = null;
let sectionProgress: boolean | null = null;

function getAgendaSlide(): boolean {
  agendaSlide ??= read(AGENDA_KEY);
  return agendaSlide;
}

function getSectionProgress(): boolean {
  sectionProgress ??= !read(NO_PROGRESS_KEY);
  return sectionProgress;
}

/**
 * "Show an agenda slide" in the More menu and the palette (decision 183):
 * off by default, since the agenda is a slide the author did not write.
 * Kept like the settings above, never in the link or the document.
 */
export function setAgendaSlide(on: boolean): void {
  agendaSlide = on;
  write(AGENDA_KEY, on);
  for (const listener of listeners) listener();
}

export function useAgendaSlide(): boolean {
  return useSyncExternalStore(subscribe, getAgendaSlide, () => false);
}

/** "Show section progress when presenting" (decision 183): on by default, so only "off" is stored. */
export function setSectionProgress(on: boolean): void {
  sectionProgress = on;
  write(NO_PROGRESS_KEY, !on);
  for (const listener of listeners) listener();
}

export function useSectionProgress(): boolean {
  return useSyncExternalStore(subscribe, getSectionProgress, () => true);
}

let slideTone: boolean | null = null;

function getSlideTone(): boolean {
  slideTone ??= read(TONE_KEY);
  return slideTone;
}

/** "Play a tone on each slide change" (decision 209): off by default, kept like the settings above. */
export function setSlideTone(on: boolean): void {
  slideTone = on;
  write(TONE_KEY, on);
  for (const listener of listeners) listener();
}

export function useSlideToneOn(): boolean {
  return useSyncExternalStore(subscribe, getSlideTone, () => false);
}

let darkSlides: boolean | null = null;

function getDarkSlides(): boolean {
  darkSlides ??= read(DARK_KEY);
  return darkSlides;
}

/** "Dark slides when presenting" (decision 273): off by default, kept like the settings above. */
export function setDarkSlides(on: boolean): void {
  darkSlides = on;
  write(DARK_KEY, on);
  for (const listener of listeners) listener();
}

export function useDarkSlides(): boolean {
  return useSyncExternalStore(subscribe, getDarkSlides, () => false);
}

let slideFade: boolean | null = null;

function getSlideFade(): boolean {
  slideFade ??= read(FADE_KEY);
  return slideFade;
}

/** "Fade between slides when presenting" (decision 274): off by default, kept like the settings above. */
export function setSlideFade(on: boolean): void {
  slideFade = on;
  write(FADE_KEY, on);
  for (const listener of listeners) listener();
}

export function useSlideFadeOn(): boolean {
  return useSyncExternalStore(subscribe, getSlideFade, () => false);
}

// ---- The hook -------------------------------------------------------------

interface PresentChrome {
  /** The chrome is hidden and the slide has the stage to itself. */
  hidden: boolean;
  /** Show the first-time hint ("Tap or move to show controls"). */
  hint: boolean;
  /** The chrome hides when idle (presenting, and not kept visible). */
  hides: boolean;
}

interface Options {
  /** Presenting, and the viewer has not asked to keep the controls. */
  active: boolean;
  /** The deck pane: the bar above the slide plus the deck. */
  pane: RefObject<HTMLElement | null>;
  /**
   * Whether a pointer of this type (`mouse`, `pen` or `touch`) on the slide
   * belongs to the tool: it draws or points, and is no tap on the page. A
   * pen draws with no tool chosen, and once a pen is in use a finger swipes
   * and taps whatever tool is chosen (decision 110, `stylusPolicy.ts`).
   */
  slideOwner: (pointerType: string) => boolean;
  /**
   * The fill frame (decision 77): the slide can cover the whole screen and
   * leave no stage beside it, so the strip the bar shows in counts as stage.
   * Without this a tool would leave a pointer or a finger no way back.
   */
  barIsStage?: boolean;
}

const within = (target: EventTarget | null, selector: string): Element | null =>
  target instanceof Element ? target.closest(selector) : null;

export function usePresentChrome({
  active,
  pane,
  slideOwner,
  barIsStage = false,
}: Options): PresentChrome {
  const keep = useKeepChromeVisible();
  const enabled = active && !keep;
  const [hidden, setHidden] = useState(false);
  const [hint, setHint] = useState(false);
  // Leaving present mode (or keeping the controls) shows them; the next start is fresh.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    setHidden(false);
    setHint(false);
  }
  const owner = useRef(slideOwner);
  const barStage = useRef(barIsStage);
  useLayoutEffect(() => {
    owner.current = slideOwner;
    barStage.current = barIsStage;
  });

  useEffect(() => {
    const root = pane.current;
    if (!enabled || !root) return;
    let isHidden = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    let hintFrame = 0;
    let drawing = false;
    let overBar = false;
    let last: { x: number; y: number } | null = null;
    let tap: { id: number; x: number; y: number; t: number } | null = null;

    const inChrome = (target: EventTarget | null) => {
      const el = within(target, CHROME);
      return el !== null && root.contains(el);
    };
    const inBox = (box: DOMRect | undefined, x: number, y: number) =>
      !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const overSlide = (x: number, y: number) => {
      if (barStage.current && inBox(root.querySelector(BAR)?.getBoundingClientRect(), x, y))
        return false;
      return inBox(root.querySelector(".reveal .slides")?.getBoundingClientRect(), x, y);
    };
    const keyboardFocusInChrome = () => {
      const el = document.activeElement;
      return inChrome(el) && el instanceof Element && el.matches(":focus-visible");
    };
    const held = () => drawing || overBar || keyboardFocusInChrome() || layerOpen();

    const set = (next: boolean) => {
      if (next === isHidden) return;
      isHidden = next;
      setHidden(next);
      clearTimeout(hintTimer);
      cancelAnimationFrame(hintFrame);
      setHint(false);
      if (!next || read(CHROME_HINT_KEY)) return;
      // The hint shows only where it covers no slide content (decision 134).
      // The card frame re-scales the slide once the bar has gone (a resize
      // a frame later), so the slide is read two frames on. A hint that would
      // cover content is not shown and not counted as seen: the next hide
      // tries again.
      hintFrame = requestAnimationFrame(() => {
        hintFrame = requestAnimationFrame(() => {
          if (!isHidden || !hintFits(root)) return;
          write(CHROME_HINT_KEY, true);
          setHint(true);
          hintTimer = setTimeout(() => setHint(false), CHROME_HINT_MS);
        });
      });
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (held()) schedule();
        else set(true);
      }, CHROME_IDLE_MS);
    };
    const show = () => {
      set(false);
      schedule();
    };
    const hide = () => {
      clearTimeout(timer);
      set(true);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        if (!isHidden || inChrome(event.target) || layerOpen()) {
          schedule();
          return;
        }
        // The bar comes before the deck in the DOM, so a plain Tab from the
        // slide would leave the page. Land on the controls instead.
        // Only a control the user can see and reach takes focus: the annotation
        // toolbar hides some of its controls by container query, and focus on
        // one of those would leave the user with nothing to look at. Opacity is
        // not checked: the hidden bar is transparent until focus shows it.
        const items = [...root.querySelectorAll<HTMLElement>(`${BAR} :is(${TABBABLE})`)].filter(
          (el) =>
            !(el instanceof HTMLInputElement && el.type === "radio" && !el.checked) &&
            !el.closest("[inert]") &&
            el.checkVisibility({ checkVisibilityCSS: true }),
        );
        const target = event.shiftKey ? items.at(-1) : items[0];
        if (!target) return;
        event.preventDefault();
        show();
        target.focus();
        return;
      }
      if (!isQuietKey(event)) show();
    };
    const onMove = (event: PointerEvent) => {
      // Touch moves are swipes and strokes; only a tap counts (onUp).
      if (event.pointerType === "touch") return;
      // The first event only sets a baseline, and a relayout under a still
      // mouse (the slide growing) is not a movement; a real move sends many.
      const moved =
        last !== null && Math.abs(event.clientX - last.x) + Math.abs(event.clientY - last.y) > 1;
      last = { x: event.clientX, y: event.clientY };
      overBar = inChrome(event.target);
      if (!moved || drawing) return;
      if (owner.current(event.pointerType) && overSlide(event.clientX, event.clientY)) return;
      show();
    };
    const onDown = (event: PointerEvent) => {
      // A pen down on the slide is a stroke under way, drawn or about to be (decision 110).
      if (
        within(event.target, ".docwalk-annotate") ||
        (event.pointerType === "pen" && overSlide(event.clientX, event.clientY))
      ) {
        drawing = true;
      }
      if (event.pointerType === "touch" && event.isPrimary)
        tap = { id: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp };
      else if (inChrome(event.target)) show();
    };
    const onUp = (event: PointerEvent) => {
      if (drawing) {
        drawing = false;
        if (!isHidden) schedule();
      }
      const start = tap;
      tap = null;
      if (event.type !== "pointerup" || !start || start.id !== event.pointerId) return;
      const distance = Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y);
      if (distance > 12 || event.timeStamp - start.t > 500) return;
      const target = event.target;
      if (inChrome(target)) {
        show();
        return;
      }
      if (!(target instanceof Node) || !root.contains(target)) return;
      if (layerOpen()) return;
      if (overSlide(event.clientX, event.clientY)) {
        if (owner.current(event.pointerType) || within(target, SLIDE_TARGET)) return;
      }
      if (isHidden) show();
      else hide();
    };
    const onFocus = (event: FocusEvent) => {
      if (inChrome(event.target)) show();
    };
    // A mouse that leaves the window over the bar no longer rests on it.
    const onOut = (event: PointerEvent) => {
      if (!event.relatedTarget) overBar = false;
    };

    schedule();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("pointerout", onOut, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      clearTimeout(timer);
      clearTimeout(hintTimer);
      cancelAnimationFrame(hintFrame);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("pointerout", onOut, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, [enabled, pane]);

  // reveal.js lays out only on window resize; the stage just changed size.
  const isHidden = enabled && hidden;
  useEffect(() => {
    const frame = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => cancelAnimationFrame(frame);
    // Read by nobody inside: a change of `isHidden` is the stage changing size.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [isHidden]);

  return { hidden: isHidden, hint: enabled && hint, hides: enabled };
}

/**
 * Whether the mouse cursor over the slide or the presented map should go: it
 * has not moved for {@link CHROME_IDLE_MS} (decision 210). Apart from the
 * chrome above, because keys bring that back and never the cursor, the map
 * has no idle chrome, and "Always show presenting controls" says nothing
 * about a cursor. styles.css applies it to the deck and the map's pane only,
 * so the bar, dialogs and focus views keep theirs.
 */
export function useIdleCursor(active: boolean): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: { x: number; y: number } | null = null;
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), CHROME_IDLE_MS);
    };
    const show = () => {
      setIdle(false);
      wait();
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      // As for the chrome: the page shifting under a still mouse is not a move.
      const moved =
        last !== null && Math.abs(event.clientX - last.x) + Math.abs(event.clientY - last.y) > 1;
      last = { x: event.clientX, y: event.clientY };
      if (moved) show();
    };
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") show();
    };
    wait();
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      clearTimeout(timer);
      setIdle(false);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [active]);
  return idle;
}
