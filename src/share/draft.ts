/**
 * Drafts (decisions 7 and 237 to 239). A pasted text, an edited file or an
 * edited link exists nowhere but in this browser, so each has a draft of its
 * own in localStorage, saved while the user types; a URL, repo, sample or
 * share-fragment document can be loaded again and is not saved. A record
 * holds the Markdown, the source kind, the file's name and the time of the
 * last edit: never a token (tokens live in sessionStorage, decision 35).
 * Storage can be missing, blocked or full, and what it returns is untrusted
 * (decision 46), so every access is caught and every read is validated.
 *
 * One record per draft, so two tabs never rewrite one list. A page writes
 * over a draft only while its record is what the page last read or wrote;
 * otherwise its text goes into a new draft. An agent that rewrites its own
 * text goes on in one draft (decision 276); no record says who wrote it.
 */
import { useEffect, useSyncExternalStore } from "react";
import * as v from "valibot";
import type { DocumentSource, LoadedDocument } from "../inputs/types";
import { DRAFT_STORAGE_KEY } from "./types";

export const DRAFT_DEBOUNCE_MS = 800;
/** Decision 238. */
export const MAX_DRAFTS = 30;
/**
 * Characters over all records: 5.2 million fit, and settings and last edits
 * (229) need some. WebKit takes half as many when a text has letters outside
 * Latin-1; its refusal counts as the limit then.
 */
export const MAX_DRAFTS_CHARS = 4_000_000;

type DraftSource = Extract<DocumentSource, { kind: "paste" | "file" }>;

const DraftSchema = v.object({
  markdown: v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_DRAFTS_CHARS)),
  source: v.variant("kind", [
    v.object({ kind: v.literal("paste") }),
    v.object({
      kind: v.literal("file"),
      name: v.pipe(v.string(), v.maxLength(255)),
      edited: v.exactOptional(v.literal(true)),
    }),
  ]),
  /** Missing in the slot of before decision 237. The largest time a `Date` can hold. */
  edited: v.exactOptional(v.pipe(v.number(), v.minValue(0), v.maxValue(8.64e15))),
});

/** A saved draft; `id` is its storage key. */
export interface Draft extends v.InferOutput<typeof DraftSchema> {
  id: string;
}

/** The slot of before decision 237 is one more draft, which its first edit moves to a key of its own. */
const isDraftKey = (key: string) =>
  key === DRAFT_STORAGE_KEY || key.startsWith(`${DRAFT_STORAGE_KEY}:`);

function storage(kind: "localStorage" | "sessionStorage" = "localStorage"): Storage | null {
  try {
    return globalThis[kind] ?? null;
  } catch {
    return null;
  }
}

function rawRecord(id: string): string | null {
  try {
    return storage()?.getItem(id) ?? null;
  } catch {
    return null;
  }
}

function removeRecord(id: string): void {
  try {
    storage()?.removeItem(id);
  } catch {
    // Nothing to remove when storage is unavailable.
  }
}

/** The draft in `id`, or `null` when there is none, storage is unavailable, or the record is damaged. */
export function readDraft(id: string): Draft | null {
  const raw = isDraftKey(id) ? rawRecord(id) : null;
  if (raw === null) return null;
  try {
    const result = v.safeParse(DraftSchema, JSON.parse(raw));
    return result.success ? { ...result.output, id } : null;
  } catch {
    return null;
  }
}

function draftKeys(): string[] {
  try {
    return Object.keys(storage() ?? {}).filter(isDraftKey);
  } catch {
    return [];
  }
}

/** Every saved draft, the one edited last first. */
export function listDrafts(): Draft[] {
  return draftKeys()
    .map(readDraft)
    .filter((draft) => draft !== null)
    .toSorted((a, b) => (b.edited ?? 0) - (a.edited ?? 0));
}

/** True for a text that exists nowhere else; an opened file nobody edited is on the disk. */
export const isOnlyCopy = (source: DocumentSource) =>
  source.kind === "paste" || (source.kind === "file" && source.edited === true);

const sameSource = (a: DraftSource, b: DraftSource) =>
  a.kind === "file" && b.kind === "file"
    ? a.name === b.name && a.edited === b.edited
    : a.kind === b.kind;

// ---- The draft this page has ------------------------------------------------

interface Held {
  id: string;
  /** The record as this page last read or wrote it. */
  raw: string;
  markdown: string;
  source: DraftSource;
  /** This page created the draft; it did not open one that was there. */
  created: boolean;
  /** An agent wrote the text, and the draft holds nothing of a person's that is nowhere else. */
  agents: boolean;
}
let held: Held | null = null;

/** What the UI shows of the drafts; a new object whenever it changes. */
interface DraftState {
  /** The text the browser holds for this page. */
  stored: string | null;
  /** The text on screen when another tab changed or deleted the draft. */
  replaced: string | null;
  /** The last write of a text that exists nowhere else found no room or no storage. */
  failed: boolean;
  /** Counts changes of the list: which drafts there are, or which one this page has. */
  version: number;
}
const NOTHING = { stored: null, replaced: null, failed: false };
let state: DraftState = { ...NOTHING, version: 0 };
const listeners = new Set<() => void>();

function update(change: Partial<DraftState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}
const listChanged = () => ({ version: state.version + 1 });

/** The id of the draft this page has, or `null`: its text is not saved, or is no draft. */
export const heldDraft = () => held?.id ?? null;

/** The same, once that draft holds exactly this text: on the way to another document it does not. */
export const draftHolding = (markdown: string) => (held?.markdown === markdown ? held.id : null);

/** Which draft a reload of this tab opens; a duplicated tab starts with the same one. */
function rememberInTab(id: string | null): void {
  try {
    if (id === null) storage("sessionStorage")?.removeItem(DRAFT_STORAGE_KEY);
    else storage("sessionStorage")?.setItem(DRAFT_STORAGE_KEY, id);
  } catch {
    // Without it a reload opens the draft edited last.
  }
}

/** The draft this tab had before a reload, if it is still there. */
export function draftOfTab(): string | null {
  try {
    const id = storage("sessionStorage")?.getItem(DRAFT_STORAGE_KEY) ?? null;
    return id !== null && readDraft(id) ? id : null;
  } catch {
    return null;
  }
}

function hold(next: Held): void {
  const other = held?.id !== next.id;
  held = next;
  rememberInTab(next.id);
  update({ ...NOTHING, stored: next.markdown, ...(other && listChanged()) });
}

/** The draft stays saved; this page's next save goes into another one. */
function letGo(): void {
  rememberInTab(null);
  if (held === null) return;
  held = null;
  update({ stored: null, ...listChanged() });
}

/**
 * Opens a draft, which this page then has: `id`, or else the one this tab had
 * before a reload, or else the one edited last.
 */
export function openDraft(id: string | null = null): LoadedDocument | null {
  const wanted = id ?? draftOfTab();
  const draft = wanted !== null ? readDraft(wanted) : listDrafts()[0];
  const raw = draft && rawRecord(draft.id);
  if (!draft || !raw) return null;
  const { markdown, source } = draft;
  hold({ id: draft.id, raw, markdown, source, created: false, agents: false });
  return { markdown, source };
}

/** Saves the edits the autosave is still waiting to write, if any; false when it cannot. */
let pendingFlush: (() => boolean) | null = null;

/**
 * Writes the edits still waiting for the autosave's debounce now. Returns
 * false when they stay unsaved, so a caller about to replace the document can
 * ask first (decision 238).
 */
export function flushDraft(): boolean {
  return pendingFlush?.() ?? true;
}

/** The text of the last write an agent made in this page. */
let agentText: string | null = null;

/**
 * An agent's write is about to replace the text on screen (decision 276).
 * What still waits for the autosave is saved first: after it, the text is gone
 * from this page, and a person may have typed it.
 */
export function agentWrites(markdown: string): void {
  flushDraft();
  agentText = markdown;
}

/**
 * Another document replaces this page's text: edits still waiting are saved,
 * and the next save starts a draft of its own. The draft of a file nobody
 * edited goes, since it was kept for a reload of this page only.
 */
export function releaseDraft(): void {
  flushDraft();
  if (held?.created && !isOnlyCopy(held.source)) removeRecord(held.id);
  letGo();
  update({ ...NOTHING, ...listChanged() });
}

/** Deletes a draft for good. Edits that found no room are saved in the room it leaves. */
export function deleteDraft(id: string): void {
  if (!isDraftKey(id)) return;
  removeRecord(id);
  if (held?.id === id) letGo();
  else update(listChanged());
  flushDraft();
}

/**
 * Whether `next` keeps less than half of `saved`: a paste over all of it, not
 * an edit of it (decision 239). Typing leaves the text before and after it, and
 * a replace-all leaves most lines. Characters are counted, not lines: two
 * documents from one template share their headings.
 */
function startsOver(saved: string, next: string): boolean {
  const shorter = Math.min(saved.length, next.length);
  let start = 0;
  while (start < shorter && saved[start] === next[start]) start++;
  let end = 0;
  while (end < shorter - start && saved.at(-1 - end) === next.at(-1 - end)) end++;
  if ((start + end) * 2 >= saved.length) return false;
  const lines = new Set(next.split("\n"));
  const kept = saved.split("\n").filter((line) => lines.has(line));
  return kept.join("").length * 2 < saved.length;
}

/**
 * Writes a record within the limits of decision 238. Out of room, it drops the
 * drafts of files nobody edited, the oldest first, and nothing else.
 */
function writeRecord(id: string, raw: string): boolean {
  const store = storage();
  if (store === null) return false;
  let spare: Draft[] | null = null;
  for (;;) {
    const before = rawRecord(id);
    const others = draftKeys().filter((key) => key !== id);
    const chars = others.reduce((sum, key) => sum + (rawRecord(key)?.length ?? 0), raw.length);
    // A draft already there may always get shorter, even past a limit two tabs crossed together.
    const fits =
      (before !== null || others.length < MAX_DRAFTS) &&
      (chars <= MAX_DRAFTS_CHARS || raw.length <= (before?.length ?? 0));
    if (fits) {
      try {
        store.setItem(id, raw);
        return true;
      } catch {
        // The browser's own limit, or storage that takes nothing.
      }
    }
    spare ??= listDrafts().filter((d) => d.id !== id && !isOnlyCopy(d.source));
    const dropped = spare.pop();
    if (!dropped) return false;
    removeRecord(dropped.id);
    update(listChanged());
  }
}

/**
 * Saves now. Returns false when the text could not be stored (unavailable or
 * full); true also when there is nothing to store.
 */
export function saveDraft(markdown: string, source: DraftSource): boolean {
  if (markdown.trim() === "") {
    // No empty draft. The text that was deleted keeps its own (decision 239).
    letGo();
    if (state.failed) update({ failed: false });
    return true;
  }
  // Another tab has gone on with this very text; a copy here would only be its older version.
  if (markdown === state.replaced) return true;
  if (held?.markdown === markdown && sameSource(held.source, source)) {
    if (state.failed) update({ failed: false });
    return true;
  }
  const byAgent = markdown === agentText;
  if (
    held &&
    (rawRecord(held.id) !== held.raw ||
      (isOnlyCopy(held.source) &&
        !(byAgent && held.agents) &&
        startsOver(held.markdown, markdown)))
  ) {
    letGo();
  }
  if (held === null) {
    // An undo back to a text that has a draft, or the same file opened again.
    const same = listDrafts().find(
      (draft) => draft.markdown === markdown && sameSource(draft.source, source),
    );
    if (same) return openDraft(same.id) !== null;
  }
  // Built field by field, so nothing else on `source` is stored.
  const kept: DraftSource =
    source.kind === "file"
      ? { kind: "file", name: source.name, ...(source.edited && { edited: true }) }
      : { kind: "paste" };
  const raw = JSON.stringify({ markdown, source: kept, edited: Date.now() });
  const goesOn = held !== null && held.id !== DRAFT_STORAGE_KEY ? held : null;
  const id = goesOn?.id ?? `${DRAFT_STORAGE_KEY}:${crypto.randomUUID()}`;
  if (held && !goesOn ? !moveSlot(held.raw, id, raw) : !writeRecord(id, raw)) {
    update({ failed: isOnlyCopy(source) });
    return false;
  }
  const agents = byAgent && (held === null || !isOnlyCopy(held.source) || held.agents);
  hold({ id, raw, markdown, source: kept, created: goesOn?.created ?? true, agents });
  return true;
}

/** The slot goes first, as both may not fit, and comes back when the new record finds no room. */
function moveSlot(old: string, id: string, raw: string): boolean {
  removeRecord(DRAFT_STORAGE_KEY);
  if (writeRecord(id, raw)) return true;
  try {
    storage()?.setItem(DRAFT_STORAGE_KEY, old);
  } catch {
    // It was there a moment ago, so it fits.
  }
  return false;
}

// ---- React --------------------------------------------------------------------

/** Another tab may have saved or deleted a draft: what this page says of its own is checked again. */
function checkStorage(): void {
  if (held && rawRecord(held.id) !== held.raw) {
    // The tab still remembers the draft: a reload shows what became of it.
    const { markdown } = held;
    held = null;
    update({ stored: null, replaced: markdown });
  }
  update(listChanged());
  if (state.failed) flushDraft();
}

/** `key` is null when the browser's storage was cleared. */
function onStorage({ key }: StorageEvent): void {
  if (key === null || isDraftKey(key)) checkStorage();
}

/** A page the Back button brings back heard of no change while it was away. */
function onPageShow({ persisted }: PageTransitionEvent): void {
  if (persisted) checkStorage();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    globalThis.addEventListener("storage", onStorage);
    globalThis.addEventListener("pageshow", onPageShow);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    globalThis.removeEventListener("storage", onStorage);
    globalThis.removeEventListener("pageshow", onPageShow);
  };
}

export const useDraftState = () => useSyncExternalStore(subscribe, () => state);

/** Calls `report` when the browser stops taking the text on screen, and when it is saved or gone again. */
export function onDraftFailure(report: (failed: boolean) => void): () => void {
  let last = false;
  return subscribe(() => {
    if (state.failed === last) return;
    last = state.failed;
    report(last);
  });
}

/** What the header may say about a text that is, or becomes, a draft. */
export type DraftSaveState = "saved" | "saving" | "unsaved";

export function draftSaveState(
  { stored, replaced, failed }: DraftState,
  markdown: string,
): DraftSaveState {
  if (stored === markdown) return "saved";
  return failed || replaced === markdown || markdown.trim() === "" ? "unsaved" : "saving";
}

/**
 * Saves the document about `DRAFT_DEBOUNCE_MS` after the last edit, and at
 * once when the page is hidden or closed, so the last keystrokes survive.
 * Where they cannot be saved, the browser asks before the page goes.
 */
export function useDraftAutosave(markdown: string, source: DocumentSource): void {
  const kind = source.kind;
  const name = source.kind === "file" ? source.name : null;
  const edited = source.kind === "file" && source.edited === true;
  useEffect(() => {
    if (kind !== "paste" && kind !== "file") return;
    const draftSource: DraftSource =
      kind === "file" ? { kind, name: name ?? "", ...(edited && { edited }) } : { kind };
    let pending = true;
    const flush = () => {
      if (pending && saveDraft(markdown, draftSource)) stop();
      // A file nobody edited is on the disk: nothing is lost with it.
      return !pending || !isOnlyCopy(draftSource);
    };
    // Mobile browsers often discard a backgrounded tab without `pagehide`;
    // `visibilitychange` to hidden is the last event they reliably fire.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!flush()) event.preventDefault();
    };
    const timer = setTimeout(flush, DRAFT_DEBOUNCE_MS);
    const stop = () => {
      pending = false;
      clearTimeout(timer);
      globalThis.removeEventListener("pagehide", flush);
      globalThis.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    pendingFlush = flush;
    globalThis.addEventListener("pagehide", flush);
    globalThis.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      // A newer edit re-runs this effect and takes over the pending save; a
      // replaced document has had it flushed by releaseDraft already.
      if (pendingFlush === flush) pendingFlush = null;
      stop();
    };
  }, [markdown, kind, name, edited]);
}
