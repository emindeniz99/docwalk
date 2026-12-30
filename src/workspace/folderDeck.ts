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

/** What a folder holds for its deck. */
export interface DeckContents {
  files: DeckFile[];
  /** Why each file that could not be read is left out: a deck without it would look complete. */
  leftOut: string[];
}

/**
 * The files of the deck at `path`, in deck order. Throws when none can be
 * read, or when together they are larger than one document may be.
 */
export async function readDeckFiles(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<DeckContents> {
  const files: DeckFile[] = [];
  const leftOut: string[] = [];
  let bytes = 0;
  for (const file of await markdownPathsIn(root, path)) {
    let text: string;
    try {
      ({ text } = await readText(root, file));
    } catch (error) {
      // `readText` words every failure, with the file's path.
      leftOut.push((error as WorkspaceError).message);
      continue;
    }
    bytes += new Blob([text]).size;
    if (bytes > MAX_DOCUMENT_BYTES) {
      throw new WorkspaceError(m.ws_deck_too_large({ mb: MAX_DOCUMENT_BYTES / 1024 / 1024 }));
    }
    files.push({ path: file, text });
  }
  if (files.length === 0) throw new WorkspaceError(leftOut[0] ?? m.ws_deck_empty());
  return { files, leftOut };
}

/** The files as one document, named after their folder; `handle` is the root they were read from. */
export function deckDocument(
  { files, leftOut }: DeckContents,
  handle: FileSystemDirectoryHandle,
  where: DeckPlace,
): LoadedDocument {
  // The browser workspace's own directory has a name no reader gave it.
  const name =
    where.path !== "" ? baseName(where.path) : where.root === "folder" ? handle.name : "";
  const { markdown, lines, levels } = joinFiles(
    files.map(({ path, text }) => ({ name: baseName(path), text })),
    name,
  );
  return {
    markdown,
    source: {
      kind: "folder-deck",
      ...where,
      name,
      files: files.map(({ path }, i) => ({ path, line: lines[i]! })),
      leftOut,
      levels,
    },
  };
}

export const sameContents = (a: DeckContents, b: DeckContents): boolean =>
  a.files.length === b.files.length &&
  a.files.every((f, i) => f.path === b.files[i]!.path && f.text === b.files[i]!.text) &&
  a.leftOut.join() === b.leftOut.join();
