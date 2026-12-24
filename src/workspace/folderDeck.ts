/**
 * A folder deck (decision 215): the Markdown files of one workspace folder
 * as one read-only document. Nothing is written; the files stay the only
 * copy. Loaded when a reader opens one, not with the page.
 */
import { MAX_DOCUMENT_BYTES, type FolderDeckSource, type LoadedDocument } from "../inputs/types";
import { m } from "../paraglide/messages.js";
import { joinFiles } from "../sectioning/joinFiles";
import { WorkspaceError } from "./errors";
import { markdownPathsIn, readText } from "./fs";
import { baseName } from "./names";

/** Which folder a deck shows. */
export type DeckPlace = Pick<FolderDeckSource, "root" | "folder" | "path">;

export interface DeckFile {
  path: string;
  text: string;
}

/**
 * The files of the deck at `path`, in deck order. Throws when one cannot be
 * read, when there are none, or when together they are larger than one
 * document may be: a deck with a file missing would look complete.
 */
export async function readDeckFiles(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<DeckFile[]> {
  const files: DeckFile[] = [];
  let bytes = 0;
  for (const file of await markdownPathsIn(root, path)) {
    const { text } = await readText(root, file);
    bytes += new Blob([text]).size;
    if (bytes > MAX_DOCUMENT_BYTES) {
      throw new WorkspaceError(m.ws_deck_too_large({ mb: MAX_DOCUMENT_BYTES / 1024 / 1024 }));
    }
    files.push({ path: file, text });
  }
  if (files.length === 0) throw new WorkspaceError(m.ws_deck_empty());
  return files;
}

/** The files as one document, named after their folder; `handle` is the root they were read from. */
export function deckDocument(
  files: readonly DeckFile[],
  handle: FileSystemDirectoryHandle,
  where: DeckPlace,
): LoadedDocument {
  const { markdown, lines, levels } = joinFiles(
    files.map(({ path, text }) => ({ name: baseName(path), text })),
  );
  return {
    markdown,
    source: {
      kind: "folder-deck",
      ...where,
      // The browser workspace's own directory has a name no reader gave it.
      name: where.path !== "" ? baseName(where.path) : where.root === "folder" ? handle.name : "",
      files: files.map(({ path }, i) => ({ path, line: lines[i]! })),
      levels,
    },
  };
}

export const sameDeckFiles = (a: readonly DeckFile[], b: readonly DeckFile[]): boolean =>
  a.length === b.length && a.every((f, i) => f.path === b[i]!.path && f.text === b[i]!.text);
