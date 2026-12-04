import { afterEach, describe, expect, test, vi } from "vitest";
import { memoryStore, openCommentStore } from "./store";
import { MAX_COMMENTS, MAX_TOMBSTONES, type DocComment } from "./types";

/**
 * Comments live only in the browser (decision 55), so IndexedDB is their one
 * copy: they must survive reopening the database, stay apart per document,
 * and a damaged record must read as "no comments", not crash the app.
 */

const names: string[] = [];
function dbName() {
  const name = `docwalk-comments-test-${crypto.randomUUID()}`;
  names.push(name);
  return name;
}
afterEach(() => {
  for (const n of names.splice(0)) indexedDB.deleteDatabase(n);
});

const comment: DocComment = {
  id: "c1",
  anchor: { kind: "heading", slug: "goals" },
  text: "Keep this",
  created: 1,
  updated: 1,
  resolved: false,
};

describe("IndexedDB comment store", () => {
  test("comments survive closing and reopening the store, kept apart per document", async () => {
    const name = dbName();
    const first = await openCommentStore(name);
    expect(first.persistent).toBe(true);
    await first.save("sha256:a", [comment]);
    await first.save("url:https://example.com/b.md", [{ ...comment, id: "c2" }]);

    const again = await openCommentStore(name);
    expect(await again.load("sha256:a")).toEqual([comment]);
    expect((await again.load("url:https://example.com/b.md")).map((c) => c.id)).toEqual(["c2"]);
    expect(await again.load("sha256:unknown")).toEqual([]);
  });

  test("deleting the last comment leaves no record behind", async () => {
    const name = dbName();
    const store = await openCommentStore(name);
    await store.save("k", [comment]);
    await store.save("k", []);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(name);
      req.addEventListener("success", () => resolve(req.result));
    });
    const count = await new Promise<number>((resolve) => {
      const req = db.transaction("documents").objectStore("documents").count();
      req.addEventListener("success", () => resolve(req.result));
    });
    db.close();
    expect(count).toBe(0);
  });

  test("a record another build or a damaged profile wrote reads as no comments", async () => {
    const name = dbName();
    const store = await openCommentStore(name);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(name);
      req.addEventListener("success", () => resolve(req.result));
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction("documents", "readwrite");
      tx.objectStore("documents").put({
        key: "bad",
        comments: [{ id: "<x>", text: 42 }],
      });
      tx.addEventListener("complete", () => resolve());
    });
    db.close();
    expect(await store.load("bad")).toEqual([]);
  });

  test("one bad comment in a record is dropped alone; the document's other comments still load", async () => {
    // Refusing the whole record read as "no comments", and the next save wrote
    // that short list over it: one bad timestamp cost every comment for good.
    const name = dbName();
    const store = await openCommentStore(name);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(name);
      req.addEventListener("success", () => resolve(req.result));
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction("documents", "readwrite");
      tx.objectStore("documents").put({
        key: "mixed",
        comments: [comment, { ...comment, id: "c2", updated: 8640000000000001 }],
      });
      tx.addEventListener("complete", () => resolve());
    });
    db.close();
    expect(await store.load("mixed")).toEqual([comment]);
  });

  test("the draft alias points a reloaded draft at the comments it had", async () => {
    const store = await openCommentStore(dbName());
    expect(await store.getAlias("draft")).toBeNull();
    await store.setAlias("draft", "url:https://example.com/a.md");
    expect(await store.getAlias("draft")).toBe("url:https://example.com/a.md");
  });
});

describe("merging into the stored record (decisions 65 and 95)", () => {
  const second = { ...comment, id: "c2", text: "From the other tab" };

  test("a second tab's stale list neither overwrites the first tab's comments nor revives its deletions", async () => {
    const name = dbName();
    const tabOne = await openCommentStore(name);
    const tabTwo = await openCommentStore(name);
    await tabOne.merge("k", { comments: [comment, second], deleted: [] });
    // Tab two loaded both comments. Tab one deletes c1 and adds c3; tab two never hears of it.
    const stale = await tabTwo.read("k");
    const third = { ...comment, id: "c3", text: "Tab one adds" };
    await tabOne.merge("k", { comments: [third], deleted: [{ id: "c1", deleted: 5 }] });
    // Tab two edits c2 from its stale list and saves it whole.
    const edited = { ...second, text: "Edited in tab two", updated: 9 };
    const stored = await tabTwo.merge("k", {
      comments: stale.comments.map((c) => (c.id === "c2" ? edited : c)),
      deleted: stale.deleted,
    });
    expect(stored.comments.map((c) => [c.id, c.text]).toSorted()).toEqual([
      ["c2", "Edited in tab two"],
      ["c3", "Tab one adds"],
    ]);
    expect(stored.deleted).toEqual([{ id: "c1", deleted: 5 }]);
    expect(await tabOne.read("k")).toEqual(stored);
  });

  test("tombstones are stored beside the comments and survive reopening", async () => {
    const name = dbName();
    const first = await openCommentStore(name);
    await first.merge("k", { comments: [], deleted: [{ id: "gone", deleted: 7 }] });
    const again = await openCommentStore(name);
    expect(await again.read("k")).toEqual({ comments: [], deleted: [{ id: "gone", deleted: 7 }] });
    // A record with only tombstones has no comments to load.
    expect(await again.load("k")).toEqual([]);
  });

  test("the time a comment's text last changed survives a merge and reopening (decisions 171 and 185)", async () => {
    // The store reads every record through the schema, which drops unknown
    // keys: a field it does not know would be gone after the first reload.
    const name = dbName();
    const reopened = { ...comment, id: "r", updated: 4, edited: 1 };
    const changed = { ...second, updated: 6, edited: 6 };
    await (await openCommentStore(name)).merge("k", { comments: [reopened, changed], deleted: [] });
    const again = await openCommentStore(name);
    expect(await again.read("k")).toEqual({ comments: [reopened, changed], deleted: [] });
  });

  test("a record written before tombstones existed reads with none", async () => {
    const name = dbName();
    const store = await openCommentStore(name);
    await store.save("k", [comment]);
    expect(await store.read("k")).toEqual({ comments: [comment], deleted: [] });
  });

  test("save replaces the comments and keeps the tombstones; remove deletes the whole record", async () => {
    const store = await openCommentStore(dbName());
    await store.merge("k", { comments: [comment], deleted: [{ id: "gone", deleted: 7 }] });
    await store.save("k", [second]);
    expect(await store.read("k")).toEqual({
      comments: [second],
      deleted: [{ id: "gone", deleted: 7 }],
    });
    await store.remove("k");
    expect(await store.read("k")).toEqual({ comments: [], deleted: [] });
  });

  test("a bad tombstone in a record is dropped alone, like a bad comment", async () => {
    const name = dbName();
    const store = await openCommentStore(name);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(name);
      req.addEventListener("success", () => resolve(req.result));
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction("documents", "readwrite");
      tx.objectStore("documents").put({
        key: "k",
        comments: [comment],
        deleted: [
          { id: "ok", deleted: 3 },
          { id: "<x>", deleted: 3 },
          { id: "late", deleted: -1 },
        ],
      });
      tx.addEventListener("complete", () => resolve());
    });
    db.close();
    expect(await store.read("k")).toEqual({
      comments: [comment],
      deleted: [{ id: "ok", deleted: 3 }],
    });
  });

  test("a merge that would pass the comment cap is refused and writes nothing", async () => {
    const store = await openCommentStore(dbName());
    const many = Array.from({ length: MAX_COMMENTS }, (_, i) => ({ ...comment, id: `m${i}` }));
    await store.merge("k", { comments: many, deleted: [] });
    await expect(store.merge("k", { comments: [second], deleted: [] })).rejects.toThrow(
      "per-document cap",
    );
    expect((await store.read("k")).comments).toHaveLength(MAX_COMMENTS);
  });

  test("a record keeps at most MAX_TOMBSTONES tombstones, the newest", async () => {
    const store = await openCommentStore(dbName());
    const deleted = Array.from({ length: MAX_TOMBSTONES + 10 }, (_, i) => ({
      id: `t${i}`,
      deleted: i + 1,
    }));
    const stored = await store.merge("k", { comments: [], deleted });
    expect(stored.deleted).toHaveLength(MAX_TOMBSTONES);
    expect(stored.deleted.at(-1)?.deleted).toBe(11);
  });

  test("the memory store merges the same way", async () => {
    const store = memoryStore();
    await store.merge("k", { comments: [comment], deleted: [] });
    const stored = await store.merge("k", {
      comments: [second],
      deleted: [{ id: "c1", deleted: 5 }],
    });
    expect(stored).toEqual({ comments: [second], deleted: [{ id: "c1", deleted: 5 }] });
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

test("an open that never answers gives a memory store after 5 seconds (decision 186)", async () => {
  // The comments then never got a key, and the annotation layer, which waits for
  // the document's marks under that key, never came up: no pen, no laser.
  const { db, open, answer } = silentOpen();
  vi.useFakeTimers();
  try {
    let store: Awaited<ReturnType<typeof openCommentStore>> | null = null;
    void openCommentStore(dbName()).then((s) => (store = s));
    await vi.advanceTimersByTimeAsync(4900);
    expect(store).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(store).not.toBeNull();
    expect(store!.persistent).toBe(false);
    // A database that opens after that is closed, so it holds up no other tab.
    answer();
    expect(db.close).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    open.mockRestore();
  }
});

test("without IndexedDB the memory store still works and says it is not persistent", async () => {
  const store = memoryStore();
  await store.save("k", [comment]);
  expect(await store.load("k")).toEqual([comment]);
  expect(store.persistent).toBe(false);
});

describe("refused texts (decision 200)", () => {
  // A refusal must outlive the page, or the same link asks again; it must not
  // outlive its comment, or the record keeps growing with ids nobody has.
  const second = { ...comment, id: "c2", text: "Another" };

  for (const [kind, open] of [
    ["IndexedDB", () => openCommentStore(dbName())],
    ["memory", async () => memoryStore()],
  ] as const) {
    test(`${kind}: a refusal is kept for a comment the record holds, and a later one replaces it`, async () => {
      const store = await open();
      await store.save("k", [comment, second]);
      await store.refuse("k", [
        { id: "c1", sig: "abc" },
        { id: "nobody-has-it", sig: "123" },
      ]);
      await store.refuse("k", [{ id: "c2", sig: "def" }]);
      await store.refuse("k", [{ id: "c1", sig: "f00" }]);
      expect((await store.refusals("k")).toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
        { id: "c1", sig: "f00" },
        { id: "c2", sig: "def" },
      ]);
      // The refusals are no comments and no tombstones: what `read` gives (and a link or a file is built from) is unchanged.
      expect(await store.read("k")).toEqual({ comments: [comment, second], deleted: [] });
    });

    test(`${kind}: a write keeps only the refusals of comments it still holds`, async () => {
      const store = await open();
      await store.save("k", [comment, second]);
      await store.refuse("k", [
        { id: "c1", sig: "abc" },
        { id: "c2", sig: "def" },
      ]);
      // An edit saved by this tab or another keeps them.
      await store.merge("k", {
        comments: [{ ...comment, text: "Edited", updated: 2 }],
        deleted: [],
      });
      expect(await store.refusals("k")).toHaveLength(2);
      // A deletion takes its comment's refusal with it.
      await store.merge("k", { comments: [], deleted: [{ id: "c2", deleted: 9 }] });
      expect(await store.refusals("k")).toEqual([{ id: "c1", sig: "abc" }]);
      await store.remove("k");
      expect(await store.refusals("k")).toEqual([]);
    });
  }

  test("refusals survive reopening; a bad entry is dropped alone, and a record without the field has none", async () => {
    const name = dbName();
    const first = await openCommentStore(name);
    await first.save("k", [comment, second]);
    await first.refuse("k", [{ id: "c1", sig: "abc" }]);
    expect(await (await openCommentStore(name)).refusals("k")).toEqual([{ id: "c1", sig: "abc" }]);

    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(name);
      req.addEventListener("success", () => resolve(req.result));
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction("documents", "readwrite");
      tx.objectStore("documents").put({
        key: "hand-made",
        comments: [comment, second],
        refused: [{ id: "c1", sig: "<b>" }, { id: "c2", sig: "def" }, "junk"],
      });
      // What a build before 200 writes on its next save of a record that had refusals.
      tx.objectStore("documents").put({ key: "k", comments: [comment, second], deleted: [] });
      tx.addEventListener("complete", () => resolve());
    });
    db.close();
    const again = await openCommentStore(name);
    expect(await again.refusals("hand-made")).toEqual([{ id: "c2", sig: "def" }]);
    expect(await again.refusals("k")).toEqual([]);
  });

  test("a move from a legacy key keeps the refusals stored under the new key", async () => {
    const store = await openCommentStore(dbName());
    await store.save("new", [comment]);
    await store.refuse("new", [{ id: "c1", sig: "abc" }]);
    await store.save("old", [second]);
    await store.move("old", "new");
    expect(await store.refusals("new")).toEqual([{ id: "c1", sig: "abc" }]);
  });
});
