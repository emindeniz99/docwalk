import { ChevronRight, FileText, Trash } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Disclosure, DisclosurePanel, Heading } from "react-aria-components";
import { ariaLocale, useLocale, type Locale } from "../i18n/locale";
import { m } from "../paraglide/messages.js";
import { IconButton } from "../shell/IconButton";
import type { Workspace } from "./useWorkspace";
import "./workspace.css";

/** When a draft was edited last, in the UI language's format. */
export const draftTime = (edited: number, locale: Locale) =>
  new Intl.DateTimeFormat(ariaLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(
    edited,
  );

/**
 * The drafts other than the open one (decision 237), above Files in the
 * sidebar. It is a section of its own because Files is hidden where the
 * browser has no workspace, and it shows only when there is a draft to open,
 * so the sidebar of a single-document session looks as before.
 */
export function DraftsPanel({ workspace: w }: { workspace: Workspace }) {
  const locale = useLocale();
  const { drafts, dialog } = w;
  const [isExpanded, setExpanded] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  /**
   * The row whose button was pressed. Opening or deleting a draft takes its
   * row away, and focus must not fall to the page with it (WCAG 2.4.3): it
   * goes to the row that takes the place of a deleted one, else to the panel.
   */
  const pressed = useRef<{ at: number; deletes: boolean } | null>(null);
  const settled = dialog === null;
  useEffect(() => {
    const from = pressed.current;
    if (!settled || !from) return;
    // One frame later than the modal's own restore, which keeps the focus after Cancel.
    const frame = requestAnimationFrame(() => {
      pressed.current = null;
      if (document.activeElement && document.activeElement !== document.body) return;
      const rows = panel.current?.querySelectorAll<HTMLElement>(".docwalk-drafts-open");
      const row = from.deletes ? (rows?.[from.at] ?? rows?.[from.at - 1]) : null;
      const next =
        row ??
        panel.current?.querySelector<HTMLElement>(".docwalk-files-trigger") ??
        document.querySelector<HTMLElement>(
          ".docwalk-files-trigger, .docwalk-outline [role='option']",
        );
      next?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [settled, drafts]);

  if (drafts.length === 0) return null;
  return (
    <Disclosure
      ref={panel}
      className="docwalk-files docwalk-drafts"
      isExpanded={isExpanded}
      onExpandedChange={setExpanded}
    >
      <div className="docwalk-files-head">
        <Heading level={2} className="docwalk-files-heading">
          <Button slot="trigger" className="docwalk-files-trigger">
            <ChevronRight size={14} aria-hidden="true" className="docwalk-files-caret" />
            <span className="docwalk-overline">{m.drafts()}</span>
            <span className="docwalk-files-root">{drafts.length}</span>
          </Button>
        </Heading>
      </div>
      <DisclosurePanel className="docwalk-files-panel">
        <ul aria-label={m.drafts()} className="docwalk-drafts-list">
          {drafts.map((draft, at) => (
            <li key={draft.id} className="docwalk-drafts-row">
              <Button
                className="docwalk-drafts-open"
                onPress={() => {
                  pressed.current = { at, deletes: false };
                  w.openDraft(draft.id);
                }}
              >
                <FileText size={15} aria-hidden="true" className="docwalk-files-icon" />
                <span className="docwalk-drafts-text">
                  <span className="docwalk-files-name">{draft.title}</span>{" "}
                  {draft.edited !== null && (
                    <time dateTime={new Date(draft.edited).toISOString()}>
                      {draftTime(draft.edited, locale)}
                    </time>
                  )}
                </span>
              </Button>
              <IconButton
                label={m.drafts_delete({ title: draft.title })}
                className="docwalk-icon-button docwalk-files-action"
                onPress={() => {
                  pressed.current = { at, deletes: true };
                  w.setDialog({ kind: "delete-draft", draft });
                }}
              >
                <Trash size={15} aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      </DisclosurePanel>
    </Disclosure>
  );
}
