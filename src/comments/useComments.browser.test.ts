import { act, createElement as h, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { LoadedDocument } from "../inputs/types";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { heldDraft, listDrafts, openDraft, releaseDraft, saveDraft } from "../share/draft";
import { DRAFT_STORAGE_KEY } from "../share/types";
import { encodeDoc } from "../share/fragment";
import { buildAnchorIndex, resolveAnchor } from "./anchors";
import { AUTHOR_KEY } from "./author";
import { contentKey, draftAlias } from "./identity";
import { decodeComments, encodeComments } from "./payload";
import { parseCommentsText, serializeComments } from "./schema";
import { openCommentStore } from "./store";
import type { Anchor, DocComment } from "./types";
import { useComments, type CommentNotice, type CommentsApi } from "./useComments";

/**
 * The hook that owns a document's comments: deleting leaves a tombstone so
 * nothing brings the comment back (decision 95), a saved name is stamped on
 * new comments only (decision 97), and a list that could not be read is never
 * written over.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const heading: Anchor = { kind: "heading", slug: "goals" };
let root: Root | null = null;
let n = 0;

/** A file name no other test used, so each test has its own record in the shared database. */
const freshDoc = (): LoadedDocument => ({
  markdown: "# T\n\n## Goals\n\nText.\n",
  source: { kind: "file", name: `hook-${crypto.randomUUID()}-${n++}.md` },
});
const keyOf = (doc: LoadedDocument) => `file:${(doc.source as { name: string }).name}`;

/** Every notice the hook raised in the page (a share link's import), newest last. */
const notices: CommentNotice[] = [];

function Harness({ doc, report }: { doc: LoadedDocument; report: (api: CommentsApi) => void }) {
  report(useComments({ doc, onNotice: (notice) => notices.push(notice) }));
  return null;
}

function mount(doc: LoadedDocument) {
  const result: { current: CommentsApi | null } = { current: null };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(Harness, { doc, report: (api) => (result.current = api) })));
  return result;
}

const settle = (ms = 50) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const ready = async (api: { current: CommentsApi | null }) => {
  await expect.poll(() => api.current?.ready).toBe(true);
};

const comment = (over: Partial<DocComment> = {}): DocComment => ({
  id: "from-a-file",
  anchor: heading,
  text: "From a colleague",
  created: 1_700_000_000_000,
  updated: 1_700_000_000_000,
  resolved: false,
  ...over,
});
const sidecar = (comments: DocComment[]) =>
  new File([serializeComments(comments)], "x.comments.json", { type: "application/json" });

beforeEach(() => {
  localStorage.removeItem(AUTHOR_KEY);
  notices.length = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("a folder deck (decision 215)", () => {
  test("has no identity: nothing written on it is stored, under its own key or a file's", async () => {
    const api = mount({
      markdown: "# T\n\n## Goals\n",
      source: {
        kind: "folder-deck",
        root: "opfs",
        folder: null,
        path: "adr",
        name: "adr",
        files: [{ path: "adr/a.md", line: 1 }],
        leftOut: [],
        levels: [1],
      },
    });
    // Saved marks wait for a key or for this answer, which keeps them for the page (105).
    await expect.poll(() => api.current?.unidentified).toBe(true);
    expect(api.current!.key).toBeNull();
    act(() => void api.current!.add(heading, "Lost?"));
    expect(api.current!.comments).toEqual([]);
  });
});

describe("deleting a comment", () => {
  test("leaves a tombstone, so the same comment in an older sidecar does not return", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Doomed"));
    const added = api.current!.comments[0]!;
    // The colleague's file still has the comment as it was before the deletion.
    const before = sidecar([added]);
    act(() => api.current!.remove(added.id));
    expect(api.current!.comments).toEqual([]);
    expect(api.current!.deleted.map((t) => t.id)).toEqual([added.id]);

    const notice = await act(() => api.current!.importFile(before));
    expect(notice.message).toContain("Nothing new");
    expect(api.current!.comments).toEqual([]);

    // The deletion is stored, so a reload (a new hook on the same document) keeps it.
    await settle();
    const stored = await (await openCommentStore()).read(keyOf(doc));
    expect(stored.comments).toEqual([]);
    expect(stored.deleted.map((t) => t.id)).toEqual([added.id]);
  });

  test("a file that would delete a comment here keeps it and asks; Delete removes it (decision 119)", async () => {
    // A file can carry up to 500 tombstones for any ids. Applied silently, a
    // file someone sent could wipe a reviewer's comments without a word.
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Mine"));
    const mine = api.current!.comments[0]!;
    const file = new File(
      [serializeComments([comment()], [{ id: mine.id, deleted: mine.updated + 10 }])],
      "x.comments.json",
    );
    const notice = await act(() => api.current!.importFile(file));
    expect(notice.message).toBe(
      "Imported 1 comment. It also deletes 1 of your comments here; it stays unless you delete it.",
    );
    expect(api.current!.comments.map((c) => c.id).toSorted()).toEqual(
      [mine.id, "from-a-file"].toSorted(),
    );
    // Nothing deleted is stored either, so a reload keeps the comment too.
    await settle();
    const store = await openCommentStore();
    expect((await store.read(keyOf(doc))).deleted).toEqual([]);

    expect(notice.action?.label).toBe("Delete 1 comment");
    let after: CommentNotice | undefined;
    act(() => {
      after = notice.action!.run();
    });
    expect(after).toEqual({ message: "Deleted 1 comment.", tone: "info" });
    expect(api.current!.comments.map((c) => c.id)).toEqual(["from-a-file"]);
    await settle();
    expect((await store.read(keyOf(doc))).deleted.map((t) => t.id)).toEqual([mine.id]);
  });

  test("leaving the question unanswered keeps the comment", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Mine"));
    const mine = api.current!.comments[0]!;
    const file = new File(
      [serializeComments([], [{ id: mine.id, deleted: mine.updated + 10 }])],
      "x.comments.json",
    );
    const notice = await act(() => api.current!.importFile(file));
    expect(notice.message).toBe(
      "It also deletes 1 of your comments here; it stays unless you delete it.",
    );
    // Another change saves the list: the held deletion must not ride along with it.
    act(() => api.current!.setResolved(mine.id, true));
    await settle();
    expect(api.current!.comments.map((c) => c.id)).toEqual([mine.id]);
    expect((await (await openCommentStore()).read(keyOf(doc))).comments).toHaveLength(1);
  });

  test("a share link that would delete a comment here keeps it and asks too", async () => {
    const doc: LoadedDocument = {
      markdown: "# T\n\n## Goals\n\nText.\n",
      source: { kind: "url", url: `https://docs.example/${crypto.randomUUID()}.md`, trusted: true },
    };
    const key = `url:${(doc.source as { url: string }).url}`;
    const store = await openCommentStore();
    const mine = comment({ id: "mine-before-the-link", text: "Mine" });
    await store.save(key, [mine]);
    const value = await encodeComments([], [{ id: mine.id, deleted: mine.updated + 10 }]);
    history.replaceState(null, "", `#c=${value}`);

    const api = mount(doc);
    await ready(api);
    await expect.poll(() => notices.length).toBe(1);
    expect(notices[0]!.message).toBe(
      "This link carries 0 comments; open Comments to read them. It also deletes 1 of your comments here; it stays unless you delete it.",
    );
    expect(api.current!.comments.map((c) => c.id)).toEqual([mine.id]);
    expect(location.hash).toBe("");

    act(() => void notices[0]!.action!.run());
    expect(api.current!.comments).toEqual([]);
    expect(notices.at(-1)).toEqual({ message: "Deleted 1 comment.", tone: "info" });
  });

  test("an edit made after the deletion brings the comment back", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "First"));
    const first = api.current!.comments[0]!;
    act(() => api.current!.remove(first.id));
    const edited = { ...first, text: "Second thoughts", updated: first.updated + 60_000 };
    const notice = await act(() => api.current!.importFile(sidecar([edited])));
    expect(notice.message).toBe("Imported 1 comment.");
    expect(api.current!.comments.map((c) => c.text)).toEqual(["Second thoughts"]);
    expect(api.current!.deleted).toEqual([]);
  });
});

describe("a newer text from a link or a file waits for the reader (decision 196)", () => {
  // "Last edit wins" (65) let a link someone sent rewrite the text of any comment
  // whose id it named. The copy is held as an offer until the reader answers.
  const OFFERS_ONE =
    "It has a newer text for 1 of your comments here; it stays as it is until you choose.";

  /** A document with one comment of this browser's, and a newer copy of it with another text. */
  const withMine = async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Mine"));
    const mine = api.current!.comments[0]!;
    const theirs: DocComment = { ...mine, text: "Theirs", updated: mine.updated + 10 };
    return { doc, api, mine, theirs };
  };

  test("a file with a changed text leaves the comment as it is, offers the text and stores nothing", async () => {
    const { doc, api, mine, theirs } = await withMine();
    const notice = await act(() => api.current!.importFile(sidecar([theirs, comment()])));
    expect(notice.message).toBe(`Imported 1 comment. ${OFFERS_ONE}`);
    expect(notice.action).toBeUndefined();
    expect(api.current!.comments.find((c) => c.id === mine.id)).toEqual(mine);
    expect(api.current!.offers).toEqual([theirs]);
    // A reload (a new read of the store) finds the text of this browser.
    await settle();
    const stored = await (await openCommentStore()).read(keyOf(doc));
    expect(stored.comments.find((c) => c.id === mine.id)).toEqual(mine);
  });

  test("accepting the offer applies the copy and stores it", async () => {
    const { doc, api, mine } = await withMine();
    const theirs: DocComment = {
      ...mine,
      text: "Theirs",
      updated: mine.updated + 10,
      edited: mine.updated + 10,
      resolved: true,
    };
    await act(() => api.current!.importFile(sidecar([theirs])));
    act(() => api.current!.acceptOffers([mine.id]));
    // The whole copy: the text with its time and its resolved state, so both browsers hold the same comment.
    expect(api.current!.comments).toEqual([theirs]);
    expect(api.current!.offers).toEqual([]);
    await settle();
    expect((await (await openCommentStore()).read(keyOf(doc))).comments).toEqual([theirs]);
  });

  test("keeping the local text drops the offer and changes nothing", async () => {
    const { doc, api, mine, theirs } = await withMine();
    await act(() => api.current!.importFile(sidecar([theirs])));
    act(() => api.current!.declineOffers([mine.id]));
    expect(api.current!.offers).toEqual([]);
    expect(api.current!.comments).toEqual([mine]);
    // The next save must not carry the refused text along.
    act(() => void api.current!.add(heading, "Another"));
    await settle();
    const stored = await (await openCommentStore()).read(keyOf(doc));
    expect(stored.comments.find((c) => c.id === mine.id)).toEqual(mine);
  });

  test("a share link with a changed text asks too, and a reload does not bring the offer back", async () => {
    const doc: LoadedDocument = {
      markdown: "# T\n\n## Goals\n\nText.\n",
      source: { kind: "url", url: `https://docs.example/${crypto.randomUUID()}.md`, trusted: true },
    };
    const key = `url:${(doc.source as { url: string }).url}`;
    const store = await openCommentStore();
    const mine = comment({ id: "mine-before-the-link", text: "Mine" });
    await store.save(key, [mine]);
    const theirs = { ...mine, text: "Theirs", updated: mine.updated + 10 };
    history.replaceState(null, "", `#c=${await encodeComments([theirs])}`);

    const api = mount(doc);
    await ready(api);
    await expect.poll(() => notices.length).toBe(1);
    expect(notices[0]!.message).toBe(
      `This link carries 1 comment; open Comments to read it. ${OFFERS_ONE}`,
    );
    // No action of its own: the shell adds "Show comments", where the offer is answered.
    expect(notices[0]!.action).toBeUndefined();
    expect(api.current!.comments).toEqual([mine]);
    expect(api.current!.offers).toEqual([theirs]);
    // The link's comments left the address at import, so a reload has nothing to offer again.
    expect(location.hash).toBe("");

    act(() => api.current!.declineOffers([mine.id]));
    act(() => root?.unmount());
    const again = mount(doc);
    await ready(again);
    await settle();
    expect(again.current!.comments).toEqual([mine]);
    expect(again.current!.offers).toEqual([]);
    expect(notices).toHaveLength(1);
  });

  test("an unanswered offer does not survive a reload either: nothing of it was stored", async () => {
    const { doc, api, mine, theirs } = await withMine();
    await act(() => api.current!.importFile(sidecar([theirs])));
    await settle();
    act(() => root?.unmount());
    const again = mount(doc);
    await ready(again);
    expect(again.current!.comments).toEqual([mine]);
    expect(again.current!.offers).toEqual([]);
  });

  test("a hostile text is held as the text it is, within the file's own limits", async () => {
    const { api, mine } = await withMine();
    const markup = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    await act(() =>
      api.current!.importFile(sidecar([{ ...mine, text: markup, updated: mine.updated + 10 }])),
    );
    expect(api.current!.offers.map((o) => o.text)).toEqual([markup]);
    // A text longer than a comment may be refuses the whole file, offered or not.
    const tooLong = { ...mine, text: "x".repeat(4001), updated: mine.updated + 20 };
    const notice = await act(() => api.current!.importFile(sidecar([tooLong])));
    expect(notice.tone).toBe("error");
    expect(api.current!.offers.map((o) => o.text)).toEqual([markup]);
  });

  test("offers are one per comment: a later file replaces an offer, it does not add one", async () => {
    // A link or a file opened again and again must not grow a list in this page.
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    for (const text of ["One", "Two", "Three"]) act(() => void api.current!.add(heading, text));
    const local = api.current!.comments;
    for (let round = 1; round <= 4; round++) {
      const copies = local.map((c) => ({
        ...c,
        text: `${c.text}, round ${round}`,
        updated: c.updated + round,
      }));
      await act(() => api.current!.importFile(sidecar(copies)));
    }
    expect(api.current!.offers).toHaveLength(3);
    expect(api.current!.offers.map((o) => o.text).toSorted()).toEqual([
      "One, round 4",
      "Three, round 4",
      "Two, round 4",
    ]);
    // An earlier copy opened after a later one does not take the offer back.
    const stale = local.map((c) => ({ ...c, text: "Stale", updated: c.updated + 1 }));
    await act(() => api.current!.importFile(sidecar(stale)));
    expect(api.current!.offers.map((o) => o.text)).not.toContain("Stale");
    expect(api.current!.comments).toEqual(local);
  });

  test("a change the reader makes after the offer arrived is the later one, and deleting drops the offer", async () => {
    // Accepting merges the held copy as it would have merged on arrival now:
    // a copy the comment here has overtaken would change nothing, so it is no offer.
    // The comment here and the copy are both dated in the past, so a resolve now is later.
    const api = mount(freshDoc());
    await ready(api);
    const mine = comment({ id: "mine", text: "Mine" });
    await act(() => api.current!.importFile(sidecar([mine, comment({ id: "other" })])));
    const theirs = { ...mine, text: "Theirs", updated: mine.updated + 10 };
    await act(() => api.current!.importFile(sidecar([theirs])));
    expect(api.current!.offers).toEqual([theirs]);
    act(() => api.current!.setResolved(mine.id, true));
    expect(api.current!.offers).toEqual([]);
    expect(api.current!.comments.find((c) => c.id === mine.id)?.text).toBe("Mine");

    // A copy dated ahead of the clock outlives the resolve, but not the comment.
    const ahead = { ...mine, text: "Ahead", updated: Date.now() + 60_000, resolved: true };
    await act(() => api.current!.importFile(sidecar([ahead])));
    expect(api.current!.offers).toEqual([ahead]);
    act(() => api.current!.remove(mine.id));
    expect(api.current!.offers).toEqual([]);
    act(() => api.current!.acceptOffers([mine.id]));
    expect(api.current!.comments.map((c) => c.id)).toEqual(["other"]);
  });

  test("a file that both deletes and rewrites comments asks each question on its own", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Rewritten"));
    act(() => void api.current!.add(heading, "Deleted"));
    const [a, b] = api.current!.comments as [DocComment, DocComment];
    const theirs = { ...a, text: "Theirs", updated: a.updated + 10 };
    const file = new File(
      [serializeComments([theirs], [{ id: b.id, deleted: b.updated + 10 }])],
      "x.comments.json",
    );
    const notice = await act(() => api.current!.importFile(file));
    expect(notice.message).toBe(
      `It also deletes 1 of your comments here; it stays unless you delete it. ${OFFERS_ONE}`,
    );
    expect(notice.action?.label).toBe("Delete 1 comment");
    act(() => void notice.action!.run());
    // The deletion was agreed to; the text still waits.
    expect(api.current!.comments).toEqual([a]);
    expect(api.current!.offers).toEqual([theirs]);
  });
});

describe("a text the reader refused is not offered again in this browser (decision 200)", () => {
  // Under 196 "Keep my text" lasted until the page closed: the same link or file
  // opened again asked the same question again.
  const OFFERS_ONE =
    "It has a newer text for 1 of your comments here; it stays as it is until you choose.";

  const withMine = async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Mine"));
    const mine = api.current!.comments[0]!;
    const theirs: DocComment = { ...mine, text: "Theirs", updated: mine.updated + 10 };
    return { doc, api, mine, theirs };
  };

  test("the same file opened again, here or after a reload, offers nothing and changes nothing", async () => {
    const { doc, api, mine, theirs } = await withMine();
    await act(() => api.current!.importFile(sidecar([theirs])));
    act(() => api.current!.declineOffers([mine.id]));

    // The refused copy is not counted as an offer, and it comes back resolved too: only the text decides.
    const again = await act(() =>
      api.current!.importFile(sidecar([{ ...theirs, resolved: true }])),
    );
    expect(again.message).toBe("Nothing new: every comment in the file is already here.");
    expect(api.current!.offers).toEqual([]);

    await settle();
    act(() => root?.unmount());
    const reloaded = mount(doc);
    await ready(reloaded);
    const later = await act(() => reloaded.current!.importFile(sidecar([theirs])));
    expect(later.message).toBe("Nothing new: every comment in the file is already here.");
    expect(reloaded.current!.offers).toEqual([]);
    expect(reloaded.current!.comments).toEqual([mine]);
  });

  test("a different text for the same comment is offered again", async () => {
    const { api, mine, theirs } = await withMine();
    await act(() => api.current!.importFile(sidecar([theirs])));
    act(() => api.current!.declineOffers([mine.id]));
    const revised = { ...theirs, text: "Theirs, revised", updated: theirs.updated + 10 };
    const notice = await act(() => api.current!.importFile(sidecar([revised])));
    expect(notice.message).toBe(OFFERS_ONE);
    expect(api.current!.offers).toEqual([revised]);
  });

  test("taking a text records no refusal, and a declined offer records only its own comment", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "One"));
    act(() => void api.current!.add(heading, "Two"));
    const [a, b] = api.current!.comments as [DocComment, DocComment];
    const copies = [a, b].map((c) => ({
      ...c,
      text: `${c.text}, theirs`,
      updated: c.updated + 10,
    }));
    await act(() => api.current!.importFile(sidecar(copies)));
    act(() => api.current!.acceptOffers([a.id]));
    act(() => api.current!.declineOffers([b.id]));
    await settle();
    const refusals = await (await openCommentStore()).refusals(keyOf(doc));
    expect(refusals.map((r) => r.id)).toEqual([b.id]);
    // What is kept is a hash, not the text the reader turned down.
    expect(JSON.stringify(refusals)).not.toContain("theirs");
  });

  test("the same share link opened again does not ask again", async () => {
    const doc: LoadedDocument = {
      markdown: "# T\n\n## Goals\n\nText.\n",
      source: { kind: "url", url: `https://docs.example/${crypto.randomUUID()}.md`, trusted: true },
    };
    const key = `url:${(doc.source as { url: string }).url}`;
    const store = await openCommentStore();
    const mine = comment({ id: "mine-before-the-link", text: "Mine" });
    await store.save(key, [mine]);
    const link = `#c=${await encodeComments([{ ...mine, text: "Theirs", updated: mine.updated + 10 }])}`;

    history.replaceState(null, "", link);
    const api = mount(doc);
    await ready(api);
    await expect.poll(() => notices.length).toBe(1);
    act(() => api.current!.declineOffers([mine.id]));
    await settle();
    act(() => root?.unmount());

    history.replaceState(null, "", link);
    const again = mount(doc);
    await ready(again);
    await expect.poll(() => notices.length).toBe(2);
    expect(notices[1]!.message).toBe("This link carries 1 comment; open Comments to read it.");
    expect(again.current!.offers).toEqual([]);
    expect(again.current!.comments).toEqual([mine]);
  });

  test("without IndexedDB a refusal lasts until the page closes, then the text is offered again (196)", async () => {
    vi.stubGlobal("indexedDB", undefined);
    try {
      const { doc, api, mine, theirs } = await withMine();
      expect(api.current!.persistent).toBe(false);
      await act(() => api.current!.importFile(sidecar([theirs])));
      act(() => api.current!.declineOffers([mine.id]));
      await act(() => api.current!.importFile(sidecar([theirs])));
      expect(api.current!.offers).toEqual([]);

      // A new page has a new memory store: the comment comes from the file, then its newer text is offered.
      act(() => root?.unmount());
      const reloaded = mount(doc);
      await ready(reloaded);
      await act(() => reloaded.current!.importFile(sidecar([mine])));
      await act(() => reloaded.current!.importFile(sidecar([theirs])));
      expect(reloaded.current!.offers).toEqual([theirs]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("when a comment's text last changed (decisions 171 and 185)", () => {
  // A comment stores one `updated` for any change, and a reopen must move it
  // for merges to work, so "edited" needs a time of its own.
  test("resolving and reopening a comment never edited records that its text dates from its creation", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Plain"));
    const added = api.current!.comments[0]!;
    // Nothing has changed yet: the comment is written as a build before 171 wrote it.
    expect("edited" in added).toBe(false);
    act(() => api.current!.setResolved(added.id, true));
    act(() => api.current!.setResolved(added.id, false));
    const reopened = api.current!.comments[0]!;
    expect(reopened.updated).toBeGreaterThan(added.created);
    expect(reopened.edited).toBe(added.created);
    await settle();
    expect((await (await openCommentStore()).read(keyOf(doc))).comments).toEqual([reopened]);
  });

  test("an edit that changes the text moves `edited` with `updated`", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "First take"));
    const id = api.current!.comments[0]!.id;
    act(() => api.current!.update(id, "Second take"));
    const changed = api.current!.comments[0]!;
    expect(changed.edited).toBe(changed.updated);
    expect(changed.edited).toBeGreaterThan(changed.created);
    // A later reopen moves `updated` and leaves the text's time alone.
    act(() => api.current!.setResolved(id, true));
    act(() => api.current!.setResolved(id, false));
    expect(api.current!.comments[0]!.edited).toBe(changed.edited);
    expect(api.current!.comments[0]!.updated).toBeGreaterThan(changed.updated);
  });

  test("saving the text a comment already has changes nothing", async () => {
    // Otherwise Save without a change would read as an edit, or, on a comment
    // without the field, move `updated` past `created` under the old rule.
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Unchanged"));
    const added = api.current!.comments[0]!;
    act(() => api.current!.update(added.id, "Unchanged"));
    expect(api.current!.comments[0]).toEqual(added);
  });

  test("a comment edited before 171 gets no field from a resolve: its text's time is unknown", async () => {
    // `updated` after `created` may be an edit or a reopen; the old rule keeps reading it.
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    const old = comment({ updated: 1_700_000_060_000 });
    await act(() => api.current!.importFile(sidecar([old])));
    act(() => api.current!.setResolved(old.id, true));
    expect("edited" in api.current!.comments[0]!).toBe(false);
  });
});

describe("a ?src= document's key (decision 120)", () => {
  test("is the address without its query, and comments under the old key move to it once", async () => {
    const path = `https://docs.example/${crypto.randomUUID()}.md`;
    const doc: LoadedDocument = {
      markdown: "# T\n\n## Goals\n\nText.\n",
      source: { kind: "url", url: `${path}?t=secret-token`, trusted: true },
    };
    const store = await openCommentStore();
    const old = comment({ id: "saved-under-the-old-key", text: "Before 120" });
    await store.save(`url:${path}?t=secret-token`, [old]);

    const api = mount(doc);
    await ready(api);
    expect(api.current!.key).toBe(`url:${path}`);
    expect(api.current!.comments.map((c) => c.id)).toEqual([old.id]);
    await settle();
    // The token is gone from the database: the old record is deleted once it moved.
    expect((await store.read(`url:${path}?t=secret-token`)).comments).toEqual([]);
    expect((await store.read(`url:${path}`)).comments.map((c) => c.id)).toEqual([old.id]);
  });
});

describe("a second tab", () => {
  test("a stale save does not overwrite its comments or bring back its deletions", async () => {
    const doc = freshDoc();
    const api = mount(doc);
    await ready(api);
    act(() => void api.current!.add(heading, "Kept"));
    act(() => void api.current!.add(heading, "Deleted in the other tab"));
    await settle();
    const [kept, gone] = api.current!.comments as [DocComment, DocComment];

    // The other tab deletes one comment and adds one, straight into the store.
    const store = await openCommentStore();
    const other = comment({ id: "from-tab-two", text: "Added in the other tab" });
    await store.merge(keyOf(doc), {
      comments: [other],
      deleted: [{ id: gone.id, deleted: gone.updated + 5 }],
    });

    // This tab still shows its stale list; its next change saves it.
    act(() => api.current!.setResolved(kept.id, true));
    await settle();
    const stored = await store.read(keyOf(doc));
    expect(stored.comments.map((c) => c.id).toSorted()).toEqual([kept.id, other.id].toSorted());
    expect(stored.deleted.map((t) => t.id)).toEqual([gone.id]);
    // And this tab now shows what the other one did.
    expect(api.current!.comments.map((c) => c.id).toSorted()).toEqual(
      [kept.id, other.id].toSorted(),
    );
  });
});

describe("a list that cannot be read", () => {
  test("is never written over: new comments stay in the page until it can be read again", async () => {
    const doc = freshDoc();
    const store = await openCommentStore();
    const saved = comment({ id: "saved-before", text: "Saved before" });
    await store.save(keyOf(doc), [saved]);

    // Reads fail (an unreadable profile, a blocked database) until `broken` is cleared.
    let broken = true;
    const get = IDBObjectStore.prototype.get;
    vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof get>
    ) {
      if (broken && this.transaction?.mode === "readonly") throw new DOMException("unreadable");
      return get.apply(this, args);
    });

    const api = mount(doc);
    await ready(api);
    expect(api.current!.unreadable).toBe(true);
    expect(api.current!.persistent).toBe(false);
    expect(api.current!.comments).toEqual([]);

    act(() => void api.current!.add(heading, "Written while unreadable"));
    await settle();
    broken = false;
    // Nothing was written: the saved comment is the only one stored.
    expect((await store.read(keyOf(doc))).comments.map((c) => c.id)).toEqual(["saved-before"]);

    // The next change finds the list readable, merges with it, and clears the warning.
    act(() => void api.current!.add(heading, "Written after"));
    await expect.poll(() => api.current!.unreadable).toBe(false);
    await settle();
    const texts = (await store.read(keyOf(doc))).comments.map((c) => c.text).toSorted();
    expect(texts).toEqual(["Saved before", "Written after", "Written while unreadable"]);
    expect(api.current!.comments).toHaveLength(3);
  });
});

describe("the display name (decision 97)", () => {
  test("is empty by default and new comments carry no name", async () => {
    const api = mount(freshDoc());
    await ready(api);
    expect(api.current!.author).toBe("");
    act(() => void api.current!.add(heading, "Anonymous"));
    expect("author" in api.current!.comments[0]!).toBe(false);
  });

  test("is kept in localStorage, stamped on new comments, and an edit keeps what a comment had", async () => {
    const api = mount(freshDoc());
    await ready(api);
    act(() => api.current!.setAuthor("  Reviewer A  "));
    expect(localStorage.getItem(AUTHOR_KEY)).toBe("  Reviewer A  ");
    act(() => void api.current!.add(heading, "Signed"));
    expect(api.current!.comments[0]?.author).toBe("Reviewer A");

    act(() => api.current!.setAuthor("Someone else"));
    act(() => api.current!.update(api.current!.comments[0]!.id, "Edited"));
    expect(api.current!.comments[0]).toMatchObject({ text: "Edited", author: "Reviewer A" });
  });

  test("clearing the field stops naming new comments and rewrites no old one", async () => {
    const api = mount(freshDoc());
    await ready(api);
    act(() => api.current!.setAuthor("Reviewer A"));
    act(() => void api.current!.add(heading, "Signed"));
    act(() => api.current!.setAuthor(""));
    expect(localStorage.getItem(AUTHOR_KEY)).toBeNull();
    act(() => void api.current!.add(heading, "Unsigned"));
    expect(api.current!.comments.map((c) => c.author)).toEqual(["Reviewer A", undefined]);
  });

  test("a saved name is read when the page opens", async () => {
    localStorage.setItem(AUTHOR_KEY, "Reviewer A");
    const api = mount(freshDoc());
    await ready(api);
    expect(api.current!.author).toBe("Reviewer A");
  });

  test("a name that is only spaces, or has a control character, is not stamped", async () => {
    const api = mount(freshDoc());
    await ready(api);
    for (const bad of ["   ", "Re\u0000viewer", "x".repeat(41)]) {
      act(() => api.current!.setAuthor(bad));
      act(() => void api.current!.add(heading, `Odd ${bad.length}`));
    }
    expect(api.current!.comments.map((c) => "author" in c)).toEqual([false, false, false]);
  });
});

/** Mounts the hook on a document that can be swapped or rendered again, as the app does. */
function mountSwappable(doc: LoadedDocument) {
  const api: { current: CommentsApi | null } = { current: null };
  const report = (a: CommentsApi) => (api.current = a);
  const container = document.createElement("div");
  document.body.append(container);
  const own = createRoot(container);
  const render = (next: LoadedDocument) => act(() => own.render(h(Harness, { doc: next, report })));
  render(doc);
  return { api, render, unmount: () => act(() => own.unmount()) };
}

describe("a share link pasted into the address bar (decision 65)", () => {
  afterEach(() => history.replaceState(null, "", location.pathname));

  test("waits for the document it opens, and never merges into the one on screen", async () => {
    // Pasting `#doc=…&c=…` changes only the hash. The link's comments decode
    // in a few milliseconds; the document behind them is decoded and rendered
    // after that, so the comments merged into the document still on screen.
    const shown: LoadedDocument = {
      markdown: `# On screen ${crypto.randomUUID()}\n\n## Goals\n\nA.\n`,
      source: { kind: "fragment" },
    };
    const linked = `# Linked ${crypto.randomUUID()}\n\n## Goals\n\nB.\n`;
    const page = mountSwappable(shown);
    await ready(page.api);
    const shownKey = page.api.current!.key;

    const hash = `#doc=${await encodeDoc(linked)}&c=${await encodeComments([comment()])}`;
    history.replaceState(null, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await settle(100);
    expect(page.api.current!.key).toBe(shownKey);
    expect(page.api.current!.comments).toEqual([]);
    expect(notices).toEqual([]);

    page.render({ markdown: linked, source: { kind: "fragment" } });
    await expect.poll(() => page.api.current!.comments.map((c) => c.id)).toEqual([comment().id]);
    expect(page.api.current!.key).toBe(await contentKey(linked));
    await settle();
    expect((await (await openCommentStore()).read(shownKey!)).comments).toEqual([]);
    page.unmount();
  });
});

/** The hook with a step that runs inside the commit, before the hook's own effects run. */
function Racing({
  doc,
  report,
  afterCommit,
}: {
  doc: LoadedDocument;
  report: (api: CommentsApi) => void;
  afterCommit?: (() => void) | undefined;
}) {
  report(useComments({ doc, onNotice: (notice) => notices.push(notice) }));
  useLayoutEffect(() => afterCommit?.(), [afterCommit]);
  return null;
}

describe("two edits in quick succession (decision 65)", () => {
  afterEach(() => {
    releaseDraft();
    localStorage.clear();
  });

  test("keep the document's comments when the second arrives before the first is taken in", async () => {
    // The hook compared the rendered text with the last edit it was told of.
    // An edit that arrives after a render has committed and before the hook's
    // effect has run (an agent write, an editor flush outside a key event)
    // made the first text look like another document: a linked document then
    // took a new key, and its comments were gone from the panel.
    const opened = `# Linked ${crypto.randomUUID()}\n\n## Goals\n\nA.\n`;
    const api: { current: CommentsApi | null } = { current: null };
    const report = (a: CommentsApi) => (api.current = a);
    const show = (markdown: string, kind: "fragment" | "paste", afterCommit?: () => void) =>
      act(() =>
        root!.render(h(Racing, { doc: { markdown, source: { kind } }, report, afterCommit })),
      );
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    show(opened, "fragment");
    await ready(api);
    const key = api.current!.key;
    act(() => void api.current!.add(heading, "Keep me"));

    const first = `${opened}B`;
    const second = `${first}C`;
    api.current!.markEdit(first);
    show(first, "paste", () => api.current!.markEdit(second));
    show(second, "paste");
    await settle();
    expect(api.current!.key).toBe(key);
    expect(api.current!.comments.map((c) => c.text)).toEqual(["Keep me"]);
  });
});

describe("a heading whose GitHub slug is empty (decision 132)", () => {
  test("keeps its comment over a reload, and the comment exports and shares", async () => {
    // `## ???` has no GitHub slug. An anchor with an empty slug was stored,
    // then dropped by the schema on the next load, and an export or share
    // link that held it was refused whole as damaged.
    const doc: LoadedDocument = {
      markdown: "# T\n\n## ???\n\nText.\n",
      source: { kind: "file", name: `empty-slug-${crypto.randomUUID()}.md` },
    };
    const tree = parseMarkdown(doc.markdown);
    const index = buildAnchorIndex(tree, sectionize(tree));
    const anchor: Anchor = { kind: "heading", slug: index.headings[1]!.slug };

    const first = mountSwappable(doc);
    await ready(first.api);
    act(() => void first.api.current!.add(anchor, "Which question?"));
    await settle();
    const written = first.api.current!.comments;
    expect(parseCommentsText(serializeComments(written)).ok).toBe(true);
    expect((await decodeComments(await encodeComments(written))).ok).toBe(true);
    first.unmount();

    const reloaded = mountSwappable(doc);
    await ready(reloaded.api);
    expect(reloaded.api.current!.comments.map((c) => c.text)).toEqual(["Which question?"]);
    const [kept] = reloaded.api.current!.comments;
    expect(resolveAnchor(kept!.anchor, index, new Map()).status).toBe("attached");
    reloaded.unmount();
  });
});

describe("the comments of each draft (decisions 65 and 237)", () => {
  afterEach(() => {
    releaseDraft();
    localStorage.clear();
  });

  test("two drafts each find their own comments after a reload", async () => {
    // One alias served the one slot. With it, the second draft would open with the first one's comments.
    const d = `# D ${crypto.randomUUID()}\n\n## Goals\n\nText.\n`;
    saveDraft(d, { kind: "paste" });
    const first = heldDraft()!;
    const page = mountSwappable({ markdown: d, source: { kind: "paste" } });
    await ready(page.api);
    act(() => void page.api.current!.add(heading, "On D"));
    await settle();

    // A share link opens, and an edit makes it the user's own text.
    releaseDraft();
    const s = `# S ${crypto.randomUUID()}\n\n## Goals\n\nText.\n`;
    const sKey = await contentKey(s);
    page.render({ markdown: s, source: { kind: "fragment" } });
    await expect.poll(() => page.api.current!.key).toBe(sKey);
    act(() => void page.api.current!.add(heading, "On S"));
    const edited = `${s}\nMore.\n`;
    act(() => page.api.current!.markEdit(edited));
    saveDraft(edited, { kind: "paste" });
    page.render({ markdown: edited, source: { kind: "paste" } });
    await settle();
    const second = heldDraft()!;
    page.unmount();

    for (const [id, text] of [
      [first, "On D"],
      [second, "On S"],
    ] as const) {
      const reloaded = mountSwappable(openDraft(id)!);
      await ready(reloaded.api);
      expect(reloaded.api.current!.comments.map((c) => c.text)).toEqual([text]);
      reloaded.unmount();
    }
  });

  test("the text of before the list keeps its comments when its first edit moves it", async () => {
    const store = await openCommentStore();
    const key = `sha256:old-slot-${crypto.randomUUID()}`;
    await store.setAlias("draft", key);
    await store.save(key, [comment()]);
    const old: LoadedDocument = {
      markdown: `# Old ${crypto.randomUUID()}\n`,
      source: { kind: "paste" },
    };
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(old));
    const page = mountSwappable(openDraft()!);
    await ready(page.api);
    expect(page.api.current!.key).toBe(key);

    const edited = `${old.markdown}\nMore.\n`;
    act(() => page.api.current!.markEdit(edited));
    saveDraft(edited, { kind: "paste" });
    page.render({ markdown: edited, source: { kind: "paste" } });
    await settle();
    page.unmount();
    expect(listDrafts()).toHaveLength(1);
    expect(await store.getAlias(draftAlias(heldDraft()!))).toBe(key);
  });
});

/** A `?src=` document whose URL carries a token, with its key now and its key before decision 120. */
const urlDoc = (): { doc: LoadedDocument; next: string; legacy: string } => {
  const path = `https://docs.example/${crypto.randomUUID()}.md`;
  return {
    doc: {
      markdown: "# T\n\n## Goals\n\nText.\n",
      source: { kind: "url", url: `${path}?t=secret-token`, trusted: true },
    },
    next: `url:${path}`,
    legacy: `url:${path}?t=secret-token`,
  };
};

describe("the move of decision 120 (decision 132)", () => {
  test("an old record left beside a new key that has comments is merged and deleted at the next open", async () => {
    // A move whose delete did not happen left the token-bearing record behind;
    // the new key was no longer empty, so no later open looked at it again.
    const { doc, next, legacy } = urlDoc();
    const store = await openCommentStore();
    await store.save(next, [comment({ id: "under-the-new-key", text: "New" })]);
    await store.save(legacy, [comment({ id: "left-under-the-old-key", text: "Old" })]);

    const api = mount(doc);
    await ready(api);
    const both = ["left-under-the-old-key", "under-the-new-key"];
    expect(api.current!.comments.map((c) => c.id).toSorted()).toEqual(both);
    await settle();
    expect(await store.read(legacy)).toEqual({ comments: [], deleted: [] });
    expect((await store.read(next)).comments.map((c) => c.id).toSorted()).toEqual(both);
  });

  test("is one transaction: when the delete fails, the new key gets nothing and the next open moves it", async () => {
    // Merge and delete as two transactions: a delete that failed after the
    // merge left the token in the database for good.
    const { doc, next, legacy } = urlDoc();
    const store = await openCommentStore();
    const old = comment({ id: "saved-under-the-old-key", text: "Before 120" });
    await store.save(legacy, [old]);

    let broken = true;
    const del = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof del>
    ) {
      if (broken) throw new DOMException("delete failed", "UnknownError");
      return del.apply(this, args);
    });

    const page = mountSwappable(doc);
    await ready(page.api);
    await settle();
    broken = false;
    expect((await store.read(legacy)).comments.map((c) => c.id)).toEqual([old.id]);
    expect(await store.read(next)).toEqual({ comments: [], deleted: [] });
    page.unmount();

    const again = mountSwappable(doc);
    await ready(again.api);
    expect(again.api.current!.comments.map((c) => c.id)).toEqual([old.id]);
    await settle();
    expect(await store.read(legacy)).toEqual({ comments: [], deleted: [] });
    expect((await store.read(next)).comments.map((c) => c.id)).toEqual([old.id]);
    again.unmount();
  });
});
