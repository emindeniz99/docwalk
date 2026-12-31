import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { DocumentSource } from "../inputs/types";
import {
  agentWrites,
  deleteDraft,
  DRAFT_DEBOUNCE_MS,
  draftSaveState,
  heldDraft,
  listDrafts,
  MAX_DRAFTS,
  MAX_DRAFTS_CHARS,
  openDraft,
  releaseDraft,
  saveDraft,
  useDraftAutosave,
  useDraftState,
  type DraftSaveState,
} from "./draft";
import { DRAFT_STORAGE_KEY } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

/** What the header would say of the text on screen. */
let header: DraftSaveState | null = null;
const report = (state: DraftSaveState) => (header = state);

function Autosave({ markdown, source }: { markdown: string; source: DocumentSource }) {
  useDraftAutosave(markdown, source);
  report(draftSaveState(useDraftState(), markdown));
  return null;
}

function render(markdown: string, source: DocumentSource) {
  if (!root) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  act(() => root!.render(h(Autosave, { markdown, source })));
}

const PASTE = { kind: "paste" } as const;
/** The saved texts, the one edited last first. */
const texts = () => listDrafts().map((draft) => draft.markdown);
/** A draft as another tab or an earlier visit left it. */
const put = (id: string, markdown: string, edited: number, source: DocumentSource = PASTE) =>
  localStorage.setItem(`${DRAFT_STORAGE_KEY}:${id}`, JSON.stringify({ markdown, source, edited }));
/** Another tab wrote or removed `key`: this page only gets the event. */
const heard = (key: string | null) =>
  act(() => void globalThis.dispatchEvent(new StorageEvent("storage", { key })));
const full = () =>
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });

beforeEach(() => {
  // Each test starts as a fresh page in a new tab.
  releaseDraft();
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("draft autosave", () => {
  test("saves once typing pauses, not on every keystroke, so typing stays fast", () => {
    const paste: DocumentSource = { kind: "paste" };
    render("# D", paste);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS - 100));
    render("# Dr", paste);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS - 100));
    render("# Draft", paste);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS - 1));
    expect(texts()).toEqual([]);

    act(() => vi.advanceTimersByTime(1));
    expect(listDrafts()).toMatchObject([{ markdown: "# Draft", source: { kind: "paste" } }]);
  });

  test("a dropped file's draft keeps its name, so the banner can say where it came from", () => {
    render("# From a file", { kind: "file", name: "plan.md" });
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(listDrafts()).toMatchObject([
      { markdown: "# From a file", source: { kind: "file", name: "plan.md" } },
    ]);
  });

  test.each<DocumentSource>([
    { kind: "url", url: "https://raw.githubusercontent.com/a/b/main/c.md", trusted: true },
    { kind: "repo", repo: "a/b", path: "c.md", ref: null },
    { kind: "sample" },
    { kind: "fragment" },
  ])("never saves a $kind document, which can be loaded again", (source) => {
    render("# Reloadable", source);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS * 3));
    expect(texts()).toEqual([]);
  });

  test("hiding the page saves at once, so the last keystrokes before closing the tab survive", () => {
    render("# Last words", { kind: "paste" });
    act(() => {
      globalThis.dispatchEvent(new Event("pagehide"));
    });
    expect(texts()).toEqual(["# Last words"]);
  });

  test("switching away from the tab saves at once, because mobile browsers may discard it without pagehide", () => {
    render("# Backgrounded", { kind: "paste" });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(texts()).toEqual(["# Backgrounded"]);
  });

  test("returning to the tab does not save early, so the debounce still holds while visible", () => {
    render("# Visible", { kind: "paste" });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(texts()).toEqual([]);
  });

  test("full storage does not crash the editor", () => {
    full();
    expect(() => {
      render("# Big", { kind: "paste" });
      act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    }).not.toThrow();
    expect(saveDraft("# Big", { kind: "paste" })).toBe(false);
  });
});

describe("a draft for each document (decision 237)", () => {
  test("the next document gets a draft of its own, and the first one stays", () => {
    // The one slot kept the first text and saved the second nowhere.
    saveDraft("# First", PASTE);
    releaseDraft();
    saveDraft("# Second", PASTE);
    expect(texts().toSorted()).toEqual(["# First", "# Second"]);
  });

  test("edits of one document go into its one draft", () => {
    saveDraft("# Plan\n\nOne.", PASTE);
    const id = heldDraft();
    saveDraft("# Plan\n\nOne. Two.", PASTE);
    expect(heldDraft()).toBe(id);
    expect(texts()).toEqual(["# Plan\n\nOne. Two."]);
  });

  test("looking at a draft does not make it the one edited last", () => {
    put("a", "# Old", 1_000);
    openDraft(`${DRAFT_STORAGE_KEY}:a`);
    render("# Old", PASTE);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(listDrafts()[0]?.edited).toBe(1_000);
  });

  test("a reload opens the draft this tab had; a new tab opens the one edited last", () => {
    put("a", "# Mine", 1_000);
    put("b", "# Edited later, elsewhere", 2_000);
    expect(openDraft()?.markdown).toBe("# Edited later, elsewhere");
    openDraft(`${DRAFT_STORAGE_KEY}:a`);
    // A reload: the page forgets, the tab's sessionStorage does not.
    expect(openDraft()?.markdown).toBe("# Mine");
    releaseDraft();
    expect(openDraft()?.markdown).toBe("# Edited later, elsewhere");
  });

  test("a tab whose draft is gone, or whose memory was tampered with, opens the last one", () => {
    put("a", "# There", 1_000);
    for (const id of ["docwalk.draft:gone", "docwalk.theme", ""]) {
      sessionStorage.setItem(DRAFT_STORAGE_KEY, id);
      expect(openDraft()?.markdown).toBe("# There");
    }
  });

  test("the draft of an opened file nobody edited goes with the page's next document", () => {
    // It serves a reload. Without this, every file ever opened would stay in the list.
    const file = { kind: "file", name: "plan.md" } as const;
    saveDraft("# As on the disk", file);
    releaseDraft();
    expect(texts()).toEqual([]);

    saveDraft("# As on the disk", file);
    saveDraft("# As on the disk, edited", { ...file, edited: true });
    releaseDraft();
    expect(texts()).toEqual(["# As on the disk, edited"]);
  });
});

describe("two tabs (decision 237)", () => {
  const X = `${DRAFT_STORAGE_KEY}:x`;

  test("a tab never writes over what another tab saved in the draft both opened", () => {
    put("x", "# Plan\n\nStart.", 1_000);
    openDraft(X);
    // No event has come: a frozen tab gets none.
    put("x", "# Plan\n\nStart. Theirs.", 2_000);
    saveDraft("# Plan\n\nStart. Mine.", PASTE);
    expect(texts().toSorted()).toEqual(["# Plan\n\nStart. Mine.", "# Plan\n\nStart. Theirs."]);
    // From here each tab has its own.
    saveDraft("# Plan\n\nStart. Mine, more.", PASTE);
    expect(texts()).toHaveLength(2);
  });

  test("a tab that only looked says its text is not saved, and leaves no copy of the older text", () => {
    put("x", "# Plan\n\nStart.", 1_000);
    openDraft(X);
    render("# Plan\n\nStart.", PASTE);
    expect(header).toBe("saved");
    put("x", "# Plan\n\nStart. Theirs.", 2_000);
    heard(X);
    expect(header).toBe("unsaved");
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    act(() => void globalThis.dispatchEvent(new Event("pagehide")));
    expect(texts()).toEqual(["# Plan\n\nStart. Theirs."]);
  });

  test("a page the Back button brings back finds out what it missed", () => {
    put("x", "# Plan\n\nStart.", 1_000);
    openDraft(X);
    render("# Plan\n\nStart.", PASTE);
    put("x", "# Plan\n\nStart. Theirs.", 2_000);
    // No storage event reaches a page in the back/forward cache.
    act(
      () => void globalThis.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
    );
    expect(header).toBe("unsaved");
  });

  test("words typed just before the other tab's save are kept too", () => {
    put("x", "# Plan\n\nStart.", 1_000);
    openDraft(X);
    render("# Plan\n\nStart. Mine.", PASTE);
    put("x", "# Plan\n\nStart. Theirs.", 2_000);
    heard(X);
    expect(header).toBe("saving");
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(header).toBe("saved");
    expect(texts().toSorted()).toEqual(["# Plan\n\nStart. Mine.", "# Plan\n\nStart. Theirs."]);
  });

  test("a draft deleted in another tab is not saved any more, and the next edit saves it again", () => {
    put("x", "# Plan", 1_000);
    openDraft(X);
    render("# Plan", PASTE);
    // `key` is null when the reader clears the site's data.
    localStorage.clear();
    heard(null);
    expect(header).toBe("unsaved");
    render("# Plan, on", PASTE);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(header).toBe("saved");
    expect(texts()).toEqual(["# Plan, on"]);
  });
});

describe("text put in place of all of a draft (decision 239)", () => {
  const OLD = "# Old plan\n\n## Context\n\nWhy we need it, in a sentence or two.\n";
  const NEW = "# New plan\n\n## Context\n\nSomething else, pasted over the old one.\n";

  test("a paste over everything starts a draft of its own, headings of one template or not", () => {
    saveDraft(OLD, PASTE);
    saveDraft(NEW, PASTE);
    expect(texts().toSorted()).toEqual([NEW, OLD].toSorted());
  });

  test("deleting everything keeps the text as a draft and saves no empty one", () => {
    saveDraft(OLD, PASTE);
    render(" \n", PASTE);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(texts()).toEqual([OLD]);
    // The empty text itself is in no draft, and the old one can be opened or deleted.
    expect(header).toBe("unsaved");
    expect(heldDraft()).toBeNull();
  });

  test("an undo goes back to the draft that has the text", () => {
    saveDraft(OLD, PASTE);
    const id = heldDraft();
    saveDraft(NEW, PASTE);
    saveDraft(OLD, PASTE);
    expect(heldDraft()).toBe(id);
    expect(texts()).toHaveLength(2);
  });

  test("an edit is no new document: a word replaced everywhere, a new title, a long text typed on", () => {
    let text = `${OLD}\nA paragraph that has nothing to do with the word that is replaced.\n`;
    saveDraft(text, PASTE);
    const id = heldDraft();
    for (const edit of [
      (t: string) => t.replaceAll("plan", "design").replace("sentence", "line"),
      (t: string) => t.replace("# Old design", "# Another title altogether"),
      (t: string) => t + "More words. ".repeat(500),
    ]) {
      text = edit(text);
      saveDraft(text, PASTE);
      expect(heldDraft()).toBe(id);
      expect(texts()).toEqual([text]);
    }
  });
});

describe("an agent that rewrites the document (decision 276)", () => {
  const MINE = "# My plan\n\n## Context\n\nTyped by a person, over a long afternoon.\n";
  const version = (n: number) =>
    `# Draft ${n}\n\n## Scope ${n}\n\nWholly new words of round ${n}, nothing kept.\n`;
  /** A write as the presenter applies it: noted, then saved by the autosave. */
  const agent = (markdown: string, source: DocumentSource = PASTE) => {
    agentWrites(markdown);
    render(markdown, source);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
  };
  const person = (markdown: string) => {
    render(markdown, PASTE);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
  };

  test("rewrite after rewrite keeps one draft, and the person's text keeps its own", () => {
    person(MINE);
    for (let n = 1; n <= 5; n++) agent(version(n));
    expect(texts()).toEqual([version(5), MINE]);
  });

  test("writes faster than the autosave keep one draft too", () => {
    person(MINE);
    for (let n = 1; n <= 3; n++) {
      agentWrites(version(n));
      render(version(n), PASTE);
    }
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(texts()).toEqual([version(3), MINE]);
  });

  test("an agent's small edit leaves the draft a person's: the rewrite after it takes another", () => {
    person(MINE);
    const touched = MINE.replace("long afternoon", "long evening");
    agent(touched);
    agent(version(1));
    agent(version(2));
    expect(texts()).toEqual([version(2), touched]);
  });

  test("what a person types on an agent's text is theirs, saved or still waiting", () => {
    agent(version(1));
    person(version(1) + "My note.\n");
    agent(version(2));
    expect(texts()).toEqual([version(2), version(1) + "My note.\n"]);

    // Not yet saved when the next write arrives: it is saved before it goes.
    render(version(2) + "Another note.\n", PASTE);
    agent(version(3));
    expect(texts()).toEqual([
      version(3),
      version(2) + "Another note.\n",
      version(1) + "My note.\n",
    ]);
  });

  test("a paste over an agent's text still starts a draft of its own (decision 239)", () => {
    agent(version(1));
    person(MINE);
    expect(texts()).toEqual([MINE, version(1)]);
  });

  test("an opened file nobody edited is on the disk, so the agent's rewrites stay in its draft", () => {
    person(MINE);
    const file = { kind: "file", name: "plan.md" } as const;
    releaseDraft();
    render(MINE + "From disk.\n", file);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    agent(version(1), { ...file, edited: true });
    agent(version(2), { ...file, edited: true });
    expect(texts()).toEqual([version(2), MINE]);
  });
});

describe("limits (decision 238)", () => {
  const big = (letter: string, chars: number) => letter.repeat(chars);

  test("at the number of drafts, no draft gives way: the new text is refused and the header says so", () => {
    for (let i = 0; i < MAX_DRAFTS; i++) put(String(i), `# Draft ${i}`, i);
    render("# One too many", PASTE);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(header).toBe("unsaved");
    expect(listDrafts()).toHaveLength(MAX_DRAFTS);
    // A draft deleted here makes room, with no further edit.
    act(() => deleteDraft(`${DRAFT_STORAGE_KEY}:3`));
    expect(header).toBe("saved");
    expect(texts()[0]).toBe("# One too many");
  });

  test("a draft that is already there goes on being saved at the limit", () => {
    for (let i = 0; i < MAX_DRAFTS; i++) put(String(i), `# Draft ${i}`, i);
    openDraft(`${DRAFT_STORAGE_KEY}:3`);
    expect(saveDraft("# Draft 3, edited", PASTE)).toBe(true);
  });

  test("at the total size the text is refused, and room made in another tab saves it", () => {
    put("a", big("a", MAX_DRAFTS_CHARS - 200), 1_000);
    render(big("n", 300), PASTE);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(header).toBe("unsaved");
    expect(texts()).toHaveLength(1);
    localStorage.removeItem(`${DRAFT_STORAGE_KEY}:a`);
    heard(`${DRAFT_STORAGE_KEY}:a`);
    expect(header).toBe("saved");
    expect(texts()).toEqual([big("n", 300)]);
  });

  test("files nobody edited make room, the oldest first: their text is on the disk", () => {
    const file = (name: string): DocumentSource => ({ kind: "file", name });
    put("old", big("o", 1_500_000), 1_000, file("old.md"));
    put("new", big("w", 1_500_000), 3_000, file("new.md"));
    put("edited", big("e", 900_000), 500, { kind: "file", name: "edited.md", edited: true });
    expect(saveDraft(big("n", 1_000_000), PASTE)).toBe(true);
    expect(listDrafts().map((d) => d.source.kind === "file" && d.source.name)).toEqual([
      false,
      "new.md",
      "edited.md",
    ]);
  });

  test("the drafts' share fits in the browser's storage", () => {
    put("a", big("a", MAX_DRAFTS_CHARS / 2), 1_000);
    put("b", big("b", MAX_DRAFTS_CHARS / 2 - 1_000), 1_000);
    expect(texts()).toHaveLength(2);
  });

  test("a text too long to ever be read back is refused, not saved and lost", () => {
    expect(saveDraft(big("x", MAX_DRAFTS_CHARS + 1), PASTE)).toBe(false);
    expect(texts()).toEqual([]);
  });

  test("the browser asks before a page goes whose text found no room, and only then", () => {
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      act(() => void globalThis.dispatchEvent(event));
      return event.defaultPrevented;
    };
    const blocked = full();
    render("# No room", PASTE);
    expect(leave()).toBe(true);
    // A file nobody edited is on the disk.
    render("# From a file", { kind: "file", name: "plan.md" });
    expect(leave()).toBe(false);
    blocked.mockRestore();
    render("# Room again", PASTE);
    expect(leave()).toBe(false);
    expect(texts()).toEqual(["# Room again"]);
  });
});

describe("the slot of before the list", () => {
  const OLD = JSON.stringify({ markdown: "# From before", source: PASTE });

  test("is one of the drafts, and its first edit moves it", () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, OLD);
    expect(openDraft()).toEqual({ markdown: "# From before", source: PASTE });
    expect(saveDraft("# From before, edited", PASTE)).toBe(true);
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
    expect(texts()).toEqual(["# From before, edited"]);
  });

  test("keeps its text when the moved draft finds no room", () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, OLD);
    openDraft();
    put("a", "a".repeat(MAX_DRAFTS_CHARS - 100), 1_000);
    expect(saveDraft("# From before, edited", PASTE)).toBe(false);
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBe(OLD);
  });

  test("written again by an older docwalk tab, it is one more draft and replaces none", () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, OLD);
    openDraft();
    saveDraft("# From before, edited", PASTE);
    const theirs = JSON.stringify({ markdown: "# From before, in the old tab", source: PASTE });
    localStorage.setItem(DRAFT_STORAGE_KEY, theirs);
    heard(DRAFT_STORAGE_KEY);
    saveDraft("# From before, edited twice", PASTE);
    expect(texts()).toEqual(["# From before, edited twice", "# From before, in the old tab"]);
  });
});

describe("draft storage", () => {
  test("the stored record holds only text, source kind, file name and time, never a token", () => {
    vi.setSystemTime(5_000);
    saveDraft("# Doc", { kind: "paste", token: "ghp_secret" } as Parameters<typeof saveDraft>[1]);
    expect(JSON.parse(localStorage.getItem(heldDraft()!)!)).toEqual({
      markdown: "# Doc",
      source: { kind: "paste" },
      edited: 5_000,
    });
  });

  test("a damaged or foreign record is no draft, stays where it is, and hides no other", () => {
    const damaged = [
      "{not json",
      "42",
      '{"markdown":1}',
      '{"markdown":"x","source":{"kind":"url"}}',
      '{"markdown":"x","source":{"kind":"paste"},"edited":"yesterday"}',
      '{"markdown":"x","source":{"kind":"paste"},"edited":9e99}',
    ];
    damaged.forEach((raw, i) => localStorage.setItem(`${DRAFT_STORAGE_KEY}:bad${i}`, raw));
    expect(openDraft()).toBeNull();
    put("good", "# Good", 1_000);
    expect(texts()).toEqual(["# Good"]);
    expect(localStorage).toHaveLength(damaged.length + 1);
  });

  test("extra fields in a stored record are dropped on load", () => {
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ markdown: "# Doc", source: { kind: "paste", token: "x" }, token: "y" }),
    );
    expect(openDraft()).toEqual({ markdown: "# Doc", source: { kind: "paste" } });
  });

  test("deleting removes the draft, and never another of docwalk's records", () => {
    localStorage.setItem("docwalk.theme", "dark");
    put("a", "# Doc", 1_000);
    deleteDraft(`${DRAFT_STORAGE_KEY}:a`);
    deleteDraft("docwalk.theme");
    expect(texts()).toEqual([]);
    expect(localStorage.getItem("docwalk.theme")).toBe("dark");
  });

  test("storage that throws on access (blocked site data) reads as no draft and saves nothing", () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    }
    expect(openDraft()).toBeNull();
    render("# Doc", PASTE);
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(header).toBe("unsaved");
    expect(() => deleteDraft(`${DRAFT_STORAGE_KEY}:a`)).not.toThrow();
    expect(() => releaseDraft()).not.toThrow();
  });
});
