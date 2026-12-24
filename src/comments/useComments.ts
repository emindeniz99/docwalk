import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LoadedDocument } from "../inputs/types";
import { m } from "../paraglide/messages.js";
import { draftHeld, draftWouldBeReplaced } from "../share/draft";
import { isDocHash, readFragment } from "../share/fragment";
import { cyrb53 } from "./anchors";
import { readAuthor, writeAuthor } from "./author";
import { contentKey, DRAFT_ALIAS, legacySourceKey, sourceKey } from "./identity";
import { commentsParam, decodeComments, hashWithoutComments } from "./payload";
import {
  cleanAuthor,
  dedupeTombstones,
  mergeKeepingLocal,
  mergeSets,
  parseCommentsText,
  tombstoneFor,
} from "./schema";
import { openCommentStore, type CommentStore } from "./store";
import {
  MAX_COMMENTS,
  MAX_SIDECAR_BYTES,
  type Anchor,
  type CommentSet,
  type DocComment,
  type Refusal,
  type Tombstone,
} from "./types";

export type CommentNotice = {
  message: string;
  tone: "info" | "error";
  /** Deletes the comments a link or file would delete here (decision 119), and says so. */
  action?: { label: string; run: () => CommentNotice };
};

export interface CommentsApi {
  /** The current document's comments; empty until they have loaded. */
  comments: DocComment[];
  /** The deletions that go with them (decision 95), for the sidecar and the share link. */
  deleted: Tombstone[];
  /** False while the document's comments load. */
  ready: boolean;
  /** The document's identity (decision 65), null while it loads; saved marks use it too (105). */
  key: string | null;
  /** The identity the document had before decision 120, or null: saved marks move from it once. */
  legacyKey: string | null;
  /**
   * True when the document has no identity because the browser cannot hash
   * its text (no `crypto.subtle`: plain http outside localhost). `key` then
   * stays null for good, and so do the comments and the saved marks.
   */
  unidentified: boolean;
  /** False when this browser cannot keep comments (no IndexedDB): they last until the page closes. */
  persistent: boolean;
  /** True when the document's saved comments could not be read: new ones stay in this page until they can be. */
  unreadable: boolean;
  /** The display name typed in the panel, as typed (decision 97). Empty when none is set. */
  author: string;
  setAuthor: (name: string) => void;
  /** Call before handing an editor change to the document: an edit keeps the document's identity. */
  markEdit: (markdown: string) => void;
  /** `author` stands in for the display name typed here: an agent's comment carries the agent's. */
  add: (anchor: Anchor, text: string, author?: string) => boolean;
  update: (id: string, text: string) => void;
  remove: (id: string) => void;
  setResolved: (id: string, resolved: boolean) => void;
  /** Merges a sidecar file; resolves to the message to show. */
  importFile: (file: File) => Promise<CommentNotice>;
  /**
   * Newer copies a link or a file brought of comments already here, whose text
   * differs (decision 196): one per comment, held in this page until answered.
   */
  offers: DocComment[];
  /** Merges the offered copies of these comments, text and all. */
  acceptOffers: (ids: readonly string[]) => void;
  /**
   * Drops the offers for these comments; their texts stay, and this browser
   * remembers the refused texts so they are not offered again (decision 200).
   */
  declineOffers: (ids: readonly string[]) => void;
}

const IMPORT_TOO_LARGE = m.comments_import_too_large;
const IMPORT_OVER_CAP = (): string => m.comments_import_over_cap({ max: MAX_COMMENTS });
const LINK_COMMENTS_IGNORED = m.comments_link_ignored;

interface State extends CommentSet {
  key: string | null;
  /** The key the document had before decision 120, when it differs: saved marks move from it too. */
  legacyKey?: string | null;
  /** The saved comments could not be read, so nothing is written over them. */
  loadFailed: boolean;
  /** The document's text could not be hashed, so it has no key. */
  unidentified: boolean;
}

const EMPTY: State = {
  key: null,
  comments: [],
  deleted: [],
  loadFailed: false,
  unidentified: false,
};

/** Offered copies and the document they are for (decision 196). */
interface Offers {
  key: string | null;
  items: DocComment[];
}

const NO_OFFERS: Offers = { key: null, items: [] };

/** The refused texts of a document's comments, by comment id: the hash of each (decision 200). */
interface Refused {
  key: string | null;
  byId: Map<string, string>;
}

/**
 * The offers that would still change a text in `state`. An offer goes when its
 * comment is gone, has caught up with it, or already says the same.
 */
function liveOffers(offers: Offers, state: State): DocComment[] {
  if (offers.key === null || offers.key !== state.key) return [];
  const here = new Map(state.comments.map((c) => [c.id, c] as const));
  return offers.items.filter((o) => {
    const have = here.get(o.id);
    return have !== undefined && o.updated > have.updated && o.text !== have.text;
  });
}

function newId(): string {
  return crypto.randomUUID();
}

/** Rewrites the hash without adding a history entry; a sandboxed frame without history access keeps it. */
function replaceHash(hash: string): void {
  try {
    const url = new URL(location.href);
    url.hash = hash;
    history.replaceState(history.state, "", url);
  } catch {
    // SecurityError in a sandboxed frame: the comments are imported anyway.
  }
}

/**
 * The current document's comments (decision 55): which document they
 * belong to (src/comments/identity.ts), loading and saving them, and
 * importing the comments a share link carries.
 */
export function useComments({
  doc,
  onNotice,
}: {
  doc: LoadedDocument | null;
  onNotice: (notice: CommentNotice) => void;
}): CommentsApi {
  const [store, setStore] = useState<CommentStore | null>(null);
  const [state, setState] = useState<State>(EMPTY);
  const [author, setAuthorState] = useState(readAuthor);
  const [offers, setOffers] = useState<Offers>(NO_OFFERS);
  const offersRef = useRef(offers);
  const refusedRef = useRef<Refused>({ key: null, byId: new Map() });
  /** Whether `copy` brings a text the reader already refused for that comment (decision 200). */
  const wasRefused = useCallback(
    (key: string) => (copy: DocComment) =>
      refusedRef.current.key === key && refusedRef.current.byId.get(copy.id) === cyrb53(copy.text),
    [],
  );
  const stateRef = useRef(state);
  const authorRef = useRef(author);
  const notify = useRef(onNotice);
  useEffect(() => {
    stateRef.current = state;
    authorRef.current = author;
    notify.current = onNotice;
  });

  useEffect(() => {
    let live = true;
    void openCommentStore().then((s) => {
      if (live) setStore(s);
    });
    return () => {
      live = false;
    };
  }, []);

  // ---- Comments a share link carries ------------------------------------
  // Read at once: the link's hash is rewritten as the deck navigates.
  /**
   * `forDoc` is the text of the document a `#doc=…&c=…` link opens (null when
   * it is damaged): its comments wait for that document, not the one on screen
   * when the link was pasted into this tab's address bar.
   */
  const pending = useRef<{ raw: string; set: CommentSet | null; forDoc?: string | null } | null>(
    null,
  );
  /** Whether the current document came from a link (share fragment, `?src=`, `?repo=`). */
  const linkDoc = useRef(false);
  /** Merges the link's comments once both they and the document's own have loaded. */
  const applyPending = useRef(() => {});
  const readLink = useCallback((hash: string) => {
    const raw = commentsParam(hash);
    if (raw === null) return;
    const entry: NonNullable<typeof pending.current> = { raw, set: null };
    pending.current = entry;
    void Promise.all([decodeComments(raw), isDocHash(hash) ? readFragment(hash) : undefined]).then(
      ([result, forDoc]) => {
        if (pending.current !== entry) return;
        if (!result.ok) {
          pending.current = null;
          replaceHash(hashWithoutComments(location.hash));
          notify.current({ message: result.message, tone: "error" });
          return;
        }
        entry.set = { comments: result.comments, deleted: result.deleted };
        if (forDoc !== undefined) entry.forDoc = forDoc;
        applyPending.current();
      },
    );
  }, []);
  const [startHash] = useState(() => location.hash);
  useEffect(() => {
    readLink(startHash);
    const onHash = () => readLink(location.hash);
    globalThis.addEventListener("hashchange", onHash);
    return () => globalThis.removeEventListener("hashchange", onHash);
  }, [readLink, startHash]);

  /** Takes what the store holds after a save: another tab's comments and deletions join this page's. */
  const adopt = useCallback((key: string, stored: CommentSet) => {
    const cur = stateRef.current;
    if (cur.key !== key) return;
    const next = mergeSets(cur, stored);
    if (!next || (!next.dirty && !cur.loadFailed)) return;
    stateRef.current = {
      key,
      comments: next.comments,
      deleted: next.deleted,
      loadFailed: false,
      unidentified: false,
    };
    setState(stateRef.current);
  }, []);

  const saving = useRef(Promise.resolve());
  const persist = useCallback(
    (key: string, set: CommentSet) => {
      if (!store) return;
      saving.current = saving.current
        .then(async () => {
          // The saved comments could not be read: write only once they can be,
          // and merge with them, never over them (decision 95).
          const cur = stateRef.current;
          if (cur.key === key && cur.loadFailed) await store.read(key);
          adopt(key, await store.merge(key, set));
        })
        .catch(() =>
          notify.current({
            message: m.comments_store_failed(),
            tone: "error",
          }),
        );
    },
    [store, adopt],
  );

  /**
   * Applies tombstones a link or a file brought that would delete comments here,
   * once the user asks (decision 119). An edit made since still wins (decision 95).
   */
  const deleteHeld = useCallback(
    (key: string, held: Tombstone[]): CommentNotice => {
      const { key: now, comments, deleted } = stateRef.current;
      const merged =
        now === key ? mergeSets({ comments, deleted }, { comments: [], deleted: held }) : null;
      const count = merged?.removed ?? 0;
      if (merged?.dirty) {
        const { comments: next, deleted: gone } = merged;
        stateRef.current = { ...stateRef.current, comments: next, deleted: gone };
        setState(stateRef.current);
        persist(key, { comments: next, deleted: gone });
      }
      return { message: m.comments_deleted_held({ count }), tone: "info" };
    },
    [persist],
  );

  /** The question that goes with held tombstones, as a notice action; `report` also hears the answer. */
  const askToDelete = useCallback(
    (key: string, held: Tombstone[], report?: (notice: CommentNotice) => void) =>
      held.length === 0
        ? {}
        : {
            action: {
              label: m.comments_delete_held({ count: held.length }),
              run: () => {
                const done = deleteHeld(key, held);
                report?.(done);
                return done;
              },
            },
          },
    [deleteHeld],
  );

  /**
   * Keeps the copies a link or a file offered for comments here (decision 196):
   * in this page only, one per comment, the later copy of two.
   */
  const holdOffers = useCallback((key: string, offered: readonly DocComment[]) => {
    if (offered.length === 0) return;
    const byId = new Map(
      liveOffers(offersRef.current, stateRef.current).map((o) => [o.id, o] as const),
    );
    for (const o of offered) {
      const seen = byId.get(o.id);
      if (!seen || o.updated > seen.updated) byId.set(o.id, o);
    }
    offersRef.current = { key, items: [...byId.values()] };
    setOffers(offersRef.current);
  }, []);

  useEffect(() => {
    applyPending.current = () => {
      const entry = pending.current;
      const { key, comments, deleted } = stateRef.current;
      if (!entry?.set || key === null) return;
      // Not this link's document yet: the one it opens is still loading, or was not opened.
      if (
        entry.forDoc !== undefined &&
        (doc?.source.kind !== "fragment" || doc.markdown !== entry.forDoc)
      ) {
        return;
      }
      pending.current = null;
      replaceHash(hashWithoutComments(location.hash));
      if (!linkDoc.current) {
        notify.current({ message: LINK_COMMENTS_IGNORED(), tone: "error" });
        return;
      }
      // A link names any ids it likes: it deletes nothing here without asking (decision 119).
      // Nor does it change the text of a comment here (decision 196).
      const { merged, held, offered } = mergeKeepingLocal(
        { comments, deleted },
        entry.set,
        wasRefused(key),
      );
      if (!merged) {
        notify.current({ message: IMPORT_OVER_CAP(), tone: "error" });
        return;
      }
      holdOffers(key, offered);
      if (merged.dirty) {
        stateRef.current = {
          ...stateRef.current,
          comments: merged.comments,
          deleted: merged.deleted,
        };
        setState(stateRef.current);
        persist(key, merged);
      }
      const n = entry.set.comments.length;
      notify.current({
        message: [
          m.comments_link_carries({ count: n }),
          held.length > 0 ? m.comments_would_delete({ count: held.length }) : "",
          offered.length > 0 ? m.comments_offers_text({ count: offered.length }) : "",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "info",
        ...askToDelete(key, held, (done) => notify.current(done)),
      });
    };
  });

  // ---- Document identity ---------------------------------------------------
  /**
   * Texts edits have produced and no render has shown yet, oldest first. A
   * second edit can arrive after the first one's render and before this hook's
   * effect sees it, so the effect looks for the text among them, not only at
   * the last one.
   */
  const editedTo = useRef<string[]>([]);
  const aliased = useRef<string | null>(null);
  const markEdit = useCallback((markdown: string) => {
    editedTo.current.push(markdown);
  }, []);

  useEffect(() => {
    if (!store) return;
    const key = stateRef.current.key;
    const edit = doc ? editedTo.current.indexOf(doc.markdown) : -1;
    if (doc && edit !== -1 && key !== null) {
      // An edit: same document, same comments. If the edit made it the draft,
      // the draft alias finds these comments again after a reload. Later edits
      // wait for their own render.
      editedTo.current.splice(0, edit + 1);
      const own = doc.source.kind === "paste" || doc.source.kind === "file";
      if (own && aliased.current !== key && !draftWouldBeReplaced()) {
        aliased.current = key;
        void store.setAlias(DRAFT_ALIAS, key).catch(() => {});
      }
      return;
    }
    editedTo.current = [];
    let live = true;
    // No mutation may land on the previous document's key while this one loads.
    stateRef.current = EMPTY;
    refusedRef.current = { key: null, byId: new Map() };
    void (async () => {
      setState(stateRef.current);
      if (!doc) return;
      // A folder deck has no identity (decision 215): a comment or a saved mark belongs to one
      // of its files, and a hash of the joined text would file it under a document of its own.
      if (doc.source.kind === "folder-deck") {
        stateRef.current = { ...EMPTY, unidentified: true };
        setState(stateRef.current);
        return;
      }
      let next = sourceKey(doc.source);
      if (next === null && doc.source.kind === "paste") {
        next = await store.getAlias(DRAFT_ALIAS).catch(() => null);
        if (next) aliased.current = next;
      }
      if (next === null) {
        try {
          next = await contentKey(doc.markdown);
        } catch {
          // No crypto.subtle: the document has no identity. Comments need one; the rest of the page does not.
          if (live) {
            stateRef.current = { ...EMPTY, unidentified: true };
            setState(stateRef.current);
          }
          return;
        }
      }
      // A list that cannot be read stays unread: the document opens empty, saves
      // nothing, and the panel says so, rather than writing over what is there.
      let loaded: CommentSet = { comments: [], deleted: [] };
      let loadFailed = false;
      try {
        loaded = await store.read(next);
      } catch {
        loadFailed = true;
      }
      // Decision 120: a `?src=` key used to keep the query, where a token can sit. What is
      // stored under that key moves to the new one and the old record goes, in one
      // transaction; a record still there at a later open moves then (decision 132).
      const legacy = legacySourceKey(doc.source);
      if (legacy && !loadFailed) {
        try {
          loaded = await store.move(legacy, next);
        } catch {
          // The old record stays where it is; the next open tries again.
        }
      }
      // Refused texts (decision 200). None when they cannot be read: the texts are offered again (196).
      let refused: Refusal[] = [];
      if (!loadFailed) refused = await store.refusals(next).catch(() => []);
      if (!live) return;
      refusedRef.current = { key: next, byId: new Map(refused.map((r) => [r.id, r.sig])) };
      const kind = doc.source.kind;
      linkDoc.current = kind === "fragment" || kind === "url" || kind === "repo";
      stateRef.current = {
        key: next,
        legacyKey: legacy,
        ...loaded,
        loadFailed,
        unidentified: false,
      };
      setState(stateRef.current);
      applyPending.current();
    })();
    return () => {
      live = false;
    };
  }, [doc, store]);

  // "Replace draft" makes the open text the draft without an edit (src/shell/useDocument.ts
  // `replaceDraft`) and renders the page again: the alias moves then, so a reload
  // finds this document's comments, not the old draft's (decisions 65 and 132).
  // After the identity effect, so the key read here is this document's.
  useEffect(() => {
    const key = stateRef.current.key;
    if (!store || !doc || key === null || aliased.current === key || !draftHeld()) return;
    if (doc.source.kind !== "paste" && doc.source.kind !== "file") return;
    aliased.current = key;
    void store.setAlias(DRAFT_ALIAS, key).catch(() => {});
  });

  // ---- Mutations -----------------------------------------------------------
  const change = useCallback(
    (fn: (set: CommentSet) => CommentSet) => {
      const { key, comments, deleted, loadFailed } = stateRef.current;
      if (key === null) return;
      const next = fn({ comments, deleted });
      stateRef.current = { key, ...next, loadFailed, unidentified: false };
      setState(stateRef.current);
      persist(key, next);
    },
    [persist],
  );

  const add = useCallback(
    (anchor: Anchor, text: string, author?: string) => {
      const { key, comments } = stateRef.current;
      if (key === null || text.trim() === "" || comments.length >= MAX_COMMENTS) return false;
      const now = Date.now();
      const name = cleanAuthor(author ?? authorRef.current);
      change((set) => ({
        ...set,
        comments: [
          ...set.comments,
          {
            id: newId(),
            anchor,
            text,
            ...(name === null ? {} : { author: name }),
            created: now,
            updated: now,
            resolved: false,
          },
        ],
      }));
      return true;
    },
    [change],
  );
  // `edited` is the time the text last changed (decisions 171 and 185): an edit
  // that keeps the text changes nothing, and a resolve leaves the time alone.
  const update = useCallback(
    (id: string, text: string) =>
      change((set) => ({
        ...set,
        comments: set.comments.map((c) => {
          if (c.id !== id || c.text === text) return c;
          const updated = Math.max(Date.now(), c.updated + 1);
          return { ...c, text, updated, edited: updated };
        }),
      })),
    [change],
  );
  const setResolved = useCallback(
    (id: string, resolved: boolean) =>
      change((set) => ({
        ...set,
        comments: set.comments.map((c) => {
          if (c.id !== id) return c;
          // Nothing on this comment has changed since it was written, so its text dates from
          // then; without the field, the reopen would read as an edit under the old rule.
          const untouched = c.edited === undefined && c.updated === c.created;
          return {
            ...c,
            ...(untouched ? { edited: c.created } : {}),
            resolved,
            updated: Math.max(Date.now(), c.updated + 1),
          };
        }),
      })),
    [change],
  );
  const remove = useCallback(
    (id: string) =>
      change((set) => {
        const gone = set.comments.find((c) => c.id === id);
        if (!gone) return set;
        return {
          comments: set.comments.filter((c) => c.id !== id),
          deleted: dedupeTombstones([tombstoneFor(gone, Date.now()), ...set.deleted]),
        };
      }),
    [change],
  );

  const importFile = useCallback(
    async (file: File): Promise<CommentNotice> => {
      if (file.size > MAX_SIDECAR_BYTES) return { message: IMPORT_TOO_LARGE(), tone: "error" };
      let text: string;
      try {
        text = await file.text();
      } catch {
        return { message: m.comments_file_unreadable(), tone: "error" };
      }
      const result = parseCommentsText(text);
      if (!result.ok) return { message: result.message, tone: "error" };
      const { key, comments, deleted } = stateRef.current;
      if (key === null) return { message: m.comments_doc_loading(), tone: "error" };
      // A file deletes nothing here without asking either (decision 119), and changes
      // no text: it is whatever someone sent, from the reader's own disk or not (196).
      const { merged, held, offered } = mergeKeepingLocal(
        { comments, deleted },
        result,
        wasRefused(key),
      );
      if (!merged) return { message: IMPORT_OVER_CAP(), tone: "error" };
      holdOffers(key, offered);
      if (merged.dirty) change(() => ({ comments: merged.comments, deleted: merged.deleted }));
      const parts = [
        merged.changed > 0 ? m.comments_imported({ count: merged.changed }) : "",
        held.length > 0 ? m.comments_would_delete({ count: held.length }) : "",
        offered.length > 0 ? m.comments_offers_text({ count: offered.length }) : "",
      ].filter(Boolean);
      return {
        message: parts.length === 0 ? m.comments_nothing_new() : parts.join(" "),
        tone: "info",
        ...askToDelete(key, held),
      };
    },
    [change, askToDelete, holdOffers, wasRefused],
  );

  const dropOffers = useCallback((ids: readonly string[]) => {
    const drop = new Set(ids);
    offersRef.current = {
      ...offersRef.current,
      items: offersRef.current.items.filter((o) => !drop.has(o.id)),
    };
    setOffers(offersRef.current);
  }, []);
  /**
   * Keeps the reader's texts and remembers the refused ones (decision 200): in
   * this page at once, and in the document's record, so the same link or file
   * opened again does not ask again.
   */
  const declineOffers = useCallback(
    (ids: readonly string[]) => {
      const key = stateRef.current.key;
      const take = new Set(ids);
      const refusals = liveOffers(offersRef.current, stateRef.current)
        .filter((o) => take.has(o.id))
        .map((o) => ({ id: o.id, sig: cyrb53(o.text) }));
      dropOffers(ids);
      if (key === null || refusals.length === 0 || refusedRef.current.key !== key) return;
      for (const r of refusals) refusedRef.current.byId.set(r.id, r.sig);
      if (!store) return;
      saving.current = saving.current
        .then(async () => {
          const cur = stateRef.current;
          if (cur.key === key && cur.loadFailed) await store.read(key);
          await store.refuse(key, refusals);
        })
        .catch(() => notify.current({ message: m.comments_store_failed(), tone: "error" }));
    },
    [store, dropOffers],
  );
  /**
   * Merges the held copies now, as `deleteHeld` merges held tombstones: the comment
   * takes the copy whole, and one it has overtaken since is no offer any more.
   */
  const acceptOffers = useCallback(
    (ids: readonly string[]) => {
      const take = new Set(ids);
      const chosen = liveOffers(offersRef.current, stateRef.current).filter((o) => take.has(o.id));
      dropOffers(ids);
      if (chosen.length === 0) return;
      change((set) => {
        const merged = mergeSets(set, { comments: chosen, deleted: [] });
        return merged ? { comments: merged.comments, deleted: merged.deleted } : set;
      });
    },
    [change, dropOffers],
  );

  const live = useMemo(() => liveOffers(offers, state), [offers, state]);

  const setAuthor = useCallback((name: string) => {
    setAuthorState(name);
    writeAuthor(name);
  }, []);

  return {
    comments: state.comments,
    deleted: state.deleted,
    ready: state.key !== null,
    key: state.key,
    legacyKey: state.legacyKey ?? null,
    unidentified: state.unidentified,
    persistent: (store?.persistent ?? true) && !state.loadFailed,
    unreadable: state.loadFailed,
    author,
    setAuthor,
    markEdit,
    add,
    update,
    remove,
    setResolved,
    importFile,
    offers: live,
    acceptOffers,
    declineOffers,
  };
}
