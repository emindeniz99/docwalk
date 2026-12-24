import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import sample from "../../fixtures/ledger-redesign.md?raw";
import {
  describeLoadError,
  loadFromFile,
  loadFromRepo,
  loadFromUrl,
  parseInputUrl,
  type InputRequest,
} from "../inputs/load";
import { readRefresh, readToken } from "../inputs/token";
import type { LoadedDocument, LoadResult } from "../inputs/types";
import {
  draftHeld,
  draftWouldBeReplaced,
  flushDraft,
  holdDraft,
  loadDraft,
  onDraftTaken,
  releaseDraft,
  saveDraft,
} from "../share/draft";
import { isDocHash, readFragment } from "../share/fragment";
import { m } from "../paraglide/messages.js";
import { withoutDocumentLink } from "../url/state";
import { toLineFeeds } from "../workspace/lineEndings";
import { rememberedFile } from "../workspace/store";

const SAMPLE: LoadedDocument = { markdown: sample, source: { kind: "sample" } };

/** Message functions, read when a notice is raised, so they follow the UI language. */
const DAMAGED_LINK = m.doc_damaged_link;

export const DRAFT_KEPT = m.doc_draft_kept;

/** Another tab saved its text in the one draft slot, over this tab's. */
export const DRAFT_TAKEN = m.doc_draft_taken;

/** An opened file did not replace the pasted draft, which exists nowhere else. */
export const FILE_DRAFT_KEPT = m.doc_file_draft_kept;

export interface Notice {
  message: string;
  tone: "info" | "error";
  action?: { label: string; run: () => void };
  /** Holds text someone else chose, such as an agent's name: not shown while presenting (decision 212). */
  offStage?: true;
}

type RepoRequest = Extract<InputRequest, { kind: "repo" }>;

/** Runs a replacement of the open document now, or once the user agreed (src/workspace/useWorkspace.ts). */
export type ReplaceGuard = (proceed: () => void) => void;

const runNow: ReplaceGuard = (proceed) => proceed();

/**
 * The document on first render, when it can be known without waiting:
 * the saved draft or the sample. `null` while something must load first:
 * an OAuth callback (which restores the page the user signed in from), a
 * `?src=` / `?repo=` link, a `#doc=` share link, a workspace file to reopen,
 * or a follower waiting for the presenter's link.
 */
function initialDocument(follow: boolean): LoadedDocument | null {
  if (follow) return null;
  const url = new URL(location.href);
  if (url.searchParams.get("oauth") === "callback") return null;
  if (parseInputUrl(url) !== null || isDocHash(url.hash)) return null;
  // Only a browser that has opened a workspace file waits here; everyone else starts as before.
  if (rememberedFile() !== null) return null;
  return openDraft() ?? SAMPLE;
}

/**
 * Another document replaced a linked one: the address stops naming the
 * link, so a reload shows what is on screen (a link is loaded before the
 * workspace file and the draft, decision 66).
 */
function leaveLink(): void {
  const next = withoutDocumentLink(new URL(location.href));
  if (next.href !== location.href) history.replaceState(history.state, "", next);
}

/** Whether `next` is the open workspace file or folder deck read again (a reload), not another document. */
function sameWorkspaceFile(
  open: LoadedDocument["source"] | undefined,
  next: LoadedDocument["source"],
): boolean {
  if (open?.kind === "folder-deck" && next.kind === "folder-deck") {
    return open.root === next.root && open.folder === next.folder && open.path === next.path;
  }
  if (open?.kind !== "workspace" || next.kind !== "workspace") return false;
  if (open.path !== next.path) return false;
  if (open.root === "opfs") return next.root === "opfs";
  return next.root === "folder" && next.folder === open.folder;
}

/** Where an edited document's text is now; the same object on every edit after the first. */
function editedSource(source: LoadedDocument["source"]): LoadedDocument["source"] {
  if (source.kind === "file") return source.edited ? source : { ...source, edited: true };
  return source.kind === "paste" ? source : { kind: "paste" };
}

/** The saved draft, which this page then holds (src/share/draft.ts). */
function openDraft(): LoadedDocument | null {
  const draft = loadDraft();
  if (draft) holdDraft();
  return draft;
}

/**
 * Where the document comes from (decisions 5, 6, 7): startup loading in the
 * order the notes fix (OAuth callback first, then `?src=`, `?repo=`,
 * `#doc=`, then the workspace file shown last, then the draft), the untrusted-host confirmation, the token retry
 * for private repositories, and edits. A URL-loaded document is never
 * replaced by a draft; a failed load falls back to the sample, never to a
 * draft the user did not ask for. The newest load the user started wins: a
 * slower one started earlier is dropped when it resolves.
 */
export function useDocument({ follow }: { follow: boolean }) {
  const [doc, setDoc] = useState<LoadedDocument | null>(() => initialDocument(follow));
  /**
   * Bumped whenever a different document is shown, never on an edit: the
   * editor starts each document with a fresh undo history, so Ctrl+Z can
   * never bring back the previous document's text (into a workspace file,
   * which then autosaves it).
   */
  const [docId, setDocId] = useState(0);
  /**
   * Bumped whenever another document is shown, but unlike `docId` not when the
   * open workspace file is reloaded from disk: that is the same document, and
   * the deck keeps the viewer's slide, which another document must not inherit
   * (src/url/useUrlSync.ts).
   */
  const [openedId, setOpenedId] = useState(0);
  /** Counts "Replace my draft" choices: each makes the open document the draft. */
  const [draftChoices, setDraftChoices] = useState(0);
  const docRef = useRef(doc);
  useLayoutEffect(() => {
    docRef.current = doc;
  });
  /** The open text was edited from a link's document, and the address still names that link. */
  const linkEdited = useRef(false);
  /**
   * Saves an edited linked document at once, and only then takes the link out of the address: a
   * reload loads a link before the draft, so with the link in place it showed the text without
   * the edits, and with neither saved it would show nothing of the document at all.
   */
  const saveOverLink = useCallback((markdown: string) => {
    // An empty text is no draft.
    if (!linkEdited.current || !draftHeld() || markdown.trim() === "") return;
    if (!saveDraft(markdown, { kind: "paste" })) return;
    linkEdited.current = false;
    leaveLink();
  }, []);
  const show = useCallback((next: LoadedDocument) => {
    linkEdited.current = false;
    setDocId((n) => n + 1);
    if (!sameWorkspaceFile(docRef.current?.source, next.source)) setOpenedId((n) => n + 1);
    setDoc(next);
  }, []);
  /** Asked before a share link in the address bar replaces the document; the workspace sets it. */
  const replaceGuard = useRef<ReplaceGuard>(runNow);
  const setReplaceGuard = useCallback((guard: ReplaceGuard | null) => {
    replaceGuard.current = guard ?? runNow;
  }, []);
  const [confirm, setConfirm] = useState<{ url: string; host: string } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [tokenOpen, setTokenOpen] = useState(false);
  /** The repository load that failed for lack of access; a saved token retries it. */
  const retryRepo = useRef<RepoRequest | null>(null);
  /** Bumped by every load; a load whose number is no longer current has been overtaken. */
  const generation = useRef(0);

  /** "Replace my draft": the user chose to make this document the saved draft. */
  const replaceDraft = useCallback(() => {
    const current = docRef.current;
    holdDraft();
    if (current && (current.source.kind === "paste" || current.source.kind === "file")) {
      saveDraft(current.markdown, current.source);
      saveOverLink(current.markdown);
    }
    setDraftChoices((n) => n + 1);
    setNotice(null);
  }, [saveOverLink]);

  const applyResult = useCallback(
    (result: LoadResult, repo: RepoRequest | null = null) => {
      if (result.ok) {
        retryRepo.current = null;
        setConfirm(null);
        setNotice(null);
        if (result.doc.source.kind === "file") {
          // An opened file has a copy on disk and becomes the draft, unless
          // the draft is a paste or a file edited here: that text exists
          // nowhere else, so it stays, and replacing it is the user's choice.
          flushDraft();
          const saved = loadDraft();
          const onlyCopy =
            saved?.source.kind === "paste" ||
            (saved?.source.kind === "file" && saved.source.edited);
          if (saved && onlyCopy && saved.markdown !== result.doc.markdown) {
            releaseDraft();
            setNotice({
              message: FILE_DRAFT_KEPT(),
              tone: "info",
              action: { label: m.doc_replace_draft(), run: replaceDraft },
            });
          } else holdDraft();
          leaveLink();
        } else releaseDraft();
        show(result.doc);
        return;
      }
      setDoc((prev) => prev ?? SAMPLE);
      const { error } = result;
      if (error.kind === "needs-confirmation") {
        setConfirm({ url: error.url, host: error.host });
        return;
      }
      const privateRepo =
        repo !== null && (error.kind === "unauthorized" || error.kind === "not-found");
      retryRepo.current = privateRepo ? repo : null;
      setNotice({
        message: describeLoadError(error),
        tone: "error",
        ...(privateRepo
          ? { action: { label: m.doc_add_token(), run: () => setTokenOpen(true) } }
          : {}),
      });
    },
    [replaceDraft, show],
  );

  /** Applies a result the user already has (the Open file button), overtaking any load still running. */
  const apply = useCallback(
    (result: LoadResult, repo: RepoRequest | null = null) => {
      generation.current++;
      applyResult(result, repo);
    },
    [applyResult],
  );

  const loadRequest = useCallback(
    async (request: InputRequest) => {
      const gen = ++generation.current;
      if (request.kind === "url") {
        const result = await loadFromUrl(request.url);
        if (gen === generation.current) applyResult(result);
      } else {
        const result = await loadFromRepo({ ...request, token: readToken() });
        if (gen === generation.current) applyResult(result, request);
      }
    },
    [applyResult],
  );

  const loadFragment = useCallback(
    async (hash: string) => {
      const gen = ++generation.current;
      const markdown = await readFragment(hash);
      if (gen !== generation.current) return;
      if (markdown !== null) {
        releaseDraft();
        show({ markdown, source: { kind: "fragment" } });
      } else {
        setDoc((prev) => prev ?? SAMPLE);
        setNotice({ message: DAMAGED_LINK(), tone: "error" });
      }
    },
    [show],
  );

  // Start-up runs once per page. A ref, not an abort on cleanup: StrictMode's
  // rehearsal unmount would otherwise cancel the only load. App is the root
  // and lives as long as the page, so the refresh timer needs no stop.
  const started = useRef(false);
  useEffect(() => {
    if (follow || started.current) return;
    started.current = true;
    const startedAt = generation.current;
    const signedOut = () => setNotice({ message: m.doc_signed_out(), tone: "info" });
    void (async () => {
      // OAuth code loads only for a sign-in callback or a session to keep fresh.
      const callback = new URL(location.href).searchParams.get("oauth") === "callback";
      if (callback || readRefresh() !== null) {
        const { completeLogin, scheduleRefresh } = await import("../inputs/oauth");
        // The callback replaces the URL with the page the user signed in from,
        // so the document parameters are read only after it resolves.
        const login = await completeLogin(location.href, {}, signedOut);
        if (login.kind === "error") setNotice({ message: login.message, tone: "error" });
        if (login.kind === "signed-in") {
          setNotice({ message: m.doc_signed_in(), tone: "info" });
        } else {
          scheduleRefresh({}, signedOut);
        }
      }

      // A document the user opened during the sign-in wait stays.
      if (generation.current !== startedAt) return;
      const request = parseInputUrl(location.href);
      if (request?.kind === "invalid") {
        setDoc((prev) => prev ?? SAMPLE);
        setNotice({ message: request.message, tone: "error" });
      } else if (request) {
        await loadRequest(request);
      } else if (isDocHash(location.hash)) {
        await loadFragment(location.hash);
      } else {
        // A workspace file shown on the last visit comes back (decision 57); a
        // link always wins over it, and it wins over the draft.
        const remembered = docRef.current ? null : rememberedFile();
        if (remembered) {
          const { restoreFile } = await import("../workspace/restore");
          const restored = await restoreFile(remembered);
          if (generation.current !== startedAt) return;
          if (restored) {
            releaseDraft();
            show(restored);
            return;
          }
        }
        const draft = docRef.current ? null : openDraft();
        setDoc((prev) => prev ?? draft ?? SAMPLE);
      }
    })();
  }, [follow, loadRequest, loadFragment, show]);

  // A share link pasted into this tab's address bar changes only the hash, so
  // the page does not reload: load the shared document here, once the
  // workspace agrees (unsaved local-folder edits are asked about first, as
  // for every other way of replacing the document).
  useEffect(() => {
    if (follow) return;
    let replayed: Event | null = null;
    const onHashChange = (event: HashChangeEvent) => {
      if (event === replayed) return;
      const hash = location.hash;
      if (!isDocHash(hash)) return;
      // The address names the link only once it is loaded: declined, the old
      // document stays under its own address.
      history.replaceState(history.state, "", event.oldURL);
      let asked = false;
      replaceGuard.current(() => {
        history.replaceState(history.state, "", event.newURL);
        void loadFragment(hash);
        // The other hashchange listeners (the link's comments, src/comments)
        // ran while the old address was back. After the user agreed, they
        // hear about the link again, as an unguarded paste lets them.
        if (!asked) return;
        replayed = new HashChangeEvent("hashchange", {
          oldURL: event.oldURL,
          newURL: event.newURL,
        });
        globalThis.dispatchEvent(replayed);
      });
      asked = true;
    };
    globalThis.addEventListener("hashchange", onHashChange);
    return () => globalThis.removeEventListener("hashchange", onHashChange);
  }, [follow, loadFragment]);

  /**
   * A follower loads the presenter's share link in place: only its `?src=`,
   * `?repo=` and `#doc=` parts, never a navigation, so the `#room=` fragment
   * stays and no other parameter of the link can act on this page.
   */
  const loadFromLink = useCallback(
    async (link: string) => {
      const request = parseInputUrl(link);
      if (request?.kind === "invalid") {
        setNotice({ message: request.message, tone: "error" });
      } else if (request) {
        await loadRequest(request);
      } else if (isDocHash(new URL(link).hash)) {
        await loadFragment(new URL(link).hash);
      } else {
        setNotice({ message: m.doc_presenter_no_doc(), tone: "error" });
      }
    },
    [loadRequest, loadFragment],
  );

  const confirmLoad = useCallback(async () => {
    if (!confirm) return;
    setConfirm(null);
    const gen = ++generation.current;
    const result = await loadFromUrl(confirm.url, { confirmed: true });
    if (gen === generation.current) applyResult(result);
  }, [confirm, applyResult]);

  const openFile = useCallback(
    async (file: File) => {
      const gen = ++generation.current;
      const result = await loadFromFile(file);
      if (gen === generation.current) applyResult(result);
    },
    [applyResult],
  );

  /**
   * An edit makes the document the user's own text: it is autosaved and
   * shares as a fragment. Editing a share-link, URL, repo or sample document
   * never replaces a saved draft on its own: the user is asked first.
   */
  const edit = useCallback(
    (markdown: string) => {
      const before = docRef.current?.source.kind;
      // A folder deck is read-only (decision 215): its text is in no file.
      if (before === "folder-deck") return;
      // A workspace file is saved by the workspace (src/workspace), never into the draft slot.
      if (before === "workspace") {
        // An agent's write may carry `\r\n`; the file's own line endings come back on the save (228).
        const text = toLineFeeds(markdown);
        setDoc((prev) => ({ markdown: text, source: prev?.source ?? { kind: "paste" } }));
        return;
      }
      const own = before === "paste" || before === "file";
      if (!own) {
        // The sample also stands in for a link that waits for an answer or did not load.
        linkEdited.current = before !== "sample";
        if (draftWouldBeReplaced()) {
          setNotice({
            message: DRAFT_KEPT(),
            tone: "info",
            action: { label: m.doc_replace_draft(), run: replaceDraft },
          });
        } else holdDraft();
      }
      saveOverLink(markdown);
      setDoc((prev) => ({
        markdown,
        source: prev ? editedSource(prev.source) : { kind: "paste" },
      }));
    },
    [replaceDraft, saveOverLink],
  );

  /** After "Save token" in the dialog: retry the repository load that was refused. */
  const tokenChanged = useCallback(
    (token: string | null) => {
      const repo = retryRepo.current;
      if (!token || !repo) return;
      const gen = ++generation.current;
      void loadFromRepo({ ...repo, token }).then((r) => {
        if (gen === generation.current) applyResult(r, repo);
      });
    },
    [applyResult],
  );

  /**
   * Shows a document the workspace read (decision 57), overtaking any load still running. The
   * open file or deck read again after a change on the disk overtakes none: the reader chose
   * whatever is loading.
   */
  const openDocument = useCallback(
    (next: LoadedDocument) => {
      if (!sameWorkspaceFile(docRef.current?.source, next.source)) generation.current++;
      setConfirm(null);
      setNotice(null);
      releaseDraft();
      leaveLink();
      show(next);
    },
    [show],
  );

  /**
   * For a reader's choice that takes time to read: whether it is still the newest one when the
   * read ends. A later load, file or draft overtakes it, as `loadRequest` is overtaken.
   */
  const startOpening = useCallback(() => {
    const gen = ++generation.current;
    return () => gen === generation.current;
  }, []);

  /** The open workspace file was deleted: show the draft or the sample, as a plain visit would. */
  const closeDocument = useCallback(() => {
    generation.current++;
    releaseDraft();
    leaveLink();
    show(openDraft() ?? SAMPLE);
  }, [show]);

  /** "Open draft": the saved draft again, after a workspace file or another document replaced it. */
  const reopenDraft = useCallback(() => {
    releaseDraft();
    const draft = openDraft();
    if (!draft) return;
    generation.current++;
    setConfirm(null);
    setNotice(null);
    leaveLink();
    show(draft);
  }, [show]);

  /**
   * Whether a saved draft exists that is not the open document, so the UI
   * offers to reopen it. Read when another document is shown or the user
   * makes this one the draft, not on every keystroke: the draft can be large,
   * and an edit keeps the source object.
   */
  const docSource = doc?.source;
  const draftAvailable = useMemo(
    () =>
      docSource !== undefined &&
      draftChoices >= 0 &&
      !((docSource.kind === "paste" || docSource.kind === "file") && draftHeld()) &&
      loadDraft() !== null,
    [docSource, draftChoices],
  );

  // There is one draft slot for every tab. The tab that loses it used to go on saying "saved in
  // this browser" until a reload showed the other tab's text (decision 230).
  const isOwnText = docSource?.kind === "paste" || docSource?.kind === "file";
  useEffect(() => {
    if (follow) return;
    return onDraftTaken(() => {
      setDraftChoices((n) => n + 1);
      // A tab whose text is not the draft has been told already; each save of the other one lands here.
      if (!isOwnText || draftAvailable) return;
      setNotice({
        message: DRAFT_TAKEN(),
        tone: "info",
        action: { label: m.doc_replace_draft(), run: replaceDraft },
      });
    });
  }, [follow, isOwnText, draftAvailable, replaceDraft]);

  /** The open workspace file was renamed or moved: same text, new address. */
  const retarget = useCallback((source: LoadedDocument["source"]) => {
    setDoc((prev) => (prev ? { markdown: prev.markdown, source } : prev));
  }, []);

  return {
    doc,
    docId,
    openedId,
    draftAvailable,
    reopenDraft,
    setReplaceGuard,
    openDocument,
    startOpening,
    closeDocument,
    retarget,
    confirm,
    confirmLoad,
    cancelConfirm: () => setConfirm(null),
    notice,
    setNotice,
    tokenOpen,
    setTokenOpen,
    tokenChanged,
    apply,
    openFile,
    edit,
    loadFromLink,
  };
}
