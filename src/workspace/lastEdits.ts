/**
 * The last edits of a browser-workspace file when its page closes (decision
 * 229). A write to the origin private file system that a closing page starts
 * is lost in every engine, and one to IndexedDB in WebKit; `localStorage` is
 * written before the page goes. So the text an autosave still owes goes there,
 * and the next page puts it into the file before it opens anything.
 */
import * as v from "valibot";
import { cyrb53 } from "../comments/anchors";
import { MAX_DOCUMENT_BYTES } from "../inputs/types";
import { kindAt, readText, saveText } from "./fs";
import { safeArchivePath, uniqueName } from "./names";
import { withWriteLock } from "./tabs";

const PREFIX = "docwalk.workspace.last-edits:";
/** One record per page: two tabs can close at once. */
const OWN_KEY = PREFIX + crypto.randomUUID();

/** An autosave that has not reached the file. */
export interface OwedWrite {
  path: string;
  text: string;
  /** The file's text when the edits began. */
  base: string;
}

const RecordSchema = v.array(
  v.object({
    path: v.pipe(v.string(), v.maxLength(4096)),
    text: v.pipe(v.string(), v.maxLength(MAX_DOCUMENT_BYTES)),
    /** Hashes of the texts the file may hold if nobody else wrote it. */
    known: v.array(v.string()),
  }),
);
type Kept = v.InferOutput<typeof RecordSchema>[number];

/** Keeps the writes still owed, oldest first. Returns false when the browser did not take them. */
export function keepLastEdits(owed: readonly OwedWrite[]): boolean {
  const files = new Map<string, Kept>();
  for (const { path, text, base } of owed) {
    // A write under way may have replaced the base already, so its text is known too.
    const earlier = files.get(path);
    const known = [...(earlier ? [...earlier.known, cyrb53(earlier.text)] : []), cyrb53(base)];
    files.set(path, { path, text, known });
  }
  try {
    if (files.size > 0) localStorage.setItem(OWN_KEY, JSON.stringify([...files.values()]));
    return true;
  } catch {
    return false;
  }
}

/** The writes this page owed have reached their files, or their text is on screen with a question. */
export function dropLastEdits(): void {
  try {
    localStorage.removeItem(OWN_KEY);
  } catch {
    // Without storage nothing was kept.
  }
}

/** `path`, or `plan 2.md` for a `plan.md` that is there. */
async function freePath(root: FileSystemDirectoryHandle, path: string): Promise<string> {
  const taken = new Set<string>();
  let free = path;
  while ((await kindAt(root, free)) !== null) {
    taken.add(free);
    free = uniqueName(path, taken);
  }
  return free;
}

/**
 * Puts the edits an earlier page kept into their files. A file that changed or
 * went since then is left as it is, and the edits go into a new file beside
 * it: `copies` names those for the notice.
 */
export async function settleLastEdits(
  root: FileSystemDirectoryHandle,
): Promise<{ path: string; copy: string }[]> {
  const copies: { path: string; copy: string }[] = [];
  let keys: string[];
  try {
    keys = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX) && key !== OWN_KEY);
  } catch {
    return copies;
  }
  for (const key of keys) {
    await withWriteLock(async () => {
      // Read under the lock: another tab that opened at the same moment may have settled it.
      const raw = localStorage.getItem(key);
      const record = v.safeParse(RecordSchema, raw === null ? [] : parse(raw));
      for (const { path, text, known } of record.success ? record.output : []) {
        if (safeArchivePath(path) !== path) continue;
        const now = await readText(root, path).then(
          (file) => file.text,
          () => null,
        );
        if (now === text) continue;
        const target =
          now !== null && known.includes(cyrb53(now)) ? path : await freePath(root, path);
        await saveText(root, target, text);
        if (target !== path || now === null) copies.push({ path, copy: target });
      }
      localStorage.removeItem(key);
      // A full storage keeps the record for the next visit.
    }).catch(() => undefined);
  }
  return copies;
}

let settled: ReturnType<typeof settleLastEdits> | null = null;
/** `settleLastEdits` once per page: the start-up that reopens a file and the workspace both wait for it. */
export function lastEditsSettled(root: FileSystemDirectoryHandle) {
  return (settled ??= settleLastEdits(root));
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}
