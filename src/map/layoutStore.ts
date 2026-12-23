/**
 * Map layouts in IndexedDB (decision 158): a database of their own, one
 * record per document key, so a drop rewrites one record and a reset deletes
 * it. Nothing leaves the browser (rule 8).
 *
 * IndexedDB can be missing (some private modes), blocked or silent (an open
 * that never answers, decision 186); then layouts live in memory for this
 * page, as saved marks do. What a read returns is checked in savedLayout.ts.
 */
import { OPEN_TIMEOUT_MS } from "../comments/store";
import {
  layoutStore,
  memoryLayoutStore,
  type LayoutBackend,
  type LayoutProblem,
  type LayoutStore,
} from "./savedLayout";

export const LAYOUT_DB = "docwalk-map";
const DB_VERSION = 1;
const LAYOUTS = "layouts";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB request failed")));
  });
}

function openDb(name: string, onClosed: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    // An open that never answers counts as no IndexedDB (decision 186).
    let givenUp = false;
    const timer = setTimeout(() => {
      givenUp = true;
      reject(new Error("IndexedDB open did not answer"));
    }, OPEN_TIMEOUT_MS);
    req.addEventListener("upgradeneeded", () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LAYOUTS)) db.createObjectStore(LAYOUTS, { keyPath: "doc" });
    });
    req.addEventListener("success", () => {
      clearTimeout(timer);
      // This page went on without it: an open connection would only hold up other tabs.
      if (givenUp) {
        req.result.close();
        return;
      }
      // Let another tab upgrade or delete the database instead of blocking it forever.
      req.result.addEventListener("versionchange", () => {
        req.result.close();
        onClosed();
      });
      // The browser closed it: the reader cleared this site's data.
      req.result.addEventListener("close", onClosed);
      resolve(req.result);
    });
    req.addEventListener("error", () => {
      clearTimeout(timer);
      reject(req.error ?? new Error("IndexedDB open failed"));
    });
    req.addEventListener("blocked", () => {
      clearTimeout(timer);
      reject(new Error("IndexedDB open blocked"));
    });
  });
}

function idbBackend(db: IDBDatabase): LayoutBackend {
  /**
   * A write counts once its transaction commits: a full disk aborts the
   * transaction after the request itself has succeeded.
   */
  const write = (act: (layouts: IDBObjectStore) => void) =>
    new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LAYOUTS, "readwrite");
      try {
        act(tx.objectStore(LAYOUTS));
        // Ends the transaction now. Left to itself it ends after the request's event, which a
        // page that closes right after an arrow key never runs, and the write is dropped.
        tx.commit();
      } catch (error) {
        tx.abort();
        throw error;
      }
      tx.addEventListener("complete", () => resolve());
      tx.addEventListener("error", () => reject(tx.error ?? new Error("IndexedDB write failed")));
      tx.addEventListener("abort", () => reject(tx.error ?? new Error("IndexedDB write aborted")));
    });
  return {
    get: (doc) => request(db.transaction(LAYOUTS, "readonly").objectStore(LAYOUTS).get(doc)),
    put: (record) => write((layouts) => layouts.put(record)),
    delete: (doc) => write((layouts) => layouts.delete(doc)),
  };
}

/**
 * Opens the IndexedDB layout store, or a memory store when IndexedDB is
 * unavailable. `onProblem` hears of a layout it does not save, as in
 * `layoutStore`, and `onClosed` runs when the database is closed under the store.
 */
export async function openLayoutStore(
  onProblem: (problem: LayoutProblem) => void,
  name = LAYOUT_DB,
  onClosed = () => {},
): Promise<LayoutStore> {
  try {
    if (typeof indexedDB === "undefined") return memoryLayoutStore(onProblem);
    return layoutStore(idbBackend(await openDb(name, onClosed)), onProblem);
  } catch {
    return memoryLayoutStore(onProblem);
  }
}

/** Told of a layout a page's store does not save: the app of the map mounted last. */
let onPageProblem: (problem: LayoutProblem) => void = () => {};
const tellPage = (problem: LayoutProblem) => onPageProblem(problem);
let saved: Promise<LayoutStore> | null = null;
let unidentified: LayoutStore | null = null;

/**
 * The page's layout store, opened once: it outlives the map, so places that
 * are not saved last until the page closes and not until the reader looks at
 * another view (decision 158). A database closed under it (site data cleared,
 * another tab's upgrade) is opened again for the next map. A document with no
 * lasting identity gets the memory store.
 */
export function pageLayoutStore(hasIdentity: boolean): Promise<LayoutStore> {
  if (hasIdentity)
    return (saved ??= openLayoutStore(tellPage, LAYOUT_DB, () => {
      saved = null;
    }));
  return Promise.resolve((unidentified ??= memoryLayoutStore(tellPage)));
}

/** Who hears of a layout the page's stores do not save, from now on. */
export function onLayoutProblem(tell: (problem: LayoutProblem) => void): void {
  onPageProblem = tell;
}
