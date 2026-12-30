import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";
import { isTextEntry, OVERLAY } from "../annotate/useAnnotationShortcuts";
import type { DeckController } from "../deck/controller";
import { useOverviewShortcut } from "../deck/useOverviewShortcut";
import type { View } from "./view";

/** What a clicker sends: the next and the previous slide, and a black screen. */
const CLICKER_KEYS = new Set(["PageDown", "PageUp", ".", "b", "B"]);

/**
 * The app's own keys: O for the slide overview, Mod+K for the command
 * palette, and Escape out of present mode or out of presenting the map; and, while the slides are
 * presented, the clicker's keys from wherever focus is. The annotation keys live in
 * useAnnotationShortcuts.
 */
export function useAppKeys({
  follow,
  controller,
  view,
  deckRef,
  openOverview,
  setPaletteOpen,
  show,
  leaveMap,
}: {
  follow: boolean;
  controller: DeckController | null;
  view: View;
  deckRef: RefObject<HTMLDivElement | null>;
  openOverview: () => void;
  setPaletteOpen: Dispatch<SetStateAction<boolean>>;
  show: (next: View | ((v: View) => View)) => void;
  /** Ends presenting the map, which is the map view in the window again (decision 154). */
  leaveMap: () => void;
}) {
  // O opens the slide overview: anywhere while presenting, from the deck pane while editing.
  // The document view and the map hide the deck pane.
  useOverviewShortcut(
    openOverview,
    !follow && controller !== null && view !== "document" && view !== "map",
    view === "present" ? undefined : deckRef,
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!follow && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      // Without fullscreen (refused on iOS, in iframes, or headless) Escape is
      // the only way out of present mode, so handle it here too. The pen and
      // laser claim Escape first while a tool is active.
      // reveal marks Escape as handled (its binding is a no-op), so do not test defaultPrevented here.
      if (e.key === "Escape") {
        if (document.fullscreenElement) void document.exitFullscreen();
        else {
          show((v) => (v === "present" ? "edit" : v));
          // The presented map is still the map view: Escape ends the presenting, nothing more.
          leaveMap();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show, follow, setPaletteOpen, leaveMap]);

  // reveal.js takes keys only while focus is inside the deck. Presenting, focus also sits on a
  // tool the presenter clicked, or nowhere: a diagram or code block that had it, back from its
  // full-screen view, is gone from the page with the next slide, and a dialog that closes after
  // a rebuild has no deck to give it back to. The clicker went dead there. In the capture phase,
  // so reveal.js still hears the key that brought focus back. A text field and an open dialog,
  // menu or list keep their keys, and so does the browser (Ctrl+Page Down is its next tab).
  useEffect(() => {
    if (view !== "present") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const focused = document.activeElement;
      const lost = focused === null || focused === document.body;
      if (lost ? e.key === "Tab" : !CLICKER_KEYS.has(e.key)) return;
      if (isTextEntry(focused) || focused?.closest(`.reveal, ${OVERLAY}`)) return;
      deckRef.current?.querySelector<HTMLElement>(".reveal")?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [view, deckRef]);
}
