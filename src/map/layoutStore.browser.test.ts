import { describe, expect, test, vi } from "vitest";
import { OPEN_TIMEOUT_MS } from "../comments/store";
import { LAYOUT_DB, openLayoutStore, pageLayoutStore } from "./layoutStore";
import type { LayoutProblem, LayoutStore } from "./savedLayout";

/**
 * Map layouts in the real IndexedDB (decision 158). "Reload" here is what a
 * page reload does to the store: a new store on a new connection reads what
 * the last one wrote.
 */

const DOC = "sha256:map-browser-test";

/** Each test gets a database of its own: the test files share one origin's IndexedDB. */
const freshDb = () => `docwalk-map-test-${crypto.randomUUID()}`;

/** Runs `act` on the database's `layouts` store outside the code under test, as another writer would. */
async function raw<T>(name: string, act: (layouts: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("layouts", "readwrite");
      const req = act(tx.objectStore("layouts"));
      tx.addEventListener("complete", () => resolve(req.result));
      tx.addEventListener("abort", () => reject(tx.error));
    });
  } finally {
    db.close();
  }
}

const places = new Map([
  ["intro", { x: 1400, y: 0 }],
  ["goals", { x: 0, y: 5000 }],
]);
const ids = new Set(["intro", "goals", "risks"]);

describe("the IndexedDB layout store", () => {
  test("a layout written by one store is read by a new store on the same database", async () => {
    const db = freshDb();
    const first = await openLayoutStore(vi.fn(), db);
    await first.write(DOC, places, ids);
    const second = await openLayoutStore(vi.fn(), db);
    expect(await second.read(DOC)).toEqual(places);
    expect(await second.read("sha256:other")).toEqual(new Map());
    // The record holds the moved frames only, under the document key.
    expect(await raw(db, (layouts) => layouts.get(DOC))).toEqual({
      doc: DOC,
      frames: [
        { id: "intro", x: 1400, y: 0 },
        { id: "goals", x: 0, y: 5000 },
      ],
    });
  });

  test("a record that fails the schema reads as no layout, and the next write replaces it", async () => {
    // A same-origin script, an older build or a damaged profile can put anything in the store.
    const db = freshDb();
    const store = await openLayoutStore(vi.fn(), db);
    await raw(db, (layouts) =>
      layouts.put({ doc: DOC, frames: [{ id: "intro", x: -5, y: 0 }], html: "<img src=x>" }),
    );
    expect(await store.read(DOC)).toEqual(new Map());
    await store.write(DOC, places, ids);
    expect(await store.read(DOC)).toEqual(places);
    expect(await raw(db, (layouts) => layouts.get(DOC))).not.toHaveProperty("html");
  });

  test("clear deletes the document's record and no other", async () => {
    const db = freshDb();
    const store = await openLayoutStore(vi.fn(), db);
    await store.write(DOC, places, ids);
    await store.write("sha256:other", places, ids);
    await store.clear(DOC);
    expect(await store.read(DOC)).toEqual(new Map());
    expect(await raw(db, (layouts) => layouts.get(DOC))).toBeUndefined();
    expect(await store.read("sha256:other")).toEqual(places);
  });

  test("two stores on one document: the last write wins, whole", async () => {
    // Two tabs of one document (decision 158): no merge, the later layout replaces the earlier.
    const db = freshDb();
    const one = await openLayoutStore(vi.fn(), db);
    const two = await openLayoutStore(vi.fn(), db);
    await one.write(DOC, places, ids);
    await two.write(DOC, new Map([["risks", { x: 3000, y: 3000 }]]), ids);
    expect(await one.read(DOC)).toEqual(new Map([["risks", { x: 3000, y: 3000 }]]));
    await one.write(DOC, new Map([["intro", { x: 7, y: 7 }]]), ids);
    expect(await two.read(DOC)).toEqual(new Map([["intro", { x: 7, y: 7 }]]));
  });

  test("the page's store is one store, opened again once its database was closed under it", async () => {
    // One store for every map of the page; clearing the site's data must not end saving for good.
    const first = await pageLayoutStore(true);
    expect(await pageLayoutStore(true)).toBe(first);
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(LAYOUT_DB);
      req.addEventListener("success", resolve);
      req.addEventListener("blocked", resolve);
    });
    const next = await pageLayoutStore(true);
    expect(next).not.toBe(first);
    await next.write(DOC, places, ids);
    expect(await (await openLayoutStore(vi.fn())).read(DOC)).toEqual(places);
    await next.clear(DOC);
  });

  test("a write past the frame cap stores the first 500 and reports `full`", async () => {
    const db = freshDb();
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const store = await openLayoutStore(onProblem, db);
    const many = new Map(Array.from({ length: 501 }, (_, i) => [`f${i}`, { x: i, y: 0 }] as const));
    await store.write(DOC, many, new Set(many.keys()));
    const reloaded = await openLayoutStore(vi.fn(), db);
    expect([...(await reloaded.read(DOC)).keys()]).toEqual([...many.keys()].slice(0, 500));
    expect(onProblem.mock.calls).toEqual([["full"]]);
  });
});

/**
 * Stands in for an IndexedDB whose open never answers (Safari on iOS 14.6 and
 * macOS 11.4 shipped one), and lets the test answer it late.
 */
function silentOpen() {
  const listeners = new Map<string, () => void>();
  const db = { close: vi.fn<() => void>(), addEventListener: () => {} };
  const request = {
    result: db,
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
  };
  const open = vi
    .spyOn(IDBFactory.prototype, "open")
    .mockImplementation(() => request as unknown as IDBOpenDBRequest);
  return { db, open, answer: () => listeners.get("success")?.() };
}

describe("an IndexedDB that never answers", () => {
  test("gives a memory store after OPEN_TIMEOUT_MS, and closes a database that opens later (decision 186)", async () => {
    // The map must not wait forever for its layout: places then last for the page (row 158).
    const { db, open, answer } = silentOpen();
    vi.useFakeTimers();
    try {
      let store: LayoutStore | null = null;
      void openLayoutStore(vi.fn(), freshDb()).then((s) => (store = s));
      await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS - 100);
      expect(store).toBeNull();
      await vi.advanceTimersByTimeAsync(100);
      expect(store).not.toBeNull();
      await store!.write(DOC, places, ids);
      expect(await store!.read(DOC)).toEqual(places);
      // A database that opens after that is closed, so it holds up no other tab.
      answer();
      expect(db.close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      open.mockRestore();
    }
  });
});
