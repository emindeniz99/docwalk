import { useEffect, type RefObject } from "react";
import type { DeckController } from "../deck/controller";
import { FOCUS_VIEW_CLASS } from "../deck/focusView";
import { OPEN_LAYER } from "./presentChrome";

/** The times offered in More actions and the palette; a link may carry any from 5 to 600 s. */
export const ADVANCE_CHOICES = [10, 20, 30, 60] as const;

/** How often the count looks at what holds it: the most a slide can overstay. */
const TICK_MS = 250;

/**
 * What stands between the room and the slide: a dialog or a menu, the focus view (its diagram
 * tour with it) and the whiteboard.
 */
const IN_THE_WAY = `${OPEN_LAYER}, .${FOCUS_VIEW_CLASS}, .docwalk-annotate[data-board]`;

/**
 * The update prompt (decision 11) is an alertdialog too, but it covers no slide and waits
 * until answered, which on an unattended screen is never: it must not stop the slides.
 */
const inTheWay = () =>
  Array.from(document.querySelectorAll(IN_THE_WAY)).some(
    (el) => !el.closest(".docwalk-toast-region"),
  );

/**
 * Advance on a timer (decision 251): the next slide after `seconds`, by the same `next()` the
 * presenter window and the phone use, so the loop, the tone, followers and the counter behave
 * as for any step (241). Every change of slide starts the time over, whoever made it.
 *
 * The time does not run while something is open over the slide, the screen is black, a pen is
 * drawing or the tab is hidden, and starts over when that ends: the room would see the slide
 * turn under what it is looking at. On the last slide of a deck that does not loop it does
 * nothing until the reader goes back. `seconds` is null while it must not run.
 */
export function useAutoAdvance({
  controller,
  seconds,
  loop,
  pane,
}: {
  controller: DeckController | null;
  seconds: number | null;
  loop: boolean;
  /** The deck pane, where the black screen shows. */
  pane: RefObject<HTMLElement | null>;
}): void {
  useEffect(() => {
    if (!controller || seconds === null) return;
    let since = performance.now();
    let drawing: number | null = null;
    const restart = () => {
      since = performance.now();
    };
    const held = () =>
      drawing !== null ||
      document.visibilityState === "hidden" ||
      inTheWay() ||
      pane.current?.querySelector(".reveal.paused") != null;
    const tick = setInterval(() => {
      if (held()) return restart();
      if (performance.now() - since < seconds * 1000) return;
      if (!loop && controller.current()?.index === controller.slides().length - 1) return;
      controller.next();
      restart();
    }, TICK_MS);
    // A stroke: a pointer down on the pen's layer, or a pen down on the deck with no tool.
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (
        target.closest(".docwalk-annotate") ||
        (event.pointerType === "pen" && pane.current?.contains(target))
      )
        drawing = event.pointerId;
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== drawing) return;
      drawing = null;
      restart();
    };
    // A hidden tab's timers are slowed, so the tick that last saw it hidden can be long ago.
    document.addEventListener("visibilitychange", restart);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    const unsubscribe = controller.onChange(restart);
    return () => {
      clearInterval(tick);
      unsubscribe();
      document.removeEventListener("visibilitychange", restart);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
    };
  }, [controller, seconds, loop, pane]);
}
