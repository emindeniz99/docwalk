import { useEffect, useEffectEvent, type RefObject } from "react";

/**
 * Escape for an Exit button whose tooltip names the key: Exit on the slides
 * (decision 133) and Exit on the presented map (decisions 154 and 178).
 *
 * An open tooltip closes on Escape from a capture listener on document and
 * stops the key there, so neither the app's Escape out of presenting nor the
 * map pane's laser ever sees it. A listener on the same node still runs:
 * while the tooltip is open, that Escape goes to `onEscape` here. With
 * `onButton`, so does an Escape pressed on the button itself, for a button
 * that sits outside the element whose own keys would take it. A key a drawing
 * tool or the whiteboard claimed first (window capture, decision 110) arrives
 * marked handled and is left alone. The key stops here, once: an open tooltip
 * stops it anyway, and an Escape pressed on the button would go on to the
 * app's Escape, which ends the presenting even when `onEscape` only turned the
 * map's laser off.
 */
export function useExitEscape(
  button: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: () => void,
  { onButton = false }: { onButton?: boolean } = {},
): void {
  const escape = useEffectEvent(onEscape);
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const tooltipOpen = button.current?.hasAttribute("aria-describedby") ?? false;
      const pressedOn = onButton && event.target === button.current;
      if (event.key !== "Escape" || event.defaultPrevented || !(tooltipOpen || pressedOn)) return;
      event.stopPropagation();
      escape();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [active, button, onButton]);
}
