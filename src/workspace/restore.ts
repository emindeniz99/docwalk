import type { LoadedDocument } from "../inputs/types";
import type { DeckPlace } from "./folderDeck";
import { readText } from "./fs";
import { lastEditsSettled } from "./lastEdits";
import { opfsSupported, queryWrite } from "./platform";
import { folderId, loadFolderHandle, opfsRoot, type OpenFile } from "./store";

/**
 * Reopens the workspace file or folder deck a previous visit showed, or returns `null` when
 * it is gone, unreadable, or in a local folder whose permission must be asked
 * for again (that needs a click, so the file panel offers "Reconnect").
 */
export async function restoreFile(open: OpenFile): Promise<LoadedDocument | null> {
  try {
    if (open.root === "opfs") {
      if (!opfsSupported()) return null;
      const root = await opfsRoot();
      await lastEditsSettled(root);
      if (open.deck) return await deck(root, { root: "opfs", folder: null, path: open.path });
      const { text } = await readText(root, open.path);
      return { markdown: text, source: { kind: "workspace", root: "opfs", path: open.path } };
    }
    const handle = await loadFolderHandle();
    if (!handle || (await queryWrite(handle)) !== "granted") return null;
    const folder = await folderId(handle);
    if (open.deck) return await deck(handle, { root: "folder", folder, path: open.path });
    const { text } = await readText(handle, open.path);
    return {
      markdown: text,
      source: { kind: "workspace", root: "folder", folder, path: open.path },
    };
  } catch {
    return null;
  }
}

/** The folder deck at `where` (decision 215), whose code only a reader who opened one loads. */
async function deck(handle: FileSystemDirectoryHandle, where: DeckPlace): Promise<LoadedDocument> {
  const { deckDocument, readDeckFiles } = await import("./folderDeck");
  return deckDocument(await readDeckFiles(handle, where.path), handle, where);
}
