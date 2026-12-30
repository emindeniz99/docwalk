import { m } from "../paraglide/messages.js";
import type { Workspace } from "../workspace/useWorkspace";
import { isDocumentName } from "./load";

export interface Drop {
  /** The one that is opened, or refused: the first file docwalk reads, else the first of all. */
  file: File;
  kind: "file" | "zip" | "folder";
  /** Whether other files or folders came with it, which are left unopened. */
  others: boolean;
}

/**
 * What a drop holds; null for dragged text or a link. It reads the items, which a browser empties
 * once the drop event returns, so call it from the handler itself. A folder is in `files` like a
 * file, and only its entry tells them apart.
 */
export function readDrop(data: DataTransfer): Drop | null {
  const dropped = [...data.items].flatMap((item) => {
    const file = item.kind === "file" ? item.getAsFile() : null;
    if (!file) return [];
    return [{ file, folder: item.webkitGetAsEntry?.()?.isDirectory === true }];
  });
  const chosen = dropped.find((d) => !d.folder && isDocumentName(d.file.name)) ?? dropped[0];
  if (!chosen) return null;
  const { file, folder } = chosen;
  const kind = folder ? "folder" : /\.zip$/i.test(file.name) ? "zip" : "file";
  return { file, kind, others: dropped.length > 1 };
}

/**
 * What to say about a drop that is not taken in, a folder or a zip dropped while presenting:
 * which item of the Files menu takes it. Null where the menu has none, and the drop is then
 * refused like any file docwalk does not read.
 */
export function dropRefusal(
  kind: "zip" | "folder",
  workspace: Pick<Workspace, "supported" | "listing" | "folderName">,
): string | null {
  if (kind === "folder" && workspace.supported.folder) {
    const open =
      workspace.folderName === null ? m.ws_cmd_open_folder() : m.ws_open_another_folder();
    return m.drop_folder({ action: open });
  }
  // Import zip is greyed out until there are files to import into, and with none there is no menu.
  if (workspace.listing === null) return null;
  const action = m.ws_import_zip();
  return kind === "zip" ? m.drop_zip({ action }) : m.drop_folder_zip({ action });
}
