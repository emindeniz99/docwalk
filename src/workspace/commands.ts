import { m } from "../paraglide/messages.js";
import type { Command } from "../shell/CommandPalette";
import { getAppLocale } from "../i18n/locale";
import { draftTime } from "./DraftsPanel";
import { baseName } from "./names";
import { offersDeck } from "./types";
import type { Workspace } from "./useWorkspace";

/**
 * Workspace entries for the ⌘K palette; none when the browser has neither
 * OPFS nor the folder picker. The drafts (decision 237) come first and stay
 * even then.
 */
export function workspaceCommands(w: Workspace): Command[] {
  const drafts = w.drafts.map(({ id, title, edited }) => ({
    id: `open-${id}`,
    label:
      edited === null
        ? m.drafts_open({ title })
        : m.drafts_open_edited({ title, time: draftTime(edited, getAppLocale()) }),
    run: () => w.openDraft(id),
  }));
  if (!w.available) return drafts;
  const usable = w.listing !== null;
  return [
    ...drafts,
    ...(w.source ? [{ id: "ws-save", label: m.ws_cmd_save(), run: () => void w.save() }] : []),
    ...(usable
      ? [
          {
            id: "ws-new-file",
            label: m.ws_cmd_new_file(),
            run: () => w.setDialog({ kind: "new-file", dir: w.currentDir }),
          },
          {
            id: "ws-new-folder",
            label: m.ws_cmd_new_folder(),
            run: () => w.setDialog({ kind: "new-folder", dir: w.currentDir }),
          },
          {
            id: "ws-new-project",
            label: m.ws_cmd_new_project(),
            run: () => w.setDialog({ kind: "new-project" }),
          },
          ...(offersDeck(w.listing, w.currentDir)
            ? [
                {
                  id: "ws-deck",
                  label: m.ws_cmd_deck({
                    name: baseName(w.currentDir) || w.rootName,
                  }),
                  run: () => w.openDeck(w.currentDir),
                },
              ]
            : []),
          { id: "ws-export", label: m.ws_cmd_export(), run: () => void w.exportZip() },
        ]
      : []),
    ...(w.supported.folder
      ? [{ id: "ws-open-folder", label: m.ws_cmd_open_folder(), run: () => void w.openFolder() }]
      : []),
  ];
}
