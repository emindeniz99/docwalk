/**
 * The workspace (decisions 57, 58): Markdown files and folders kept either in
 * the origin private file system (OPFS) or in a local folder the user picked.
 * Both are `FileSystemDirectoryHandle`s, so one set of file operations
 * (src/workspace/fs.ts) serves both; what differs is the policy around them:
 * the browser workspace autosaves, a local folder saves only when asked and
 * reloads when the file changes on disk.
 */

import type { DocumentSource } from "../inputs/types";
import { isMarkdownName, isWithin } from "./names";

/** Where workspace files live: the browser's private file system, or a folder on disk. */
export type WorkspaceRoot = "opfs" | "folder";

/** A workspace file as a document source; a local one names its folder. */
export type WorkspaceSource = Extract<DocumentSource, { kind: "workspace" }>;

export interface WorkspaceNode {
  /** Slash-separated path from the root, e.g. `notes/plan.md`. Also the tree key. */
  path: string;
  name: string;
  kind: "file" | "directory";
  children?: WorkspaceNode[];
}

/** The entries of the folder at `path` (`""` is the top); none when the listing lacks it. */
function entriesIn(nodes: readonly WorkspaceNode[], path: string): readonly WorkspaceNode[] {
  if (path === "") return nodes;
  const holder = nodes.find((n) => isWithin(path, n.path));
  if (!holder?.children) return [];
  return holder.path === path ? holder.children : entriesIn(holder.children, path);
}

/** Whether the folder at `path` holds Markdown files enough for one deck (decision 215). */
export function offersDeck(listing: WorkspaceListing | null, path: string): boolean {
  const files = entriesIn(listing?.nodes ?? [], path).filter((n) => n.kind === "file");
  return files.filter((n) => isMarkdownName(n.name)).length > 1;
}

/** A listing, and whether it stopped early because the folder is very large. */
export interface WorkspaceListing {
  nodes: WorkspaceNode[];
  truncated: boolean;
}

/** Most entries a listing walks; a picked folder can be a whole repository. */
export const MAX_LISTED_ENTRIES = 5000;
