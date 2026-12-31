import { afterEach, describe, expect, test, vi } from "vitest";
import { openMarksStore } from "../annotate/marksStore";
import type { StoredSlide } from "../annotate/savedMarks";
import { sourceKey } from "../comments/identity";
import { DB_NAME, openCommentStore } from "../comments/store";
import type { DocComment } from "../comments/types";
import { pageLayoutStore } from "../map/layoutStore";
import { dropAnnotations, moveAnnotations } from "./annotations";
import type { WorkspaceSource } from "./types";

const at = (path: string): WorkspaceSource => ({ kind: "workspace", root: "opfs", path });

const comment = (id: string): DocComment => ({
  id,
  anchor: { kind: "heading", slug: "intro" },
  text: "A note",
  created: 1,
  updated: 1,
  resolved: false,
});

afterEach(() => vi.restoreAllMocks());

describe("moving comments with workspace renames and deletes", () => {
  // Each rename or delete opened its own connection to the comment database
  // and never closed it, so a long session of file operations piled up open
  // IndexedDB connections for the life of the tab.
  test("renames and deletes share one connection instead of opening one each", async () => {
    const store = await openCommentStore();
    await store.save(sourceKey(at("a.md"))!, [comment("c1")]);
    await store.save(sourceKey(at("c.md"))!, [comment("c2")]);

    const open = vi.spyOn(IDBFactory.prototype, "open");
    await moveAnnotations([[at("a.md"), at("b.md")]]);
    await dropAnnotations([at("c.md")]);
    await moveAnnotations([[at("b.md"), at("d.md")]]);
    expect(open.mock.calls.filter(([name]) => name === DB_NAME).length).toBeLessThanOrEqual(1);

    // And the operations still did their job against the real database.
    expect(await store.load(sourceKey(at("a.md"))!)).toEqual([]);
    expect(await store.load(sourceKey(at("b.md"))!)).toEqual([]);
    expect((await store.load(sourceKey(at("d.md"))!)).map((c) => c.id)).toEqual(["c1"]);
    expect(await store.load(sourceKey(at("c.md"))!)).toEqual([]);
  });
});

describe("moving map layouts with workspace renames and deletes (decision 260)", () => {
  // A layout is keyed by the file's path (decision 158), so a renamed file lost its
  // arranged map, and a later file of the old name took it over.
  test("the places follow the file and go with it", async () => {
    const layouts = await pageLayoutStore(true);
    const places = new Map([["intro", { x: 1400, y: 0 }]]);
    const key = (path: string) => sourceKey(at(path))!;
    await layouts.write(key("plan.md"), places, new Set(places.keys()));

    await moveAnnotations([[at("plan.md"), at("docs/plan.md")]]);
    expect(await layouts.read(key("plan.md"))).toEqual(new Map());
    expect(await layouts.read(key("docs/plan.md"))).toEqual(places);

    await dropAnnotations([at("docs/plan.md")]);
    expect(await layouts.read(key("docs/plan.md"))).toEqual(new Map());
  });
});

describe("moving saved marks with workspace renames and deletes (decision 277)", () => {
  // Marks are keyed by the file's path (decision 105): a renamed file lost the review drawn on
  // it, and a later file of the old name showed it.
  const key = (path: string) => sourceKey(at(path))!;
  const slide = (doc: string, address: string, x: number) => ({
    doc,
    slide: address,
    text: "0a",
    strokes: [{ tool: "pen" as const, color: "primary" as const, points: [x, x] }],
  });
  const saved = async (path: string) => {
    const records = (await (await openMarksStore()).load(key(path))) as StoredSlide[];
    return records.map((r) => [r.slide, r.strokes[0]!.points[0]]);
  };
  const draw = async (path: string, ...slides: [string, number][]) => {
    const store = await openMarksStore();
    for (const [address, x] of slides) await store.put(slide(key(path), address, x));
  };

  test("marks follow the file and go with it", async () => {
    await draw("marked.md", ["intro/1", 1], ["next/1", 2]);
    await moveAnnotations([[at("marked.md"), at("docs/marked.md")]]);
    expect(await saved("marked.md")).toEqual([]);
    expect(await saved("docs/marked.md")).toEqual([
      ["intro/1", 1],
      ["next/1", 2],
    ]);
    await dropAnnotations([at("docs/marked.md")]);
    expect(await saved("docs/marked.md")).toEqual([]);
  });

  test("a slide the new path already has keeps its own marks, as decision 137 says", async () => {
    await draw("from.md", ["a/1", 1], ["b/1", 2]);
    await draw("to.md", ["a/1", 3]);
    await moveAnnotations([[at("from.md"), at("to.md")]]);
    expect(await saved("from.md")).toEqual([]);
    expect(await saved("to.md")).toEqual([
      ["a/1", 3],
      ["b/1", 2],
    ]);
  });

  test("a move that fails leaves the old records alone", async () => {
    await draw("kept.md", ["a/1", 1]);
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await moveAnnotations([[at("kept.md"), at("moved.md")]]);
    put.mockRestore();
    expect(await saved("kept.md")).toEqual([["a/1", 1]]);
    expect(await saved("moved.md")).toEqual([]);
  });
});
