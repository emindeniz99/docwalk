import * as v from "valibot";
import { SECTION_ID } from "../url/sectionId";
import { clampPlace, MAX_PLACE, type Place } from "./layout";

/**
 * Stored map layouts (decision 158): the frames a reader moved on the map,
 * kept in this browser per document key (the comments' key, decision 65). A
 * workspace file renamed, moved or deleted takes its record along (260).
 * The IndexedDB side is in layoutStore.ts; this file holds what does not need
 * the DOM, so the Node-run unit tests import it: the record's schema and
 * caps, and the store that reads, writes and clears through a backend.
 *
 * A read-back record is hostile input (rule 5): one that fails the strict
 * schema reads as no layout, and the next write replaces it.
 */

/** Moved frames one document's record may hold: the ones moved first. */
export const MAX_LAYOUT_FRAMES = 500;
/** The longest document key a record may carry (saved marks use the same). */
export const MAX_LAYOUT_KEY_CHARS = 4096;

/** One IndexedDB record: a document's moved frames. */
export interface LayoutRecord {
  doc: string;
  frames: { id: string; x: number; y: number }[];
}

const Coordinate = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_PLACE));

const FrameSchema = v.strictObject({
  // 153's pattern: a heading anchor of 1 to 200 code points, never a `/`.
  id: v.pipe(v.string(), v.regex(SECTION_ID)),
  x: Coordinate,
  y: Coordinate,
});

const LayoutRecordSchema = v.strictObject({
  doc: v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_LAYOUT_KEY_CHARS)),
  frames: v.pipe(
    // The length is checked first, so an oversized hostile list is refused without walking it.
    v.custom<unknown[]>(
      (value) => Array.isArray(value) && value.length <= MAX_LAYOUT_FRAMES,
      "too many frames",
    ),
    v.array(FrameSchema),
  ),
});

/** The places a stored record holds for `doc`; anything that fails the schema is none. */
export function readLayout(doc: string, stored: unknown): Map<string, Place> {
  const result = v.safeParse(LayoutRecordSchema, stored, { abortEarly: true });
  if (!result.success || result.output.doc !== doc) return new Map();
  return new Map(result.output.frames.map(({ id, x, y }) => [id, { x, y }]));
}

/** The places of the frames the map still has. */
export function pruneToMap(
  places: ReadonlyMap<string, Place>,
  mapIds: ReadonlySet<string>,
): Map<string, Place> {
  return new Map([...places].filter(([id]) => mapIds.has(id)));
}

/** Where layout records live: IndexedDB (layoutStore.ts), or memory where it is missing. */
export interface LayoutBackend {
  /** The raw record under `doc`, unvalidated. */
  get(doc: string): Promise<unknown>;
  put(record: LayoutRecord): Promise<void>;
  delete(doc: string): Promise<void>;
}

/**
 * Why a layout is not saved; the places stay for the page (decision 158, as
 * saved marks' problems in 105): `full`, past a cap, or `failed`, when the
 * document's record could not be read or the browser refused a write or a
 * delete.
 */
export type LayoutProblem = "full" | "failed";

export interface LayoutStore {
  /**
   * The stored places of `doc`, ids the map no longer has included; none for a
   * bad record. A read that fails gives none too, and nothing is saved for
   * `doc` for the rest of the page. After a write or a delete that was not
   * saved whole, the places it was given instead: they last for the page, so a
   * map that closes and opens again has them.
   */
  read(doc: string): Promise<Map<string, Place>>;
  /**
   * Replaces the layout of `doc` with the places of the ids in `mapIds`, each
   * clamped to whole units from 0 to `MAX_PLACE`. A frame whose id no record
   * can carry is skipped, and so is one past `MAX_LAYOUT_FRAMES` in the order
   * they were moved, so the frames already saved keep saving; past the key cap
   * nothing is written. Each reports `full`, once per document. After a
   * failed read of `doc` nothing is written and the first write reports
   * `failed`; a write the browser refuses reports `failed` too, once per
   * document, and never rejects. The empty key is no document: nothing is
   * written and nothing said.
   */
  write(
    doc: string,
    places: ReadonlyMap<string, Place>,
    mapIds: ReadonlySet<string>,
  ): Promise<void>;
  /**
   * Deletes the record of `doc`; after a failed read it does not, and reports
   * `failed`, as it does when the browser refuses the delete. It never rejects.
   */
  clear(doc: string): Promise<void>;
  /**
   * The places of `from` go under `to`, and the record of `from` goes; with `to`
   * null it only goes. A document with no layout leaves both alone, and places
   * that could not be saved under `to` stay under `from` too. It never rejects.
   */
  move(from: string, to: string | null): Promise<void>;
}

/** The layout store over a backend; `onProblem` hears of a layout it does not save. */
export function layoutStore(
  backend: LayoutBackend,
  onProblem: (problem: LayoutProblem) => void,
): LayoutStore {
  const told = new Set<string>();
  /** Each problem is told once per document, not on every move. */
  const tell = (problem: LayoutProblem, doc: string) => {
    const key = JSON.stringify([problem, doc]);
    if (told.has(key)) return;
    told.add(key);
    onProblem(problem);
  };
  /** Documents whose record could not be read: a write would replace places nobody saw. */
  const unread = new Set<string>();
  /** What this page could not save whole, by document: a read gives it back. */
  const unsaved = new Map<string, Map<string, Place>>();
  const store: LayoutStore = {
    read: async (doc) => {
      const kept = unsaved.get(doc);
      if (kept) return new Map(kept);
      try {
        return readLayout(doc, await backend.get(doc));
      } catch {
        unread.add(doc);
        return new Map();
      }
    },
    write: async (doc, places, mapIds) => {
      if (doc === "") return;
      const moved = [...pruneToMap(places, mapIds)].map(([id, place]) => ({
        id,
        ...clampPlace(place),
      }));
      const fail = (problem: LayoutProblem) => {
        unsaved.set(doc, new Map(moved.map(({ id, x, y }) => [id, { x, y }])));
        tell(problem, doc);
      };
      if (unread.has(doc)) return fail("failed");
      // One frame no record can carry, or one too many, must not cost the others their places.
      const frames = moved.filter((frame) => v.is(FrameSchema, frame)).slice(0, MAX_LAYOUT_FRAMES);
      const record: LayoutRecord = { doc, frames };
      if (!v.is(LayoutRecordSchema, record)) return fail("full");
      const whole = frames.length === moved.length;
      if (!whole) fail("full");
      try {
        await backend.put(record);
        if (whole) unsaved.delete(doc);
      } catch {
        fail("failed");
      }
    },
    clear: async (doc) => {
      unsaved.set(doc, new Map());
      if (unread.has(doc)) {
        tell("failed", doc);
        return;
      }
      try {
        await backend.delete(doc);
        unsaved.delete(doc);
      } catch {
        tell("failed", doc);
      }
    },
    move: async (from, to) => {
      const places = await store.read(from);
      if (places.size === 0) return;
      if (to !== null) {
        await store.write(to, places, new Set(places.keys()));
        if (unsaved.has(to)) return;
      }
      await store.clear(from);
    },
  };
  return store;
}

/** Layouts for this page only, where IndexedDB is missing or the document has no key (and for tests). */
export function memoryLayoutStore(onProblem: (problem: LayoutProblem) => void): LayoutStore {
  const records = new Map<string, LayoutRecord>();
  return layoutStore(
    {
      get: async (doc) => records.get(doc),
      put: async (record) => {
        records.set(record.doc, structuredClone(record));
      },
      delete: async (doc) => {
        records.delete(doc);
      },
    },
    onProblem,
  );
}
