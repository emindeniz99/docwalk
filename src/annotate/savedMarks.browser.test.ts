import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { createAnnotationLayer } from "./layer";
import { MARKS_DB, openMarksStore, pageMarksStore } from "./marksStore";
import type { MarkEvent } from "./mirrorTypes";
import { loadMarks, marksSaver, readSlides, type MarksStore, type StoredSlide } from "./savedMarks";
import type { AnnotationLayer } from "./types";
import { useSavedMarks } from "./useSavedMarks";
import { deleteEveryMark } from "./useSavedMarksLayer";

/**
 * Saved marks through the real layer and the real IndexedDB (decision 105).
 * "Reload" here is what a page reload does to marks: the layer and its drauu
 * surfaces are destroyed, the store is opened again on a new connection, and
 * a new layer draws what it reads back.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DOC = "sha256:browser-test";
/** The fingerprint of each slide's text, as markKeys would compute it. */
const PRINTS: Record<string, string> = { "a/1": "aa", "b/1": "bb" };
const DRAW = '.docwalk-annotate-draw[data-active="true"]';

const layers: AnnotationLayer[] = [];
afterEach(() => {
  for (const layer of layers.splice(0)) layer.destroy();
  document.body.replaceChildren();
});

/** Each test gets a database of its own: the test files share one origin's IndexedDB. */
const freshDb = () => `docwalk-marks-test-${crypto.randomUUID()}`;

/** One page's worth of saved marks: store, document, a 400x300 stage and a layer on it. */
async function session(db: string, slide = "a/1", print = PRINTS[slide]!) {
  const store = await openMarksStore(db);
  const marks = await loadMarks(store, DOC, vi.fn());
  const host = document.createElement("div");
  Object.assign(host.style, { width: "400px", height: "300px", margin: "0" });
  document.body.append(host);
  const layer = createAnnotationLayer(host, {
    saved: (key, address) => marks.forKey(key, address),
  });
  layers.push(layer);
  const events: MarkEvent[] = [];
  layer.observe((event) => events.push(event));
  layer.observe(
    marksSaver(
      () => marks,
      (address) => PRINTS[address],
    ),
  );
  layer.setKey(`${slide}#${print}`, slide);
  const reload = async () => {
    await marks.settled();
    layer.destroy();
    layers.splice(layers.indexOf(layer), 1);
    host.remove();
  };
  return { store, marks, host, layer, events, reload };
}

function pointer(type: string, el: Element, x: number, y: number) {
  const rect = el.getBoundingClientRect();
  el.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      pressure: 0.5,
      clientX: rect.left + x,
      clientY: rect.top + y,
    }),
  );
}

function stroke(host: HTMLElement, from: [number, number], to: [number, number]) {
  const svg = host.querySelector(DRAW)!;
  pointer("pointerdown", svg, ...from);
  for (let i = 1; i <= 8; i++) {
    pointer(
      "pointermove",
      svg,
      from[0] + ((to[0] - from[0]) * i) / 8,
      from[1] + ((to[1] - from[1]) * i) / 8,
    );
  }
  pointer("pointerup", svg, ...to);
}

const shown = (host: HTMLElement) => [...host.querySelector(DRAW)!.children];
const lastMarks = (events: MarkEvent[]) =>
  events.flatMap((e) => (e.kind === "marks" ? [e] : [])).at(-1);
/** An arrow's line ends: drauu's head is a marker, which no bounding box includes. */
const ends = (el: Element) =>
  ["x1", "y1", "x2", "y2"].map((name) => Number(el.querySelector("line")!.getAttribute(name)));
const rec = (doc: string, slide: string): StoredSlide => ({
  doc,
  slide,
  text: "aa",
  strokes: [{ tool: "pen", color: "primary", points: [1, 1] }],
});

describe("saved marks across a reload", () => {
  test("pen and arrow marks come back on their slide, where they were drawn", async () => {
    const db = freshDb();
    const first = await session(db);
    first.layer.setMode("pen");
    stroke(first.host, [40, 60], [360, 240]);
    first.layer.setMode("arrow");
    stroke(first.host, [40, 240], [360, 60]);
    const [penWas, arrowWas] = shown(first.host);
    const penBox = (penWas as SVGPathElement).getBBox();
    const arrowEnds = ends(arrowWas!);
    first.layer.setKey("b/1#bb", "b/1");
    first.layer.setMode("pen");
    stroke(first.host, [100, 150], [300, 150]);
    await first.reload();

    const second = await session(db);
    const [pen, arrow, ...rest] = shown(second.host);
    expect(rest).toEqual([]);
    // The saved points are thinned to 2 slide px and put on the 4096 grid: a mark lands within a pixel or two.
    const box = (pen as SVGPathElement).getBBox();
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(box[side] - penBox[side])).toBeLessThan(3);
    }
    ends(arrow!).forEach((n, i) => expect(Math.abs(n - arrowEnds[i]!)).toBeLessThan(1));
    second.layer.setKey("b/1#bb", "b/1");
    expect(shown(second.host)).toHaveLength(1);
  });

  test("a slide whose text changed shows none of the old marks, and they wait for the text to come back", async () => {
    const db = freshDb();
    const first = await session(db);
    first.layer.setMode("pen");
    stroke(first.host, [40, 60], [360, 240]);
    await first.reload();

    const edited = await session(db, "a/1", "cc");
    expect(shown(edited.host)).toHaveLength(0);
    await edited.reload();
    const back = await session(db);
    expect(shown(back.host)).toHaveLength(1);
  });

  test("a restored mark can be erased, the erase undone, and each result is what the next reload shows", async () => {
    const db = freshDb();
    const first = await session(db);
    first.layer.setMode("pen");
    stroke(first.host, [40, 150], [360, 150]);
    await first.reload();

    const second = await session(db);
    second.layer.setMode("eraser");
    stroke(second.host, [200, 40], [200, 260]);
    expect(shown(second.host)).toHaveLength(0);
    await second.marks.settled();
    expect(readSlides(DOC, await second.store.load(DOC))).toEqual([]);
    second.layer.undo();
    expect(shown(second.host)).toHaveLength(1);
    await second.reload();

    const third = await session(db);
    expect(shown(third.host)).toHaveLength(1);
  });

  test("a restored mark reaches the mirror like a live one, so followers see what the slide shows", async () => {
    const db = freshDb();
    const first = await session(db);
    first.layer.setMode("pen");
    stroke(first.host, [40, 60], [360, 240]);
    const sent = lastMarks(first.events)!.strokes[0]!;
    await first.reload();

    const second = await session(db);
    expect(lastMarks(second.events)).toMatchObject({ slide: "a/1", reset: true });
    expect(lastMarks(second.events)!.strokes).toHaveLength(1);
    expect(lastMarks(second.events)!.strokes[0]!.points).toEqual(sent.points);
  });

  test("a restored mark keeps its colour key, drawn in that key's token", async () => {
    const db = freshDb();
    const first = await session(db);
    const ink = getComputedStyle(first.host).getPropertyValue("--dw-color-ink").trim();
    first.layer.setColor(ink, "ink");
    first.layer.setMode("pen");
    stroke(first.host, [40, 60], [360, 240]);
    await first.reload();

    const second = await session(db);
    expect(shown(second.host)[0]!.getAttribute("fill")).toBe(ink);
    expect(lastMarks(second.events)!.strokes[0]!.color).toBe("ink");
  });

  test("clearing the document's marks empties every slide, now and after a reload", async () => {
    const db = freshDb();
    const first = await session(db);
    first.layer.setMode("pen");
    stroke(first.host, [40, 60], [360, 240]);
    first.layer.setKey("b/1#bb", "b/1");
    stroke(first.host, [40, 60], [360, 240]);
    await first.reload();

    const second = await session(db);
    expect(second.marks.size).toBe(2);
    // What App does on "Delete saved marks": the store, then every surface of the layer.
    await second.marks.clear();
    second.layer.retain([]);
    second.layer.clear();
    expect(shown(second.host)).toHaveLength(0);
    second.layer.setKey("b/1#bb", "b/1");
    expect(shown(second.host)).toHaveLength(0);
    await second.reload();

    const third = await session(db);
    expect(shown(third.host)).toHaveLength(0);
    expect(third.marks.size).toBe(0);
  });
});

describe("saved marks that wait for their text (decision 105)", () => {
  test("a gesture that draws nothing on the changed text leaves the waiting marks for the old text", async () => {
    const db = freshDb();
    const first = await session(db);
    first.layer.setMode("pen");
    stroke(first.host, [40, 60], [360, 240]);
    await first.reload();

    // The slide's text is now "cc": it shows nothing, and its saver names the new text.
    const store = await openMarksStore(db);
    const marks = await loadMarks(store, DOC, vi.fn());
    const host = document.createElement("div");
    Object.assign(host.style, { width: "400px", height: "300px", margin: "0" });
    document.body.append(host);
    const layer = createAnnotationLayer(host, {
      saved: (key, address) => marks.forKey(key, address),
    });
    layers.push(layer);
    layer.observe(
      marksSaver(
        () => marks,
        () => "cc",
      ),
    );
    layer.setKey("a/1#cc", "a/1");
    expect(shown(host)).toHaveLength(0);
    // A click with the eraser, then Clear marks: each one reports an empty slide.
    layer.setMode("eraser");
    stroke(host, [200, 150], [200, 150]);
    layer.clear();
    await marks.settled();
    expect(readSlides(DOC, await store.load(DOC))).toHaveLength(1);

    const back = await session(db);
    expect(shown(back.host)).toHaveLength(1);
  });
});

describe("Delete saved marks", () => {
  test("with the whiteboard open it clears the board and the slide under it, history too, and nothing comes back when the board closes", async () => {
    const db = freshDb();
    const page = await session(db);
    page.layer.setMode("pen");
    stroke(page.host, [40, 60], [360, 240]);
    page.layer.setBoard({ key: "a/board#0", address: "a/board" });
    stroke(page.host, [40, 240], [360, 60]);
    expect(shown(page.host)).toHaveLength(1);

    expect(await deleteEveryMark(page.layer, page.marks)).toBe(true);
    expect(shown(page.host)).toHaveLength(0);
    page.layer.setBoard(null);
    expect(shown(page.host)).toHaveLength(0);
    // No undo brings a deleted mark back either.
    page.layer.undo();
    expect(shown(page.host)).toHaveLength(0);
    page.layer.setBoard({ key: "a/board#0", address: "a/board" });
    page.layer.undo();
    expect(shown(page.host)).toHaveLength(0);
    page.layer.setBoard(null);
    await page.marks.settled();
    expect(await page.store.load(DOC)).toEqual([]);
    await page.reload();

    const next = await session(db);
    expect(shown(next.host)).toHaveLength(0);
    expect(next.marks.size).toBe(0);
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

describe("the IndexedDB store", () => {
  test("an open that never answers gives a memory store after 5 seconds (decision 186)", async () => {
    // The annotation layer is built once the document's marks are in: with the
    // open left waiting it never came up, and the pen and laser were gone.
    const { db, open, answer } = silentOpen();
    vi.useFakeTimers();
    try {
      let store: MarksStore | null = null;
      void openMarksStore(freshDb()).then((s) => (store = s));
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

  test("a clear that writes a replacement is one transaction: a record the store refuses leaves both keys as they were (decision 132)", async () => {
    const store = await openMarksStore(freshDb());
    await store.put(rec("old", "x/1"));
    // No document key: IndexedDB refuses the record when it is written.
    const refused = { ...rec("new", "y/1"), doc: undefined } as unknown as StoredSlide;
    await expect(store.clear("old", [rec("new", "x/1"), refused])).rejects.toMatchObject({
      name: "DataError",
    });
    expect(readSlides("old", await store.load("old"))).toHaveLength(1);
    expect(await store.load("new")).toEqual([]);

    await store.clear("old", [rec("new", "x/1")]);
    expect(await store.load("old")).toEqual([]);
    expect(readSlides("new", await store.load("new")).map((s) => s.slide)).toEqual(["x/1"]);
  });

  test("reads one document's slides, not those of a document whose key starts the same", async () => {
    const store: MarksStore = await openMarksStore(freshDb());
    await store.put(rec("sha256:a", "x/1"));
    await store.put(rec("sha256:a", "y/1"));
    await store.put(rec("sha256:ab", "x/1"));
    await store.put(rec("sha256:", "x/1"));
    expect(readSlides("sha256:a", await store.load("sha256:a")).map((s) => s.slide)).toEqual([
      "x/1",
      "y/1",
    ]);
    await store.clear("sha256:a");
    expect(await store.load("sha256:a")).toEqual([]);
    expect(readSlides("sha256:ab", await store.load("sha256:ab"))).toHaveLength(1);
  });

  test("a record another writer left with markup in it draws nothing and reaches no element", async () => {
    // A same-origin script, an older build or a damaged profile can put anything in the store.
    const db = freshDb();
    const store = await openMarksStore(db);
    const hostile = {
      doc: DOC,
      slide: "a/1",
      text: "aa",
      strokes: [{ tool: "pen", color: "primary", points: [100, 100, 900, 900] }],
      html: '<img src="x" onerror="globalThis.pwned = true">',
    };
    await store.put(hostile as unknown as StoredSlide);
    await store.put({
      doc: DOC,
      slide: "b/1",
      text: "bb",
      strokes: [{ tool: "pen", color: 'red"><img src=x>', points: [1, 1] }],
    } as unknown as StoredSlide);

    const page = await session(db);
    expect(shown(page.host)).toHaveLength(0);
    page.layer.setKey("b/1#bb", "b/1");
    expect(shown(page.host)).toHaveLength(0);
    expect(document.querySelector("img")).toBeNull();
    expect((globalThis as { pwned?: boolean }).pwned).toBeUndefined();
  });
});

describe("the open document's marks", () => {
  test("a file deleted while a folder deck was open does not hand its marks to a new one", async () => {
    // The deck has no identity, so the file's marks were never replaced in memory: without a
    // fresh read, a later file of the same name showed the deleted one's (decision 277).
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let api: ReturnType<typeof useSavedMarks> | null = null;
    function Harness(props: { documentKey: string | null; documentId: number }) {
      api = useSavedMarks({
        ...props,
        unidentified: props.documentKey === null,
        enabled: true,
        setNotice: () => {},
      });
      return null;
    }
    const open = (documentKey: string | null, documentId: number) =>
      act(() => root.render(h(Harness, { documentKey, documentId })));
    const key = `workspace:opfs:${crypto.randomUUID()}.md`;

    open(key, 1);
    await vi.waitFor(() => expect(api!.marks?.doc).toBe(key));
    act(
      () => void api!.marks!.put("a/1", "aa", [{ tool: "pen", color: "primary", points: [1, 1] }]),
    );
    await api!.marks!.settled();
    open(null, 2);
    await (await pageMarksStore()).clear(key);
    open(key, 3);
    await vi.waitFor(() => expect(api!.marks?.doc).toBe(key));
    expect(api!.count).toBe(0);
    act(() => root.unmount());
  });

  // Another tab that deletes the database closes this page's connection to it.
  test("the open document and the next one save marks after the database was deleted", async () => {
    const root = createRoot(document.createElement("div"));
    let api: ReturnType<typeof useSavedMarks> | null = null;
    const setNotice = vi.fn<() => void>();
    function Harness(props: { documentKey: string; documentId: number }) {
      api = useSavedMarks({ ...props, unidentified: false, enabled: true, setNotice });
      return null;
    }
    const mark = async (documentKey: string, documentId: number) => {
      act(() => root.render(h(Harness, { documentKey, documentId })));
      await vi.waitFor(() => expect(api!.marks?.doc).toBe(documentKey));
      act(
        () =>
          void api!.marks!.put("a/1", "aa", [{ tool: "pen", color: "primary", points: [1, 1] }]),
      );
      await api!.marks!.settled();
      expect(await (await openMarksStore()).load(documentKey)).toHaveLength(1);
    };
    const [open, next] = [crypto.randomUUID(), crypto.randomUUID()];
    await mark(open, 1);
    await new Promise((resolve, reject) => {
      const gone = indexedDB.deleteDatabase(MARKS_DB);
      gone.addEventListener("success", resolve);
      gone.addEventListener("error", reject);
    });
    await mark(open, 1);
    await mark(next, 2);
    expect(setNotice).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
