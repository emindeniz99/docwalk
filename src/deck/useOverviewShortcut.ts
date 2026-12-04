import { useEffect, useEffectEvent, type RefObject } from "react";
import { isTextEntry, OVERLAY } from "../annotate/useAnnotationShortcuts";
import { inFocusView } from "./focusView";

/**
 * True when a key press asks for the slide overview: a plain O outside text
 * entry and outside an open dialog or menu, as for the pen letters. The
 * palette's Autocomplete copies each key typed in its box onto its menu; O on
 * that copy must not open the overview, or the box loses the letter.
 */
export function isOverviewKey(event: KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === "o" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.isComposing &&
    !isTextEntry(event.target) &&
    !inFocusView(event.target) &&
    !(event.target instanceof Element && event.target.closest(OVERLAY))
  );
}

/**
 * O opens the slide overview. Presenting, it works anywhere outside an open
 * dialog or menu; in the edit view
 * only while focus is in `scope` (the deck pane), so O stays a letter in the
 * outline's type-ahead and in the editor. reveal.js's own O overview is
 * switched off in Deck.tsx; this one is keyboard navigable and named.
 */
export function useOverviewShortcut(
  open: () => void,
  enabled: boolean,
  scope?: RefObject<HTMLElement | null>,
): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (scope && !(event.target instanceof Node && scope.current?.contains(event.target))) return;
    if (!isOverviewKey(event)) return;
    event.preventDefault();
    open();
  });

  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [enabled]);
}
