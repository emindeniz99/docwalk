import { describe, expect, test, vi } from "vitest";
import { MAX_PLACE, placeFrames } from "./layout";
import {
  MAX_LAYOUT_FRAMES,
  MAX_LAYOUT_KEY_CHARS,
  type LayoutBackend,
  type LayoutProblem,
  type LayoutRecord,
  layoutStore,
  memoryLayoutStore,
  pruneToMap,
  readLayout,
} from "./savedLayout";

/**
 * Stored map layouts (decision 158). What comes back from IndexedDB is input
 * like any other (rule 5): another build, a damaged profile or a script on the
 * same origin may have written it. A record that fails the strict schema reads
 * as no layout, so the map falls back to its column.
 */

const DOC = "sha256:map";
const record = (over: Record<string, unknown> = {}) => ({
  doc: DOC,
  frames: [
    { id: "intro", x: 0, y: 0 },
    { id: "goals", x: 1400, y: 784 },
  ],
  ...over,
});
const withFrame = (frame: Record<string, unknown>) =>
  record({ frames: [{ id: "intro", x: 0, y: 0 }, frame] });
const frames = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `f${i}`, x: i, y: 0 }));
const placesOf = (count: number) =>
  new Map(frames(count).map(({ id, x, y }) => [id, { x, y }] as const));
const idsOf = (count: number) => new Set(frames(count).map((f) => f.id));

describe("the stored layout's schema (decision 158)", () => {
  test("a valid record reads as its places", () => {
    expect(readLayout(DOC, record())).toEqual(
      new Map([
        ["intro", { x: 0, y: 0 }],
        ["goals", { x: 1400, y: 784 }],
      ]),
    );
  });

  test("the edges of every cap pass: 500 frames, MAX_PLACE, an id of 200 code points, a key of 4096 characters", () => {
    expect(readLayout(DOC, record({ frames: frames(MAX_LAYOUT_FRAMES) })).size).toBe(500);
    expect(readLayout(DOC, withFrame({ id: "a", x: MAX_PLACE, y: MAX_PLACE })).get("a")).toEqual({
      x: MAX_PLACE,
      y: MAX_PLACE,
    });
    // Code points, not UTF-16 units: 200 mathematical letters are 400 units.
    const long = "𝐀".repeat(200);
    expect(readLayout(DOC, withFrame({ id: long, x: 1, y: 1 })).has(long)).toBe(true);
    const key = "k".repeat(MAX_LAYOUT_KEY_CHARS);
    expect(readLayout(key, record({ doc: key })).size).toBe(2);
    expect(readLayout(DOC, record({ frames: [] }))).toEqual(new Map());
  });

  test.each([
    ["an extra key on the record", record({ html: "<img src=x>" })],
    ["an extra key on a frame", withFrame({ id: "a", x: 1, y: 1, w: 3 })],
    ["a negative coordinate", withFrame({ id: "a", x: -1, y: 0 })],
    ["a fractional coordinate", withFrame({ id: "a", x: 1, y: 0.5 })],
    ["a coordinate past MAX_PLACE", withFrame({ id: "a", x: 0, y: 2 ** 20 + 1 })],
    ["NaN", withFrame({ id: "a", x: Number.NaN, y: 0 })],
    ["Infinity", withFrame({ id: "a", x: Number.POSITIVE_INFINITY, y: 0 })],
    ["a coordinate as a string", withFrame({ id: "a", x: "1", y: 0 })],
    ["an id of 201 code points", withFrame({ id: "a".repeat(201), x: 1, y: 1 })],
    ["an id with a slash", withFrame({ id: "a/1", x: 1, y: 1 })],
    ["an empty id", withFrame({ id: "", x: 1, y: 1 })],
    ["a frame missing y", withFrame({ id: "a", x: 1 })],
    ["501 frames", record({ frames: frames(MAX_LAYOUT_FRAMES + 1) })],
    ["frames that are no list", record({ frames: { intro: { x: 0, y: 0 } } })],
    ["no doc", record({ doc: undefined })],
    ["a record of another document", record({ doc: "sha256:other" })],
  ])("%s reads as no layout", (_name, stored) => {
    expect(readLayout(DOC, stored)).toEqual(new Map());
  });

  test("a doc key of 4097 characters reads as no layout", () => {
    const key = "k".repeat(MAX_LAYOUT_KEY_CHARS + 1);
    expect(readLayout(key, record({ doc: key }))).toEqual(new Map());
  });

  test("nothing stored, or something that is no record, reads as no layout", () => {
    for (const stored of [undefined, null, "layout", 7, [], [record()]]) {
      expect(readLayout(DOC, stored)).toEqual(new Map());
    }
  });
});

describe("pruneToMap", () => {
  test("drops the ids the map no longer has and keeps the rest, leaving its input alone", () => {
    const places = new Map([
      ["a", { x: 1, y: 2 }],
      ["gone", { x: 3, y: 4 }],
      ["b", { x: 5, y: 6 }],
    ]);
    const kept = pruneToMap(places, new Set(["a", "b", "new"]));
    expect(kept).toEqual(
      new Map([
        ["a", { x: 1, y: 2 }],
        ["b", { x: 5, y: 6 }],
      ]),
    );
    expect(places.size).toBe(3);
  });
});

/** A backend whose records a test can read, apart from what the store keeps for the page. */
function recording() {
  const stored = new Map<string, LayoutRecord>();
  const backend: LayoutBackend = {
    get: async (doc) => stored.get(doc),
    put: async (kept) => {
      stored.set(kept.doc, structuredClone(kept));
    },
    delete: async (doc) => {
      stored.delete(doc);
    },
  };
  return { backend, stored };
}

describe("the store over a backend", () => {
  test("round-trips a layout and clears it, for this page only", async () => {
    const store = memoryLayoutStore(vi.fn());
    expect(await store.read(DOC)).toEqual(new Map());
    const places = new Map([
      ["a", { x: 1400, y: 0 }],
      ["b", { x: 0, y: 3000 }],
    ]);
    await store.write(DOC, places, new Set(["a", "b"]));
    expect(await store.read(DOC)).toEqual(places);
    expect(await store.read("sha256:other")).toEqual(new Map());
    await store.clear(DOC);
    expect(await store.read(DOC)).toEqual(new Map());
  });

  test("a write replaces the whole layout and keeps only the ids the map has", async () => {
    const store = memoryLayoutStore(vi.fn());
    await store.write(DOC, placesOf(3), idsOf(3));
    await store.write(
      DOC,
      new Map([
        ["f1", { x: 9, y: 9 }],
        ["gone", { x: 1, y: 1 }],
      ]),
      idsOf(3),
    );
    expect(await store.read(DOC)).toEqual(new Map([["f1", { x: 9, y: 9 }]]));
  });

  test("a heading renamed back before the next write gets its place again: only a write prunes", async () => {
    const store = memoryLayoutStore(vi.fn());
    await store.write(DOC, new Map([["b", { x: 2000, y: 0 }]]), new Set(["a", "b"]));
    // "## B" became "## C": the map has no b, and the read keeps b's place all the same.
    const read = await store.read(DOC);
    expect(read.get("b")).toEqual({ x: 2000, y: 0 });
    const renamed = placeFrames([[{ id: "a" }, { id: "c" }]], new Map(), read).frames;
    expect(renamed.map((f) => f.x)).toEqual([0, 0]);
    // Renamed back before anything was written: b is where the reader put it.
    const back = placeFrames([[{ id: "a" }, { id: "b" }]], new Map(), read).frames;
    expect(back[1]).toMatchObject({ id: "b", x: 2000, y: 0 });
    // A write while the heading is still "C" drops b for good.
    await store.write(DOC, read, new Set(["a", "c"]));
    expect(await store.read(DOC)).toEqual(new Map());
  });

  test("past 500 frames the ones moved first keep saving, the rest last for the page, and `full` is told once per document", async () => {
    // Refusing the whole layout lost every later move of a frame that was already saved.
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const { backend, stored } = recording();
    const store = layoutStore(backend, onProblem);
    const ids = idsOf(MAX_LAYOUT_FRAMES + 1);
    await store.write(DOC, placesOf(MAX_LAYOUT_FRAMES), ids);
    expect(stored.get(DOC)?.frames).toHaveLength(500);
    expect(onProblem).not.toHaveBeenCalled();

    const over = placesOf(MAX_LAYOUT_FRAMES + 1);
    await store.write(DOC, over, ids);
    over.set("f3", { x: 77, y: 88 });
    await store.write(DOC, over, ids);
    expect(stored.get(DOC)?.frames).toHaveLength(500);
    expect(stored.get(DOC)?.frames[3]).toEqual({ id: "f3", x: 77, y: 88 });
    expect(stored.get(DOC)?.frames.some((f) => f.id === "f500")).toBe(false);
    expect(await store.read(DOC), "this page still has every move").toEqual(over);
    expect(onProblem.mock.calls).toEqual([["full"]]);

    // Pruned to the map first: 501 places of which the map has 500 fit.
    await store.write(DOC, over, idsOf(MAX_LAYOUT_FRAMES));
    expect(await store.read(DOC)).toEqual(readLayout(DOC, stored.get(DOC)));
    expect(onProblem).toHaveBeenCalledTimes(1);

    await store.write("sha256:other", over, ids);
    expect(onProblem.mock.calls).toEqual([["full"], ["full"]]);
  });

  test("a key over 4096 characters writes nothing and reports `full`; the empty key writes nothing and says nothing", async () => {
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const { backend, stored } = recording();
    const store = layoutStore(backend, onProblem);
    const key = "k".repeat(MAX_LAYOUT_KEY_CHARS + 1);
    await store.write(key, placesOf(1), idsOf(1));
    expect(stored.size).toBe(0);
    expect(await store.read(key), "it lasts for the page").toEqual(placesOf(1));
    expect(onProblem.mock.calls).toEqual([["full"]]);

    await store.write("", placesOf(1), idsOf(1));
    expect(await store.read("")).toEqual(new Map());
    expect(onProblem).toHaveBeenCalledTimes(1);

    const longest = "k".repeat(MAX_LAYOUT_KEY_CHARS);
    await store.write(longest, placesOf(1), idsOf(1));
    expect((await store.read(longest)).size).toBe(1);
  });

  test("a frame whose id no record can carry is skipped: the other frames are saved and `full` is told once per document", async () => {
    // One heading longer than 200 code points must not cost every other frame its place.
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const { backend, stored } = recording();
    const store = layoutStore(backend, onProblem);
    const long = "a".repeat(201);
    const places = new Map([
      ["intro", { x: 1400, y: 0 }],
      [long, { x: 0, y: 5000 }],
      ["a/1", { x: 7, y: 7 }],
      ["goals", { x: 0, y: 9000 }],
    ]);
    const mapIds = new Set(places.keys());
    await store.write(DOC, places, mapIds);
    expect(stored.get(DOC)?.frames).toEqual([
      { id: "intro", x: 1400, y: 0 },
      { id: "goals", x: 0, y: 9000 },
    ]);
    expect(await store.read(DOC), "this page keeps the others too").toEqual(places);
    expect(onProblem.mock.calls).toEqual([["full"]]);
    await store.write(DOC, places, mapIds);
    expect(onProblem).toHaveBeenCalledTimes(1);
    await store.write("sha256:other", places, mapIds);
    expect(onProblem.mock.calls).toEqual([["full"], ["full"]]);
  });

  test("a place past 0..MAX_PLACE or fractional is stored clamped and rounded, as the map draws it", async () => {
    // A frame pushed below a tall column can end past MAX_PLACE (decision 158's drop stores
    // the rect the frame got); its place is kept at the edge, not lost.
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const store = memoryLayoutStore(onProblem);
    const places = new Map([
      ["pushed", { x: 0, y: MAX_PLACE + 5000 }],
      ["left", { x: -3, y: 10.6 }],
      ["edge", { x: MAX_PLACE, y: 0 }],
    ]);
    await store.write(DOC, places, new Set(places.keys()));
    expect(await store.read(DOC)).toEqual(
      new Map([
        ["pushed", { x: 0, y: MAX_PLACE }],
        ["left", { x: 0, y: 11 }],
        ["edge", { x: MAX_PLACE, y: 0 }],
      ]),
    );
    expect(onProblem).not.toHaveBeenCalled();
    // The places handed in stay as they were.
    expect(places.get("pushed")).toEqual({ x: 0, y: MAX_PLACE + 5000 });
  });
});

/** A backend whose first read of `DOC` fails, as a damaged or locked profile can. */
function failingOnce() {
  let failed = false;
  const stored = new Map<string, LayoutRecord>([
    [DOC, { doc: DOC, frames: [{ id: "intro", x: 1400, y: 0 }] }],
  ]);
  const backend = {
    get: vi.fn<LayoutBackend["get"]>(async (doc) => {
      if (doc === DOC && !failed) {
        failed = true;
        throw new Error("read failed");
      }
      return stored.get(doc);
    }),
    put: vi.fn<LayoutBackend["put"]>(async (kept) => {
      stored.set(kept.doc, kept);
    }),
    delete: vi.fn<LayoutBackend["delete"]>(async (doc) => {
      stored.delete(doc);
    }),
  } satisfies LayoutBackend;
  return { backend, stored };
}

describe("a read that fails (decision 158, as saved marks: 105)", () => {
  test("reads as no layout, and for the rest of the page nothing replaces or deletes the record it could not read", async () => {
    // Writing then would replace places the reader made and never saw.
    const { backend, stored } = failingOnce();
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const store = layoutStore(backend, onProblem);
    expect(await store.read(DOC)).toEqual(new Map());
    expect(onProblem).not.toHaveBeenCalled();

    await store.write(DOC, placesOf(2), idsOf(2));
    await store.write(DOC, placesOf(2), idsOf(2));
    await store.clear(DOC);
    expect(backend.put).not.toHaveBeenCalled();
    expect(backend.delete).not.toHaveBeenCalled();
    expect(onProblem.mock.calls).toEqual([["failed"]]);

    // A later read does not lift it: the page goes on with its own places, reset above.
    expect(await store.read(DOC)).toEqual(new Map());
    await store.write(DOC, placesOf(2), idsOf(2));
    expect(backend.put).not.toHaveBeenCalled();
    expect(stored.get(DOC)?.frames).toEqual([{ id: "intro", x: 1400, y: 0 }]);
    expect(onProblem).toHaveBeenCalledTimes(1);
  });

  test("another document still saves, and a layout too large there is still `full`", async () => {
    const { backend } = failingOnce();
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const store = layoutStore(backend, onProblem);
    await store.read(DOC);
    await store.write("sha256:other", placesOf(2), idsOf(2));
    expect(backend.put).toHaveBeenCalledOnce();
    await store.write(DOC, placesOf(2), idsOf(2));
    await store.write("sha256:other", placesOf(501), idsOf(501));
    expect(onProblem.mock.calls).toEqual([["failed"], ["full"]]);
  });
});

describe("a write or a delete the backend refuses (decision 158, as 105)", () => {
  test("reports `failed` once per document, rejects nothing, and a later write still tries", async () => {
    // A closed connection after `versionchange`, or a full disk, refuses every write; the
    // reader hears of it once, not on every drop and every arrow.
    const put = vi.fn<LayoutBackend["put"]>(async () => {
      throw new Error("write refused");
    });
    const del = vi.fn<LayoutBackend["delete"]>(async () => {
      throw new Error("delete refused");
    });
    const backend = {
      get: async () => undefined,
      put,
      delete: del,
    } satisfies LayoutBackend;
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const store = layoutStore(backend, onProblem);
    await store.read(DOC);
    await expect(store.write(DOC, placesOf(2), idsOf(2))).resolves.toBeUndefined();
    await expect(store.write(DOC, placesOf(2), idsOf(2))).resolves.toBeUndefined();
    expect(await store.read(DOC), "the places last for the page").toEqual(placesOf(2));
    await expect(store.clear(DOC)).resolves.toBeUndefined();
    expect(await store.read(DOC), "and so does a reset").toEqual(new Map());
    expect(put).toHaveBeenCalledTimes(2);
    expect(del).toHaveBeenCalledOnce();
    expect(onProblem.mock.calls).toEqual([["failed"]]);
    await store.write("sha256:other", placesOf(2), idsOf(2));
    expect(onProblem.mock.calls, "another document is told on its own").toEqual([
      ["failed"],
      ["failed"],
    ]);
  });
});

describe("a layout moved with its file (decision 260)", () => {
  const places = new Map([["intro", { x: 1400, y: 0 }]]);
  const NEW = "sha256:renamed";

  test("goes under the new key, or just goes; a document with no layout touches neither", async () => {
    const { backend, stored } = recording();
    const store = layoutStore(backend, vi.fn());
    await store.write(DOC, places, new Set(places.keys()));
    await store.write(NEW, places, new Set(places.keys()));
    await store.move("sha256:none", NEW);
    expect(await store.read(NEW), "nothing to move leaves the target").toEqual(places);
    await store.clear(NEW);
    await store.move(DOC, NEW);
    expect([...stored.keys()]).toEqual([NEW]);
    expect(await store.read(NEW)).toEqual(places);
    await store.move(NEW, null);
    expect(stored.size).toBe(0);
  });

  test("stays under the old key when the browser refuses the new record", async () => {
    // Deleting it then would lose the reader's places at the next reload.
    const { backend, stored } = recording();
    const onProblem = vi.fn<(problem: LayoutProblem) => void>();
    const store = layoutStore(
      {
        ...backend,
        put: async (kept) => {
          if (kept.doc === NEW) throw new Error("full disk");
          await backend.put(kept);
        },
      },
      onProblem,
    );
    await store.write(DOC, places, new Set(places.keys()));
    await store.move(DOC, NEW);
    expect([...stored.keys()]).toEqual([DOC]);
    expect(await store.read(NEW), "the places last for the page").toEqual(places);
    expect(onProblem.mock.calls).toEqual([["failed"]]);
  });
});
