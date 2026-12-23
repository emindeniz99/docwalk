import { MessageSquarePlus } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { Button } from "react-aria-components";
import { m } from "../paraglide/messages.js";
import { COARSE_POINTER } from "../editor/choice";
import "./controls.css";

/** Screen pixels between the words and the button. */
const GAP = 8;
/**
 * The same on a touch screen, where the browser hangs its selection handles below the words and
 * its own menu (Copy, Look up) above them.
 */
const TOUCH_BELOW = 36;
const TOUCH_ABOVE = 64;

/**
 * "Comment", beside the words a reader selected (decision 208): below them, else
 * above, inside the pane they are in. With room on neither side it stays away
 * rather than cover the words; the shortcut and the palette still work.
 */
export function SelectionButton({ range, onPress }: { range: Range; onPress: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = box.current;
      const start = range.startContainer;
      const from = start instanceof Element ? start : start.parentElement;
      const pane = from?.closest(".docwalk-deck-pane, .docwalk-document-pane");
      if (!el || !pane) return;
      const words = range.getBoundingClientRect();
      const room = pane.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = el;
      const touch = matchMedia(COARSE_POINTER).matches;
      const below = words.bottom + (touch ? TOUCH_BELOW : GAP);
      const above = words.top - (touch ? TOUCH_ABOVE : GAP) - height;
      const seen = words.height > 0 && words.bottom > room.top && words.top < room.bottom;
      const top = below + height <= room.bottom ? below : above >= room.top ? above : null;
      el.style.visibility = seen && top !== null ? "visible" : "hidden";
      const left = words.left + words.width / 2 - width / 2;
      el.style.left = `${Math.max(room.left + GAP, Math.min(left, room.right - width - GAP))}px`;
      el.style.top = `${top ?? 0}px`;
    };
    place();
    // The deck scales after a resize, and its pane changes size without one.
    const later = () => requestAnimationFrame(place);
    const observer = new ResizeObserver(later);
    observer.observe(document.documentElement);
    const start = range.startContainer;
    const pane = (start instanceof Element ? start : start.parentElement)?.closest("section, main");
    if (pane) observer.observe(pane);
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", later);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", later);
    };
  }, [range]);
  return (
    // A press takes the selection away in some engines before the click arrives; this keeps it.
    <div ref={box} className="docwalk-selection-comment" onMouseDown={(e) => e.preventDefault()}>
      <Button
        className="docwalk-button"
        aria-label={m.comments_on_selection()}
        aria-keyshortcuts="Control+Alt+M Meta+Alt+M"
        onPress={onPress}
      >
        <MessageSquarePlus size={16} aria-hidden="true" />
        {m.comments_on_selection_short()}
      </Button>
    </div>
  );
}
