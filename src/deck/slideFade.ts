import { useEffect, useRef } from "react";
import type { DeckController } from "./controller";

/**
 * The fade between slides (decision 274). reveal.js keeps `transition: "none"`,
 * so the slide changes at once for everything that reads it: the counter, the
 * address, the marks, a focus view, the next key press. What fades is a blank
 * of the slide's colour over the new slide (styles.css, `.docwalk-slide::before`),
 * and the marks layer with it, which would otherwise show ahead of its slide.
 * reveal.js's own fade keeps both slides half drawn for its length, with the
 * stage showing through them in the card frame.
 */

const FADE_MS = 200;

function fadeIn(stage: HTMLElement): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const timing = { duration: FADE_MS, easing: "ease-out" };
  stage
    .querySelector(":scope > section.present .docwalk-slide")
    ?.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, pseudoElement: "::before" });
  for (const marks of stage.querySelectorAll(":scope > :is(.docwalk-annotate, .docwalk-mirror)"))
    marks.animate([{ opacity: 0 }, { opacity: 1 }], timing);
}

/** Fades each change of slide in while `on`. */
export function useSlideFade(controller: DeckController | null, on: boolean): void {
  // The slide last shown, by address. It outlives a rebuild, whose new deck
  // starts on its first slide and is then put back on this one: no change to show.
  const last = useRef<string | null>(null);
  // The talk is over: the next one starts on a slide that is just there.
  useEffect(() => {
    if (!on) last.current = null;
  }, [on]);

  useEffect(() => {
    if (!on || !controller) return;
    let subscribing = true;
    return controller.onChange((slide) => {
      // onChange reports the slide on show at once; only what follows is a change.
      if (subscribing) {
        subscribing = false;
        last.current ??= slide.address;
        return;
      }
      if (slide.address === last.current) return;
      last.current = slide.address;
      fadeIn(controller.stage());
    });
  }, [on, controller]);
}
