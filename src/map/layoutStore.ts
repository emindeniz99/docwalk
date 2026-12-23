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

function openDb(name: string): Promise<IDBDatabase> {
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
      req.result.addEventListener("versionchange", () => req.result.close());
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
      } catch (error) {
        tx.abort();
        throw error;
      }
      tx.addEventListener("complete", () => resolve());
      tx.addEventListener("error", () => reject(tx.error ?? new Error("IndexedDB write failed")));
      tx.addEventListener("abort", () => reject(tx.error ?? new Error("IndexedDB write aborted")));
    });
  return {
    persistent: true,
    get: (doc) => request(db.transaction(LAYOUTS, "readonly").objectStore(LAYOUTS).get(doc)),
    put: (record) => write((layouts) => layouts.put(record)),
    delete: (doc) => write((layouts) => layouts.delete(doc)),
  };
}

/**
 * Opens the IndexedDB layout store, or a memory store when IndexedDB is
 * unavailable. `onProblem` hears of a layout it does not save, as in
 * `layoutStore`.
 */
export async function openLayoutStore(
  onProblem: (problem: LayoutProblem) => void,
  name = LAYOUT_DB,
): Promise<LayoutStore> {
  try {
    if (typeof indexedDB === "undefined") return memoryLayoutStore(onProblem);
    return layoutStore(idbBackend(await openDb(name)), onProblem);
  } catch {
    return memoryLayoutStore(onProblem);
  }
}
