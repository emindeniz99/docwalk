import * as v from "valibot";
import { describe, expect, test, vi } from "vitest";
import {
  cleanAuthor,
  DAMAGED_FILE,
  mergeKeepingLocal,
  mergeSets,
  NEWER_VERSION,
  NOT_A_COMMENTS_FILE,
  parseCommentsText,
  serializeComments,
  tombstoneFor,
  TOO_MANY,
} from "./schema";
import {
  FUTURE_SKEW_MS,
  MAX_AUTHOR_CHARS,
  MAX_COMMENT_CHARS,
  MAX_COMMENTS,
  MAX_CONTEXT_CHARS,
  MAX_QUOTE_CHARS,
  MAX_TOMBSTONES,
  type DocComment,
  type Tombstone,
} from "./types";

/**
 * A sidecar is a file anyone can hand-make (decision 46), so import must
 * refuse anything that is not exactly what export writes, say why in words
 * a user can act on, and never import half a file.
 */

const comment = (over: Partial<DocComment> = {}): DocComment => ({
  id: "c1",
  anchor: { kind: "heading", slug: "goals" },
  text: "Why not a queue?",
  created: 1_700_000_000_000,
  updated: 1_700_000_000_000,
  resolved: false,
  ...over,
});

const merge = (
  local: DocComment[],
  incoming: DocComment[],
  deleted: { local?: Tombstone[]; incoming?: Tombstone[] } = {},
) =>
  mergeSets(
    { comments: local, deleted: deleted.local ?? [] },
    { comments: incoming, deleted: deleted.incoming ?? [] },
  );

const file = (comments: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ format: "docwalk-comments", version: 1, comments, ...extra });

describe("sidecar parsing", () => {
  test("what export writes, import reads back unchanged", () => {
    const list = [
      comment(),
      comment({
        id: "c2",
        anchor: { kind: "node", heading: "architecture", diagram: 0, node: "api_gw" },
        resolved: true,
      }),
    ];
    expect(parseCommentsText(serializeComments(list))).toEqual({
      ok: true,
      comments: list,
      deleted: [],
    });
  });

  test("non-JSON and JSON that is not a comments file are refused as not ours", () => {
    expect(parseCommentsText("not json")).toEqual({ ok: false, message: NOT_A_COMMENTS_FILE() });
    expect(parseCommentsText("[]")).toEqual({ ok: false, message: NOT_A_COMMENTS_FILE() });
    expect(parseCommentsText(JSON.stringify({ format: "excalidraw" }))).toEqual({
      ok: false,
      message: NOT_A_COMMENTS_FILE(),
    });
  });

  test("a file from a newer docwalk asks for an update instead of calling it damaged", () => {
    expect(parseCommentsText(file([], { version: 2 }))).toEqual({
      ok: false,
      message: NEWER_VERSION(),
    });
  });

  test("one bad comment refuses the whole file, so an import is never partial", () => {
    const bad = [
      comment(),
      { ...comment({ id: "c2" }), anchor: { kind: "heading", slug: "" } }, // empty anchor
    ];
    expect(parseCommentsText(file(bad))).toEqual({ ok: false, message: DAMAGED_FILE() });
  });

  test.each([
    ["an id with markup", { id: '<img src=x onerror="alert(1)">' }],
    ["an empty comment", { text: "   " }],
    ["an overlong comment", { text: "x".repeat(MAX_COMMENT_CHARS + 1) }],
    ["a negative diagram index", { anchor: { kind: "node", heading: "", diagram: -1, node: "a" } }],
    ["a control character in a slug", { anchor: { kind: "heading", slug: "a\u0000b" } }],
    ["a timestamp that is not a date", { created: Number.MAX_VALUE }],
    ["a string where a flag belongs", { resolved: "yes" }],
  ])("refuses %s", (_name, over) => {
    expect(parseCommentsText(file([{ ...comment(), ...over }])).ok).toBe(false);
  });

  test("more comments than a document keeps are refused with the cap in the message", () => {
    const many = Array.from({ length: MAX_COMMENTS + 1 }, (_, i) => comment({ id: `c${i}` }));
    expect(parseCommentsText(file(many))).toEqual({ ok: false, message: TOO_MANY() });
  });

  test("unknown fields are dropped, so nothing unvalidated reaches storage", () => {
    const result = parseCommentsText(
      file([{ ...comment(), html: "<script>", __proto__: { polluted: true } }]),
    );
    expect(result.ok && Object.keys(result.comments[0]!)).toEqual([
      "id",
      "anchor",
      "text",
      "created",
      "updated",
      "resolved",
    ]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  test("two copies of one comment keep the one edited last", () => {
    const old = comment({ text: "old" });
    const edited = comment({ text: "new", updated: old.updated + 5 });
    expect(parseCommentsText(file([edited, old]))).toEqual({
      ok: true,
      comments: [edited],
      deleted: [],
    });
  });
});

describe("merging an import", () => {
  test("nothing local is lost and the newer copy of a shared comment wins", () => {
    const mine = comment({ id: "a", text: "mine, newer", updated: 20 });
    const theirsOld = comment({ id: "a", text: "theirs, older", updated: 10 });
    const theirsNew = comment({ id: "b", text: "only theirs" });
    const merged = merge([mine], [theirsOld, theirsNew]);
    expect(merged?.comments).toEqual([mine, theirsNew]);
    expect(merged?.changed).toBe(1);
  });

  test("a copy dated far in the future cannot beat a local edit, now or on a later re-import", () => {
    // The old rule clamped a future time to the clock at parse time. That made
    // a forged or badly skewed copy "edited just now", so it won every merge
    // against comments edited before the import, and won again each time the
    // same link or file was imported later.
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const mine = comment({
        id: "a",
        text: "mine",
        created: 1_700_000_000_000,
        updated: 1_799_999_990_000,
      });
      const forged = {
        ...comment({ id: "a", text: "forged" }),
        created: 1_700_000_000_000,
        updated: 8.64e15,
      };
      const first = parseCommentsText(file([forged]));
      expect(first.ok && merge([mine], first.comments)?.comments).toEqual([mine]);

      vi.advanceTimersByTime(60_000);
      const again = parseCommentsText(file([forged]));
      expect(again.ok && merge([mine], again.comments)?.comments).toEqual([mine]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a future time falls back to the creation time, or to 0 when that is forged too", () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const honestCreation = parseCommentsText(
        file([{ ...comment(), created: 1_790_000_000_000, updated: 8.64e15 }]),
      );
      expect(honestCreation.ok && honestCreation.comments[0]).toMatchObject({
        created: 1_790_000_000_000,
        updated: 1_790_000_000_000,
      });
      const bothForged = parseCommentsText(
        file([{ ...comment(), created: 8.64e15, updated: 8.64e15 }]),
      );
      expect(bothForged.ok && bothForged.comments[0]).toMatchObject({ created: 0, updated: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  test("a time within the clock-skew allowance is kept as written, so re-importing changes nothing", () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const ahead = 1_800_000_000_000 + FUTURE_SKEW_MS - 1000;
      const text = file([{ ...comment(), created: ahead - 5, updated: ahead }]);
      const first = parseCommentsText(text);
      vi.advanceTimersByTime(30_000);
      const second = parseCommentsText(text);
      expect(first.ok && first.comments[0]?.updated).toBe(ahead);
      expect(second.ok && second.comments[0]?.updated).toBe(ahead);
    } finally {
      vi.useRealTimers();
    }
  });

  test("an edit made after a distrusted time still produces a time the schema accepts", () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const parsed = parseCommentsText(
        file([{ ...comment(), created: 8.64e15, updated: 8.64e15 }]),
      );
      const imported = parsed.ok ? parsed.comments[0]! : comment();
      const edited = {
        ...imported,
        text: "mine",
        updated: Math.max(Date.now(), imported.updated + 1),
      };
      expect(parseCommentsText(file([edited])).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("an import that would pass the per-document cap is refused, not truncated", () => {
    const local = Array.from({ length: MAX_COMMENTS }, (_, i) => comment({ id: `l${i}` }));
    expect(merge(local, [comment({ id: "extra" })])).toBeNull();
  });
});

const gone = (id: string, deleted: number): Tombstone => ({ id, deleted });

describe("tombstones", () => {
  test("a deleted comment does not come back from an older sidecar or link", () => {
    const old = comment({ id: "a", updated: 100 });
    const merged = merge([], [old], { local: [gone("a", 200)] });
    expect(merged?.comments).toEqual([]);
    expect(merged?.deleted).toEqual([gone("a", 200)]);
    expect(merged?.changed).toBe(0);
  });

  test("a tombstone that arrives removes the local copy, and counts as a change", () => {
    const mine = comment({ id: "a", updated: 100 });
    const merged = merge([mine], [], { incoming: [gone("a", 150)] });
    expect(merged?.comments).toEqual([]);
    expect(merged?.changed).toBe(1);
    expect(merged?.dirty).toBe(true);
  });

  test("an edit made after the deletion wins, and its tombstone is dropped", () => {
    const edited = comment({ id: "a", text: "edited later", updated: 300 });
    const merged = merge([], [edited], { local: [gone("a", 200)] });
    expect(merged?.comments).toEqual([edited]);
    expect(merged?.deleted).toEqual([]);
  });

  test("deleting stamps a time after the comment's last edit, so the deletion wins a tie", () => {
    const c = comment({ id: "a", updated: 500 });
    expect(tombstoneFor(c, 400).deleted).toBe(501);
    expect(tombstoneFor(c, 900).deleted).toBe(900);
    expect(merge([], [c], { local: [tombstoneFor(c, 400)] })?.comments).toEqual([]);
  });

  test("tombstones merge by id and keep the later time; one for a comment never seen is kept", () => {
    const merged = merge([], [], {
      local: [gone("a", 10), gone("b", 50)],
      incoming: [gone("a", 30), gone("c", 5)],
    });
    expect(merged?.deleted).toEqual([gone("b", 50), gone("a", 30), gone("c", 5)]);
    expect(merged?.dirty).toBe(true);
  });

  test("merging what is already here changes nothing and is not dirty", () => {
    const mine = comment({ id: "a", updated: 100 });
    const set = { comments: [mine], deleted: [gone("b", 90)] };
    expect(mergeSets(set, set)).toMatchObject({
      comments: [mine],
      deleted: [gone("b", 90)],
      changed: 0,
      dirty: false,
    });
  });

  test("a document keeps at most MAX_TOMBSTONES tombstones, the newest ones", () => {
    const many = Array.from({ length: MAX_TOMBSTONES + 20 }, (_, i) => gone(`t${i}`, i + 1));
    const merged = merge([], [], { incoming: many });
    expect(merged?.deleted).toHaveLength(MAX_TOMBSTONES);
    expect(merged?.deleted.some((t) => t.id === "t0")).toBe(false);
    expect(merged?.deleted[0]).toEqual(gone(`t${MAX_TOMBSTONES + 19}`, MAX_TOMBSTONES + 20));
  });

  test("a time in the future is not trusted: it becomes 0, so it cannot delete anything edited", () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const parsed = parseCommentsText(file([], { deleted: [{ id: "a", deleted: 8.64e15 }] }));
      expect(parsed.ok && parsed.deleted).toEqual([gone("a", 0)]);
      const mine = comment({ id: "a", updated: 1_700_000_000_000 });
      expect(parsed.ok && merge([mine], [], { incoming: parsed.deleted })?.comments).toEqual([
        mine,
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the sidecar format with tombstones, names and diagram signatures", () => {
  test("a file with no deletions has exactly the keys a build without tombstones wrote", () => {
    const parsed: unknown = JSON.parse(serializeComments([comment()]));
    expect(Object.keys(parsed as object)).toEqual(["format", "version", "comments"]);
    expect(parsed).toMatchObject({ version: 1 });
  });

  test("tombstones are written beside the comments in a version 1 file, and read back", () => {
    const deleted = [{ id: "b", deleted: 7 }];
    const text = serializeComments([comment()], deleted);
    expect(JSON.parse(text)).toMatchObject({ version: 1, deleted });
    expect(parseCommentsText(text)).toEqual({ ok: true, comments: [comment()], deleted });
  });

  test("a file written before tombstones existed reads as having none", () => {
    expect(parseCommentsText(file([comment()]))).toEqual({
      ok: true,
      comments: [comment()],
      deleted: [],
    });
  });

  test("a bad tombstone refuses the whole file, like a bad comment", () => {
    expect(parseCommentsText(file([], { deleted: [{ id: "<x>", deleted: 1 }] }))).toEqual({
      ok: false,
      message: DAMAGED_FILE(),
    });
    expect(parseCommentsText(file([], { deleted: [{ id: "a", deleted: -1 }] })).ok).toBe(false);
    expect(parseCommentsText(file([], { deleted: "all" })).ok).toBe(false);
  });

  test("more tombstones than a document keeps refuse the file", () => {
    const many = Array.from({ length: MAX_TOMBSTONES + 1 }, (_, i) => ({
      id: `t${i}`,
      deleted: 1,
    }));
    expect(parseCommentsText(file([], { deleted: many })).ok).toBe(false);
  });

  test("a tombstone carries an id and a time and nothing else", () => {
    const parsed = parseCommentsText(
      file([], { deleted: [{ id: "a", deleted: 3, text: "the deleted words" }] }),
    );
    expect(parsed.ok && parsed.deleted).toEqual([{ id: "a", deleted: 3 }]);
  });

  test("a name loses the characters that turn text around, and the comment stays", () => {
    // U+202E after a name reverses what the page writes next to it. Hebrew and Arabic writers
    // can have such characters in a name in good faith, so the file is read and not refused.
    const parsed = parseCommentsText(file([{ ...comment(), author: "Reviewer\u202E A\u200F" }]));
    expect(parsed.ok && parsed.comments[0]!.author).toBe("Reviewer A");
    expect(cleanAuthor("\u202EA")).toBe("A");
  });

  test("an author name round-trips, and a comment without one stays without the key", () => {
    const named = comment({ id: "n", author: "Reviewer A" });
    const parsed = parseCommentsText(serializeComments([named, comment()]));
    expect(parsed.ok && parsed.comments.map((c) => c.author)).toEqual(["Reviewer A", undefined]);
    expect(parsed.ok && "author" in parsed.comments[1]!).toBe(false);
  });

  test.each([
    ["an empty name", ""],
    ["a name with a control character", "Re\u0000viewer"],
    ["a name with a line break", "Re\nviewer"],
    ["a name past the limit", "x".repeat(MAX_AUTHOR_CHARS + 1)],
    ["a name that is not text", 42],
  ])("refuses %s", (_name, author) => {
    expect(parseCommentsText(file([{ ...comment(), author }])).ok).toBe(false);
  });

  test("the time of the last text change round-trips after `updated` (decisions 171 and 185)", () => {
    // Without it the panel cannot tell a reopened comment from an edited one.
    const c = comment({ updated: 1_700_000_000_900, edited: 1_700_000_000_500 });
    const text = serializeComments([c]);
    expect(Object.keys((JSON.parse(text) as { comments: object[] }).comments[0]!)).toEqual([
      "id",
      "anchor",
      "text",
      "created",
      "updated",
      "edited",
      "resolved",
    ]);
    expect(parseCommentsText(text)).toEqual({ ok: true, comments: [c], deleted: [] });
  });

  test("a comment without `edited` is written and read without the key, as before 171", () => {
    // An older build's file reads unchanged, and a comment never resolved or
    // edited here writes exactly what an older build reads.
    expect(
      Object.keys(
        (JSON.parse(serializeComments([comment()])) as { comments: object[] }).comments[0]!,
      ),
    ).not.toContain("edited");
    const parsed = parseCommentsText(file([comment()]));
    expect(parsed.ok && "edited" in parsed.comments[0]!).toBe(false);
  });

  test.each([
    ["a negative time", -1],
    ["a time that is not a whole number", 1.5],
    ["a time that is not a date", Number.MAX_VALUE],
    ["text", "yesterday"],
  ])("refuses `edited` as %s, like any other time", (_name, edited) => {
    expect(parseCommentsText(file([{ ...comment(), edited }])).ok).toBe(false);
  });

  test("`edited` is never after `updated`: a later one, forged or skewed, reads as `updated`", () => {
    // The text cannot have changed after the comment last changed; a forged
    // time must not make a comment read "edited" more than its own copy says.
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const forged = parseCommentsText(
        file([{ ...comment(), updated: 1_700_000_000_400, edited: 8.64e15 }]),
      );
      expect(forged.ok && forged.comments[0]?.edited).toBe(1_700_000_000_400);
      const late = parseCommentsText(
        file([{ ...comment(), updated: 1_700_000_000_400, edited: 1_700_000_000_500 }]),
      );
      expect(late.ok && late.comments[0]?.edited).toBe(1_700_000_000_400);
      // A second parse of what the first returned changes nothing.
      const again = parseCommentsText(serializeComments(late.ok ? late.comments : []));
      expect(again.ok && again.comments[0]?.edited).toBe(1_700_000_000_400);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a merge keeps the `edited` of the copy that wins", () => {
    // Text and its time travel together: the newer copy brings both.
    const mine = comment({ id: "a", text: "changed", created: 10, updated: 30, edited: 30 });
    const theirs = comment({ id: "a", created: 10, updated: 40, edited: 10, resolved: true });
    expect(merge([mine], [theirs])?.comments).toEqual([theirs]);
    expect(merge([theirs], [mine])?.comments).toEqual([theirs]);
    expect(merge([], [mine])?.comments).toEqual([mine]);
  });

  test("a diagram signature is optional on a node anchor and must be short hex", () => {
    const node = { kind: "node", heading: "arch", diagram: 0, node: "a" };
    const withSig = parseCommentsText(
      file([{ ...comment(), anchor: { ...node, sig: "0123abcd" } }]),
    );
    expect(withSig.ok && withSig.comments[0]?.anchor).toEqual({ ...node, sig: "0123abcd" });
    const without = parseCommentsText(file([{ ...comment(), anchor: node }]));
    expect(without.ok && "sig" in without.comments[0]!.anchor).toBe(false);
    for (const sig of ["<img>", "", "0".repeat(17), 5]) {
      expect(parseCommentsText(file([{ ...comment(), anchor: { ...node, sig } }])).ok).toBe(false);
    }
  });
});

describe("a comment on selected words (decision 208)", () => {
  const quote = { text: "one table", before: "keep every entry in ", after: ". Writes go to th" };
  const onWords = (over: Partial<DocComment> = {}) =>
    comment({ anchor: { kind: "heading", slug: "storage", quote }, ...over });
  const onHeading = (over: Partial<DocComment> = {}) =>
    comment({ anchor: { kind: "heading", slug: "storage" }, ...over });

  test("the words travel in a version 1 file and read back unchanged", () => {
    const text = serializeComments([onWords()]);
    expect(JSON.parse(text)).toMatchObject({ version: 1 });
    expect(parseCommentsText(text)).toEqual({ ok: true, comments: [onWords()], deleted: [] });
  });

  test("words that stood twice say so in the file, so a reader's copy is as careful (decision 208)", () => {
    const twice = onWords({
      anchor: { kind: "heading", slug: "storage", quote: { ...quote, repeated: "after" } },
    });
    expect(parseCommentsText(serializeComments([twice]))).toMatchObject({ comments: [twice] });
  });

  test("a build without this decision reads the file as a comment on the heading", () => {
    // Its schema for a heading anchor, as shipped before 208. A new anchor `kind`
    // would fail it, and with it every comment of the link or the file.
    const Old = v.object({
      kind: v.literal("heading"),
      slug: v.pipe(v.string(), v.minLength(1), v.maxLength(512)),
    });
    const [written] = JSON.parse(serializeComments([onWords()])).comments;
    expect(v.parse(Old, written.anchor)).toEqual({ kind: "heading", slug: "storage" });
  });

  test("a comment on the heading is written without the field, as before", () => {
    expect(serializeComments([onHeading()])).not.toContain("quote");
    const read = parseCommentsText(serializeComments([onHeading()]));
    expect(read.ok && "quote" in read.comments[0]!.anchor).toBe(false);
  });

  test.each([
    ["no words", { ...quote, text: " " }],
    ["too many words", { ...quote, text: "x".repeat(MAX_QUOTE_CHARS + 1) }],
    ["too much around them", { ...quote, before: "x".repeat(MAX_CONTEXT_CHARS + 1) }],
    ["a control character", { ...quote, after: "a\u0000b" }],
    ["a side missing", { text: "one table", before: "" }],
    ["a side it does not have", { ...quote, repeated: "both" }],
    ["not an object", "one table"],
  ])("a quote with %s refuses the file, like any bad anchor", (_name, bad) => {
    const anchor = { kind: "heading", slug: "storage", quote: bad };
    expect(parseCommentsText(file([{ ...comment(), anchor }])).ok).toBe(false);
  });

  test("an edit made in an older build, which dropped the words, does not lose them here", () => {
    const edited = onHeading({ updated: onWords().updated + 5, resolved: true });
    const merged = merge([onWords()], [edited])!;
    expect(merged.comments).toEqual([onWords({ updated: edited.updated, resolved: true })]);
  });

  test("a record an older build saved over gets its words back from this tab or the same link", () => {
    const merged = merge([onHeading()], [onWords()])!;
    expect(merged.comments).toEqual([onWords()]);
    // It counts as a change, or the words would show until the next load and never be saved.
    expect(merged).toMatchObject({ changed: 1, dirty: true });
    expect(merge([onWords()], [onHeading()])).toMatchObject({ changed: 0, dirty: false });
  });

  test("a copy that moved to another heading, or has words of its own, keeps its anchor", () => {
    const moved = onHeading({ updated: 1_700_000_000_005, anchor: { kind: "heading", slug: "x" } });
    expect(merge([onWords()], [moved])!.comments).toEqual([moved]);
    const other = onWords({
      updated: 1_700_000_000_005,
      anchor: { kind: "heading", slug: "storage", quote: { ...quote, text: "two tables" } },
    });
    expect(merge([onWords()], [other])!.comments).toEqual([other]);
  });
});

/** A link's or a file's merge into comments this browser has, with no deletions of its own. */
const keep = (local: DocComment[], comments: DocComment[], deleted: Tombstone[] = []) =>
  mergeKeepingLocal({ comments: local, deleted: [] }, { comments, deleted });

test("a link or a file never says what a comment here is about (decisions 196 and 208)", () => {
  // "Approved" on the heading must not become "Approved" on a sentence the sender picked.
  const on = (text?: string) => ({
    kind: "heading" as const,
    slug: "terms",
    ...(text ? { quote: { text, before: "", after: "" } } : {}),
  });
  const mine = comment({ anchor: on(), text: "Approved" });
  for (const over of [{}, { text: "x", updated: 0 }, { updated: mine.updated + 1 }])
    expect(
      keep([mine], [{ ...mine, ...over, anchor: on("40%") }]).merged!.comments[0]!.anchor,
    ).toEqual(on());
  const words = comment({ anchor: on("4%"), text: "Approved" });
  const swapped = keep([words], [{ ...words, updated: words.updated + 1, anchor: on("40%") }]);
  expect(swapped.merged!.comments[0]!.anchor).toEqual(on("4%"));
});

test("a text the reader takes from a link comes without the link's anchor (decision 208)", () => {
  // Both anchors would otherwise be asked for by one button that shows the text alone.
  const mine = comment({ anchor: { kind: "heading", slug: "terms" }, text: "Mine" });
  const theirs = { ...mine, updated: mine.updated + 1, text: "Theirs" };
  const { offered } = keep([mine], [{ ...theirs, anchor: { kind: "heading", slug: "fees" } }]);
  expect(offered).toEqual([theirs]);
});

describe("a link or a file changes no comment's text here without asking (decision 196)", () => {
  // A link is written by anyone and names any ids it likes. Merged by "last edit
  // wins" alone, it rewrote the text of a reviewer's comment without a word.
  const mine = comment({ id: "a", text: "Mine", updated: 1_700_000_000_100 });

  test("a newer copy with another text is held back whole, and the comment here stays", () => {
    const theirs = comment({ id: "a", text: "Theirs", updated: 1_700_000_000_200, resolved: true });
    const { merged, held, offered } = keep([mine], [theirs]);
    expect(merged?.comments).toEqual([mine]);
    expect(offered).toEqual([theirs]);
    expect(held).toEqual([]);
    // Nothing of the copy is stored: a save or a reload keeps the text here.
    expect(merged?.dirty).toBe(false);
    expect(merged?.changed).toBe(0);
  });

  test("a newer copy with the same text merges at once: a resolve is no new text", () => {
    const theirs = comment({ ...mine, updated: 1_700_000_000_200, resolved: true });
    const { merged, offered } = keep([mine], [theirs]);
    expect(merged?.comments).toEqual([theirs]);
    expect(offered).toEqual([]);
  });

  test("an older copy with another text is neither merged nor offered", () => {
    const theirs = comment({ id: "a", text: "Theirs", updated: 1_700_000_000_050 });
    const { merged, offered } = keep([mine], [theirs]);
    expect(merged?.comments).toEqual([mine]);
    expect(offered).toEqual([]);
  });

  test("a comment this browser does not have still merges at once, beside a held one", () => {
    const theirs = comment({ id: "a", text: "Theirs", updated: 1_700_000_000_200 });
    const fresh = comment({ id: "b", text: "New here" });
    const { merged, offered } = keep([mine], [theirs, fresh]);
    expect(merged?.comments).toEqual([mine, fresh]);
    expect(merged?.changed).toBe(1);
    expect(offered).toEqual([theirs]);
  });

  test("a tombstone older than the offered copy is dropped with it, so it cannot delete the comment", () => {
    // Without the copy that beat it, the tombstone would be newer than the
    // comment here and remove it: a deletion nobody was asked about.
    const theirs = comment({ id: "a", text: "Theirs", updated: 1_700_000_000_300 });
    const { merged, held, offered } = keep(
      [mine],
      [theirs],
      [{ id: "a", deleted: 1_700_000_000_200 }],
    );
    expect(merged?.comments).toEqual([mine]);
    expect(merged?.deleted).toEqual([]);
    expect(held).toEqual([]);
    expect(offered).toEqual([theirs]);
  });

  test("a deletion not older than the copy is the one held, and the copy's text does not slip in", () => {
    // 119 held the tombstone and then merged the rest, so the copy it had
    // beaten replaced the text of the comment the reader was asked to delete.
    const theirs = comment({ id: "a", text: "Theirs", updated: 1_700_000_000_200 });
    const deletion = { id: "a", deleted: 1_700_000_000_200 };
    const { merged, held, offered } = keep([mine], [theirs], [deletion]);
    expect(merged?.comments).toEqual([mine]);
    expect(held).toEqual([deletion]);
    expect(offered).toEqual([]);
  });

  test("offers are bounded by the comments here: one per comment, at most the cap", () => {
    const local = Array.from({ length: MAX_COMMENTS }, (_, i) =>
      comment({ id: `c${i}`, text: `Mine ${i}` }),
    );
    const theirs = local.map((c) => ({ ...c, text: "x".repeat(8), updated: c.updated + 1 }));
    const { merged, offered } = keep(local, theirs);
    expect(merged?.comments).toEqual(local);
    expect(offered).toHaveLength(MAX_COMMENTS);
    expect(new Set(offered.map((c) => c.id)).size).toBe(MAX_COMMENTS);
  });
});

/** The reader refused "Theirs" for comment "a" (decision 200). */
const refusedTheirs = (c: DocComment) => c.id === "a" && c.text === "Theirs";

describe("a text the reader refused is held and not offered again (decision 200)", () => {
  // 196 forgot a refusal with the page, so the same link or file asked the same
  // question each time it was opened. The hook knows which texts were refused.
  const mine = comment({ id: "a", text: "Mine", updated: 1_700_000_000_100 });
  const keepRefusing = (comments: DocComment[], deleted: Tombstone[] = []) =>
    mergeKeepingLocal({ comments: [mine], deleted: [] }, { comments, deleted }, refusedTheirs);

  test("a newer copy with the refused text is held back whole and not offered", () => {
    // Only the text decides (owner, 2026-12-04): coming back resolved and signed
    // by someone does not make the refused text an offer, nor slip those fields in.
    const theirs = comment({
      id: "a",
      text: "Theirs",
      author: "Someone",
      updated: 1_700_000_000_200,
      resolved: true,
    });
    const { merged, held, offered } = keepRefusing([theirs]);
    expect(merged?.comments).toEqual([mine]);
    expect(merged?.changed).toBe(0);
    expect(merged?.dirty).toBe(false);
    expect(offered).toEqual([]);
    expect(held).toEqual([]);
  });

  test("a copy with any other text is an offer, as under 196", () => {
    const other = comment({ id: "a", text: "Theirs, revised", updated: 1_700_000_000_200 });
    expect(keepRefusing([other]).offered).toEqual([other]);
  });

  test("a tombstone older than the refused copy is dropped with it, so it deletes nothing", () => {
    const theirs = comment({ id: "a", text: "Theirs", updated: 1_700_000_000_300 });
    const { merged, held } = keepRefusing([theirs], [{ id: "a", deleted: 1_700_000_000_200 }]);
    expect(merged?.comments).toEqual([mine]);
    expect(merged?.deleted).toEqual([]);
    expect(held).toEqual([]);
  });

  test("only would-be offers are checked: a new comment and a same-text copy merge at once", () => {
    const resolved = comment({ ...mine, updated: 1_700_000_000_200, resolved: true });
    const fresh = comment({ id: "b", text: "New here" });
    const { merged, offered } = mergeKeepingLocal(
      { comments: [mine], deleted: [] },
      { comments: [resolved, fresh], deleted: [] },
      () => true,
    );
    expect(merged?.comments).toEqual([resolved, fresh]);
    expect(offered).toEqual([]);
  });
});
