import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { DeckController } from "../deck/controller";
import type { AnchorIndex } from "./anchors";
import { commentAt, isShown, paintWords, type MarkedWords } from "./quoteMarks";
import { quoteOf, quoteRanges } from "./quoteText";
import type { Anchor, DocComment } from "./types";

/** A selection changes with every pixel of a drag; it is read once it rests this long. */
const REST_MS = 200;
/** Late changes to a page (code colours that arrive after it shows) replace the text nodes in the ranges. */
const REPAINT_MS = 50;

/** The words a reader selected, as an anchor, and where they stand on screen. */
export interface PickedWords {
  anchor: Anchor;
  range: Range;
}

/**
 * Words on the page and comments on them (decision 208): reads the reader's
 * selection into an anchor, tints the words of open comments, and opens the
 * comment under a click on its words.
 */
export function useTextComments({
  controller,
  article,
  index,
  comments,
  active,
  enabled,
  picking,
  onPick,
  onOpen,
}: {
  controller: DeckController | null;
  /** The document view's last finished render; it may have left the page since. */
  article: { el: HTMLElement } | null;
  index: AnchorIndex;
  comments: readonly DocComment[];
  /** The words in hand: those being commented on, or those the panel was asked to show. */
  active: Anchor | null;
  /** False for the audience: no tint, no button. */
  enabled: boolean;
  /** False while a pen tool or the whiteboard takes the pointer. */
  picking: boolean;
  onPick: (anchor: Anchor) => void;
  onOpen: (comment: DocComment) => void;
}) {
  const surfaces = useCallback(
    () =>
      [article?.el.isConnected ? article.el : null, controller?.stage() ?? null].filter(
        (el) => el !== null,
      ),
    [article, controller],
  );

  // ---- The tint ------------------------------------------------------------
  const marked = useRef<MarkedWords[]>([]);
  useEffect(() => {
    const quoted = comments.filter(
      (c) => !c.resolved && c.anchor.kind === "heading" && c.anchor.quote,
    );
    const inHand = active?.kind === "heading" && active.quote ? [active] : [];
    if (!enabled || (quoted.length === 0 && inHand.length === 0)) {
      marked.current = [];
      return paintWords([], []);
    }
    const on = surfaces();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = () => {
      timer = undefined;
      const drawn = on.map((el) =>
        quoteRanges(el, index, [...quoted.map((c) => c.anchor), ...inHand]),
      );
      marked.current = drawn.flatMap((ranges) =>
        quoted.flatMap((comment, i) => (ranges[i]?.length ? [{ comment, ranges: ranges[i] }] : [])),
      );
      paintWords(
        marked.current,
        drawn.flatMap((ranges) => ranges.slice(quoted.length).flat()),
      );
    };
    // A task of its own: an edit draws the deck in this one. The last tint stays until then.
    timer = setTimeout(paint);
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(paint, REPAINT_MS);
    });
    for (const el of on) observer.observe(el, { childList: true, subtree: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [enabled, surfaces, index, comments, active]);
  useEffect(() => () => paintWords([], []), []);

  const openAt = useEffectEvent((event: MouseEvent) => {
    // A control does its own work: the heading's marker leads to the comments on its words.
    if (!picking || (event.target as Element).closest("a, button, summary")) return;
    if (getSelection()?.isCollapsed === false) return;
    const comment = commentAt(marked.current, event.clientX, event.clientY);
    if (!comment) return;
    // Words in a table or a code block: the rest of the block opens its focus view (87).
    event.stopPropagation();
    onOpen(comment);
  });
  useEffect(() => {
    if (!enabled) return;
    const on = surfaces();
    const click = (event: MouseEvent) => openAt(event);
    for (const el of on) el.addEventListener("click", click, true);
    return () => {
      for (const el of on) el.removeEventListener("click", click, true);
    };
  }, [enabled, surfaces]);

  // ---- The selection -------------------------------------------------------
  const [picked, setPicked] = useState<PickedWords | null>(null);
  const can = enabled && picking;
  /** The words selected now, or `null` when they take no comment. */
  const read = useCallback((): PickedWords | null => {
    const selection = getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0).cloneRange();
    if (!isShown(range)) return null;
    const surface = surfaces().find((el) => el.contains(range.startContainer));
    const anchor = surface ? quoteOf(range, surface, index) : null;
    return anchor && { anchor, range };
  }, [surfaces, index]);

  // Words picked on a page that was rebuilt or left, or before a pen was taken up, are gone.
  const [seen, setSeen] = useState({ can, read });
  if (seen.can !== can || seen.read !== read) {
    setSeen({ can, read });
    setPicked(null);
  }
  useEffect(() => {
    if (!can) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // The palette's search field takes the selection; its command is about these words.
        if (document.activeElement?.closest('[role="dialog"]')) return;
        setPicked(read());
      }, REST_MS);
    };
    onChange();
    document.addEventListener("selectionchange", onChange);
    // The words of a slide that is no longer shown are still selected, out of sight.
    const stop = controller?.onChange(onChange);
    return () => {
      clearTimeout(timer);
      stop?.();
      document.removeEventListener("selectionchange", onChange);
    };
  }, [can, read, controller]);

  const pick = useCallback(() => {
    // The selection may be younger than the wait above, and the button still at the last one.
    const words = read() ?? picked;
    if (!words) return;
    setPicked(null);
    onPick(words.anchor);
  }, [picked, read, onPick]);

  // Ctrl/⌘+Alt+M, as document editors have it. By key position, because Option+M types µ on a
  // Mac, or by letter, because M sits elsewhere on AZERTY and Turkish F.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || !event.altKey) return;
    if (event.code !== "KeyM" && event.key.toLowerCase() !== "m") return;
    // Typed in a text box: AltGr+M is Ctrl+Alt+M on Windows, and words still selected on the page
    // must not replace those the comment in the box is about.
    const { target } = event;
    if (target instanceof Element && target.closest("input, textarea, [contenteditable]")) return;
    // The selection may be younger than the wait above.
    const words = can ? read() : null;
    if (!words) return;
    event.preventDefault();
    setPicked(null);
    onPick(words.anchor);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  return { picked, pick };
}
