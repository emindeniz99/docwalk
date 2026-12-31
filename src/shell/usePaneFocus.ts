import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { View } from "./view";

/**
 * A view chosen from the command palette takes the keys, or the arrows would do nothing until a
 * click: the map's pane or the document's gets the focus once the palette has given its own back
 * and the pane is on the page (the map's code is a lazy part). The reader may move the focus while
 * that code loads, and then it stays where they put it. A click on a view tab does not come here.
 */
export function usePaneFocus(view: View, paletteOpen: boolean): (next: View) => void {
  // Where the palette gives its focus back to: read before the palette takes it, which it does in
  // a passive effect.
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (paletteOpen) opener.current = document.activeElement;
  }, [paletteOpen]);
  const [asked, setAsked] = useState<{ view: View } | null>(null);
  // Left again before the pane came: a later visit by a view tab must not take the focus.
  if (asked && asked.view !== view) setAsked(null);
  useEffect(() => {
    if (!asked) return;
    let observer: MutationObserver | undefined;
    const settle = () => {
      const take = () => {
        // A section, so the placeholder shown while the map loads is not it.
        const pane = document.querySelector<HTMLElement>(`section.docwalk-${asked.view}-pane`);
        if (!pane) return false;
        const focused = document.activeElement;
        // Behind an open dialog the pane is inert, and this does nothing.
        if (focused === document.body || focused === opener.current)
          pane.focus({ preventScroll: true });
        return true;
      };
      if (take()) return;
      observer = new MutationObserver(() => {
        if (take()) observer?.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    };
    // React Aria gives the palette's focus back a frame after it closes: wait two.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(settle);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [asked]);
  return useCallback((next: View) => {
    if (next === "document" || next === "map") setAsked({ view: next });
  }, []);
}
