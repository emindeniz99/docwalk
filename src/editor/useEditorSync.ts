import { useCallback, useEffect, useMemo, useRef } from "react";
import type { DeckController, SlideInfo } from "../deck/controller";
import type { Locale } from "../i18n/locale";
import { m } from "../paraglide/messages.js";
import type { SectionPlan } from "../sectioning/sectionize";
import type { View } from "../shell/view";
import { parseViewerUrl } from "../url/state";
import type { EditorDiagnostic } from "./types";

/**
 * Between the editor and the deck: slide notes as editor diagnostics, and the
 * preview following the editor's cursor.
 */
export function useEditorSync({
  controller,
  documentId,
  plan,
  slides,
  sectionLines,
  view,
  locale,
}: {
  controller: DeckController | null;
  /** Changes when another document is shown (useDocument's `openedId`). */
  documentId: number;
  plan: SectionPlan;
  slides: SlideInfo[];
  sectionLines: Map<string, number>;
  view: View;
  locale: Locale;
}) {
  // Notes on slides become editor diagnostics at their section's source line.
  // Until the deck rebuilds, its slides are those of the text before the last
  // edit: a slide whose section the edit removed has no line, and its note
  // waits for the rebuild instead of landing on line 1.
  const diagnostics = useMemo<EditorDiagnostic[]>(
    () =>
      slides.flatMap((sl) => {
        const line = sectionLines.get(sl.sectionId);
        if (!sl.flagged || line === undefined) return [];
        const note = sl.note ?? m.app_slide_has_note();
        return [
          {
            line,
            message: m.app_slide_diagnostic(
              { number: sl.index + 1, address: sl.address, note },
              { locale },
            ),
            severity: "warning" as const,
          },
        ];
      }),
    [slides, sectionLines, locale],
  );

  // The preview follows the cursor while editing. The editor reports a line
  // only when it changes, and a heading just typed is not a section until the
  // edit has been paginated and the deck rebuilt: the last line is matched
  // again then, and followed if its section is not the one followed last
  // (so a level switch or a write elsewhere leaves a browsed preview alone).
  // `browsed`: the reader chose a section since, which a rebuild under way does not undo.
  // `doc`: whose line it is. Another document opens on its first slide, and its editor on line 1
  // with no report; the last document's line would name some section in the middle of it.
  const cursor = useRef<{
    doc: number;
    line: number;
    section: string | null;
    browsed: boolean;
  } | null>(null);
  const followCursor = useCallback(
    (moved: boolean) => {
      const at = cursor.current;
      if (!controller || !at || at.doc !== documentId) return;
      let target: string | null = null;
      for (const sec of plan.sections) if (sec.line <= at.line) target = sec.id;
      const { browsed } = at;
      at.browsed = false;
      if (!target || (!moved && target === at.section)) return;
      if (browsed || controller.current()?.sectionId === target || controller.goTo(target)) {
        at.section = target;
      }
    },
    [controller, documentId, plan],
  );
  const onCursorLine = useCallback(
    (line: number) => {
      const section = cursor.current?.doc === documentId ? cursor.current.section : null;
      cursor.current = { doc: documentId, line, section, browsed: false };
      followCursor(true);
    },
    [documentId, followCursor],
  );
  useEffect(() => {
    if (view === "edit") followCursor(false);
    // The editor remounts on return to Edit and reports its line again.
    else cursor.current = null;
  }, [view, followCursor]);

  const onBrowse = useCallback(() => {
    if (cursor.current) cursor.current.browsed = true;
  }, []);

  // A link on a slide and an address typed or gone Back to are the reader's choice too (decision
  // 272). Without this a deck rebuilt after they asked went to the cursor instead. The outline and
  // the palette call `onBrowse` themselves.
  useEffect(() => {
    const onAddress = () => {
      if (parseViewerUrl(new URL(window.location.href)).address !== null) onBrowse();
    };
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element).closest?.('.reveal a[href^="#"]')) onBrowse();
    };
    window.addEventListener("hashchange", onAddress);
    window.addEventListener("popstate", onAddress);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("hashchange", onAddress);
      window.removeEventListener("popstate", onAddress);
      window.removeEventListener("click", onClick, true);
    };
  }, [onBrowse]);

  return { diagnostics, onCursorLine, onBrowse };
}
