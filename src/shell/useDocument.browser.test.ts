import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { commentsParam } from "../comments/payload";
import { DRAFT_DEBOUNCE_MS, releaseDraft, useDraftAutosave } from "../share/draft";
import { encodeDoc } from "../share/fragment";
import { DRAFT_STORAGE_KEY } from "../share/types";
import { writeText } from "../workspace/fs";
import { opfsRoot, rememberFile } from "../workspace/store";
import { DRAFT_KEPT, DRAFT_TAKEN, FILE_DRAFT_KEPT, useDocument } from "./useDocument";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Inputs = ReturnType<typeof useDocument>;

/** useDocument wired to the draft autosave the way App wires them. */
function Harness({ report }: { report: (inputs: Inputs) => void }) {
  const inputs = useDocument({ follow: false });
  useDraftAutosave(inputs.doc?.markdown ?? "", inputs.doc?.source ?? { kind: "sample" });
  report(inputs);
  return null;
}

let root: Root | null = null;
let original = "";

function mount() {
  const result: { current: Inputs | null } = { current: null };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(Harness, { report: (r) => (result.current = r) })));
  return result;
}

/** Sets the URL the "page" was opened with, without adding a history entry. */
function openAt(search: string, hash: string) {
  const url = new URL(original);
  url.search = search;
  url.hash = hash;
  window.history.replaceState(null, "", url);
}

const PASTED = {
  markdown: "# My own draft\n\n## Precious\n\nOnly copy.\n",
  source: { kind: "paste" },
};
const SHARED = "# Shared\n\n## Alpha\n\nA.\n";
const stored = () => JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? "null") as unknown;
const pause = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

beforeEach(() => {
  original = window.location.href;
  localStorage.clear();
  releaseDraft();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  window.history.replaceState(null, "", original);
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("the saved draft and linked documents", () => {
  test("the draft opened at start is the user's own: editing it saves over it", async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    expect(inputs.current!.doc).toEqual(PASTED);
    act(() => inputs.current!.edit("# My own draft, edited\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toEqual({ markdown: "# My own draft, edited\n", source: { kind: "paste" } });
    expect(inputs.current!.notice).toBeNull();
  });

  test("editing a #doc= share link keeps the saved pasted draft, and offers to replace it", async () => {
    // The pasted draft exists nowhere else; a typo fixed in a colleague's link
    // used to overwrite it 800 ms later with no warning.
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    openAt("", `#doc=${await encodeDoc(SHARED)}`);
    const inputs = mount();
    await vi.waitFor(() => expect(inputs.current!.doc?.source.kind).toBe("fragment"));

    act(() => inputs.current!.edit("# Shared, fixed\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toEqual(PASTED);
    expect(inputs.current!.doc?.markdown).toBe("# Shared, fixed\n");
    expect(inputs.current!.notice?.message).toBe(DRAFT_KEPT());
    // These edits are saved nowhere, so the address keeps the link they started from.
    expect(location.hash).toMatch(/^#doc=/);

    // Replacing is the user's explicit choice; from then on edits save.
    act(() => inputs.current!.notice!.action!.run());
    expect(stored()).toEqual({ markdown: "# Shared, fixed\n", source: { kind: "paste" } });
    expect(location.hash).toBe("");
    expect(inputs.current!.notice).toBeNull();
    act(() => inputs.current!.edit("# Shared, fixed twice\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toEqual({ markdown: "# Shared, fixed twice\n", source: { kind: "paste" } });
  });

  test("in a browser with no draft, edits of a share link are saved as before", async () => {
    openAt("", `#doc=${await encodeDoc(SHARED)}`);
    const inputs = mount();
    await vi.waitFor(() => expect(inputs.current!.doc?.source.kind).toBe("fragment"));
    act(() => inputs.current!.edit("# Shared, fixed\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toEqual({ markdown: "# Shared, fixed\n", source: { kind: "paste" } });
    expect(inputs.current!.notice).toBeNull();
  });
});

describe("loading", () => {
  test("a share link pasted into the open tab's address bar loads its document", async () => {
    // Only the hash changes, so the browser does not reload the page; the old
    // document stayed on screen while the address bar named the shared one.
    openAt("", "");
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    expect(inputs.current!.doc).toEqual(PASTED);
    window.location.hash = `#doc=${await encodeDoc(SHARED)}`;
    await vi.waitFor(() =>
      expect(inputs.current!.doc).toEqual({ markdown: SHARED, source: { kind: "fragment" } }),
    );
  });

  test("a slow ?src= load from page start does not replace a file the user opened meanwhile", async () => {
    let respond: ((response: Response) => void) | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => new Promise<Response>((resolve) => (respond = resolve)),
    );
    openAt(`?src=${encodeURIComponent("https://raw.githubusercontent.com/a/b/main/c.md")}`, "");
    const inputs = mount();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(inputs.current!.doc).toBeNull();

    const file = {
      markdown: "# Local file\n",
      source: { kind: "file", name: "local.md" },
    } as const;
    act(() => inputs.current!.apply({ ok: true, doc: file }));
    respond!(new Response("# Remote doc\n", { headers: { "content-type": "text/plain" } }));
    await pause(100);
    expect(inputs.current!.doc).toEqual(file);
  });
});

describe("workspace files (decision 57)", () => {
  test("a plain visit reopens the workspace file shown last, ahead of the saved draft", async () => {
    await writeText(await opfsRoot(), "restore-test/plan.md", "# From the workspace\n");
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    rememberFile({ root: "opfs", path: "restore-test/plan.md" });
    openAt("", "");
    const inputs = mount();
    // Nothing is shown until the file is read: showing the draft first would flash the wrong document.
    expect(inputs.current!.doc).toBeNull();
    await vi.waitFor(() =>
      expect(inputs.current!.doc).toEqual({
        markdown: "# From the workspace\n",
        source: { kind: "workspace", root: "opfs", path: "restore-test/plan.md" },
      }),
    );
    await (await opfsRoot()).removeEntry("restore-test", { recursive: true });
  });

  test("a remembered file that is gone falls back to the draft, as before", async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    rememberFile({ root: "opfs", path: "missing/nowhere.md" });
    openAt("", "");
    const inputs = mount();
    await vi.waitFor(() => expect(inputs.current!.doc).toEqual(PASTED));
  });

  test("editing a workspace file keeps its source and never touches the draft slot", async () => {
    // The workspace saves the file itself; writing the draft too would replace a pasted document.
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    const source = { kind: "workspace", root: "opfs", path: "a.md" } as const;
    act(() => inputs.current!.openDocument({ markdown: "# A\n", source }));
    act(() => inputs.current!.edit("# A, edited\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(inputs.current!.doc).toEqual({ markdown: "# A, edited\n", source });
    expect(stored()).toEqual(PASTED);
    expect(inputs.current!.notice).toBeNull();
  });
});

describe("two tabs and one draft slot (decision 230)", () => {
  /** What another tab's save looks like from here: the slot has its text, and an event says so. */
  const saveInOtherTab = (markdown: string) => {
    const record = JSON.stringify({ markdown, source: { kind: "paste" } });
    localStorage.setItem(DRAFT_STORAGE_KEY, record);
    act(
      () =>
        void window.dispatchEvent(
          new StorageEvent("storage", { key: DRAFT_STORAGE_KEY, newValue: record }),
        ),
    );
  };

  test("the tab that loses the slot says so once, and can take it back with its text", async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    act(() => inputs.current!.edit("# My own draft, edited\n"));
    // Before the autosave: these words must not go over the other tab's text either.
    saveInOtherTab("# Other tab\n");
    expect(inputs.current!.notice?.message).toBe(DRAFT_TAKEN());
    expect(inputs.current!.draftAvailable).toBe(true);
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toMatchObject({ markdown: "# Other tab\n" });

    // The other tab saves after every pause in its typing: one notice is enough.
    act(() => inputs.current!.setNotice(null));
    saveInOtherTab("# Other tab, longer\n");
    expect(inputs.current!.notice).toBeNull();

    act(() => inputs.current!.edit("# My own draft, edited twice\n"));
    act(() => inputs.current!.reopenDraft());
    expect(inputs.current!.doc?.markdown).toBe("# Other tab, longer\n");
  });

  test("the notice's button saves this tab's text as the draft again", () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    saveInOtherTab("# Other tab\n");
    act(() => inputs.current!.notice!.action!.run());
    expect(stored()).toEqual(PASTED);
    expect(inputs.current!.draftAvailable).toBe(false);
    expect(inputs.current!.notice).toBeNull();
  });

  test("a tab that shows the sample hears nothing, but can open the new draft", () => {
    const inputs = mount();
    saveInOtherTab("# Other tab\n");
    expect(inputs.current!.notice).toBeNull();
    expect(inputs.current!.draftAvailable).toBe(true);
  });
});

describe("the draft is never lost to another document (review findings 12, 14, 15)", () => {
  const FILE = { markdown: "# Some file\n", source: { kind: "file", name: "some.md" } } as const;
  const WORKSPACE = { kind: "workspace", root: "opfs", path: "a.md" } as const;

  test("opening a file keeps a pasted draft: the paste exists nowhere else, the file is on disk", async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    expect(inputs.current!.doc).toEqual(PASTED);
    act(() => inputs.current!.apply({ ok: true, doc: FILE }));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    // The file used to be autosaved over the paste 800 ms later, with no word.
    expect(stored()).toEqual(PASTED);
    expect(inputs.current!.doc).toEqual(FILE);
    expect(inputs.current!.notice?.message).toBe(FILE_DRAFT_KEPT());

    // Replacing stays possible, as the user's explicit choice.
    act(() => inputs.current!.notice!.action!.run());
    expect(stored()).toEqual(FILE);
  });

  test("opening a file still becomes the draft when the slot is empty or holds another file", async () => {
    const inputs = mount();
    act(() => inputs.current!.apply({ ok: true, doc: FILE }));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toEqual(FILE);
    const other = { markdown: "# Other\n", source: { kind: "file", name: "other.md" } } as const;
    act(() => inputs.current!.apply({ ok: true, doc: other }));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    // The earlier file is on disk, so nothing the user typed is lost.
    expect(stored()).toEqual(other);
    expect(inputs.current!.notice).toBeNull();
  });

  test("opening a file keeps an earlier file that was edited here: the disk holds the old text", async () => {
    const inputs = mount();
    act(() => inputs.current!.apply({ ok: true, doc: FILE }));
    act(() => inputs.current!.edit("# Some file\n\nAn hour of work.\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    const other = { markdown: "# Other\n", source: { kind: "file", name: "other.md" } } as const;
    act(() => inputs.current!.apply({ ok: true, doc: other }));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    // The next file used to be saved over the edits, with no word and no undo.
    expect(stored()).toMatchObject({ markdown: "# Some file\n\nAn hour of work.\n" });
    expect(inputs.current!.doc).toEqual(other);
    expect(inputs.current!.notice?.message).toBe(FILE_DRAFT_KEPT());
    // The way back, after a reload too.
    act(() => inputs.current!.reopenDraft());
    expect(inputs.current!.doc?.markdown).toBe("# Some file\n\nAn hour of work.\n");
  });

  test("an edited file is still the only copy after a reload, and its last keystrokes count", async () => {
    const inputs = mount();
    act(() => inputs.current!.apply({ ok: true, doc: FILE }));
    act(() => inputs.current!.edit("# Some file\n\nWork.\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    act(() => root!.unmount());
    releaseDraft();

    const again = mount();
    expect(again.current!.doc).toMatchObject({ source: { kind: "file", name: "some.md" } });
    act(() => again.current!.edit("# Some file\n\nWork, last words.\n"));
    // Inside the debounce, as for a paste.
    const other = { markdown: "# Other\n", source: { kind: "file", name: "other.md" } } as const;
    act(() => again.current!.apply({ ok: true, doc: other }));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toMatchObject({ markdown: "# Some file\n\nWork, last words.\n" });
  });

  test("typing in an opened file reads the saved draft once, not on every key", async () => {
    // Whether a draft can be reopened is worked out per source object, and a draft can be large.
    const inputs = mount();
    act(() => inputs.current!.apply({ ok: true, doc: FILE }));
    act(() => inputs.current!.edit("# Some file\n\n1"));
    const source = inputs.current!.doc!.source;
    act(() => inputs.current!.edit("# Some file\n\n12"));
    expect(inputs.current!.doc!.source).toBe(source);
  });

  test("the last keystrokes before opening a workspace file reach the draft", async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    act(() => inputs.current!.edit("# My own draft, last words\n"));
    // Well inside the debounce: the pending save used to be dropped with the document.
    act(() => inputs.current!.openDocument({ markdown: "# A\n", source: WORKSPACE }));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toEqual({
      markdown: "# My own draft, last words\n",
      source: { kind: "paste" },
    });
  });

  test("with a workspace file open the draft stays reachable, and reopening it shows it", async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    const inputs = mount();
    expect(inputs.current!.draftAvailable).toBe(false);
    act(() => inputs.current!.openDocument({ markdown: "# A\n", source: WORKSPACE }));
    expect(inputs.current!.draftAvailable).toBe(true);
    act(() => inputs.current!.reopenDraft());
    expect(inputs.current!.doc).toEqual(PASTED);
    expect(inputs.current!.draftAvailable).toBe(false);
    // It is the draft again: edits save over it.
    act(() => inputs.current!.edit("# My own draft, back\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toEqual({ markdown: "# My own draft, back\n", source: { kind: "paste" } });
  });
});

describe("replacing the document (review findings 9, 11)", () => {
  test("a share link pasted into the address bar asks the workspace guard before replacing", async () => {
    // Unsaved local-folder edits would otherwise vanish: a hash change fires no beforeunload.
    openAt("", "");
    const inputs = mount();
    const asked: (() => void)[] = [];
    act(() => inputs.current!.setReplaceGuard((proceed) => asked.push(proceed)));
    const before = inputs.current!.doc;
    window.location.hash = `#doc=${await encodeDoc(SHARED)}`;
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await pause(50);
    expect(inputs.current!.doc).toBe(before);
    act(() => asked[0]!());
    await vi.waitFor(() =>
      expect(inputs.current!.doc).toEqual({ markdown: SHARED, source: { kind: "fragment" } }),
    );
  });

  test("a guarded share link hands its comments to the importer once the user agrees", async () => {
    // The comments importer (src/comments/useComments.ts) reads location.hash
    // on hashchange, after this hook, which App calls first. While the
    // unsaved-changes dialog was up the hash had been put back, so the importer
    // saw no `&c=`; Save or Discard then loaded the document without them.
    openAt("", "");
    const inputs = mount();
    const asked: (() => void)[] = [];
    act(() => inputs.current!.setReplaceGuard((proceed) => asked.push(proceed)));
    const seen: (string | null)[] = [];
    const importer = () => seen.push(commentsParam(location.hash));
    globalThis.addEventListener("hashchange", importer);
    try {
      window.location.hash = `#doc=${await encodeDoc(SHARED)}&c=PAYLOAD`;
      await vi.waitFor(() => expect(asked).toHaveLength(1));
      // Not yet: declined, the link's comments must not reach the open document.
      expect(seen.filter(Boolean)).toEqual([]);
      act(() => asked[0]!());
      expect(seen.filter(Boolean)).toEqual(["PAYLOAD"]);
      await vi.waitFor(() => expect(inputs.current!.doc?.source.kind).toBe("fragment"));
    } finally {
      globalThis.removeEventListener("hashchange", importer);
    }
  });

  test("docId changes when another document is shown, never on an edit", () => {
    // The editor starts a fresh undo history on a new docId; an edit must keep it.
    const inputs = mount();
    const first = inputs.current!.docId;
    act(() => inputs.current!.edit("# Typed\n"));
    expect(inputs.current!.docId).toBe(first);
    act(() =>
      inputs.current!.openDocument({
        markdown: "# B\n",
        source: { kind: "workspace", root: "opfs", path: "b.md" },
      }),
    );
    expect(inputs.current!.docId).not.toBe(first);
  });
  test("openedId changes for another document, not when the open file is reloaded from disk", () => {
    // The deck's slide address is reset when openedId changes (src/url/useUrlSync.ts).
    // A disk reload is the same file rewritten, as by an agent, and must keep
    // the presenter's slide; a rename keeps it too.
    const inputs = mount();
    const file = { kind: "workspace", root: "folder", folder: "f1", path: "talk.md" } as const;
    act(() => inputs.current!.openDocument({ markdown: "# A\n", source: file }));
    const opened = inputs.current!.openedId;
    act(() => inputs.current!.openDocument({ markdown: "# A, rewritten\n", source: { ...file } }));
    expect(inputs.current!.openedId).toBe(opened);
    act(() => inputs.current!.retarget({ ...file, path: "renamed.md" }));
    expect(inputs.current!.openedId).toBe(opened);
    act(() =>
      inputs.current!.openDocument({ markdown: "# B\n", source: { ...file, path: "b.md" } }),
    );
    expect(inputs.current!.openedId).not.toBe(opened);
    let b = inputs.current!.openedId;
    // The same path in another folder is another document, whatever the folder is called: an
    // agent allowed to read the comments of one may not read the other's (decision 212).
    act(() =>
      inputs.current!.openDocument({
        markdown: "# B\n",
        source: { ...file, folder: "f2", path: "b.md" },
      }),
    );
    expect(inputs.current!.openedId).not.toBe(b);
    b = inputs.current!.openedId;
    act(() => inputs.current!.closeDocument());
    expect(inputs.current!.openedId).not.toBe(b);
  });
});

describe("the address bar follows the open document (review pass 2, finding 6)", () => {
  const SRC = `?src=${encodeURIComponent("https://raw.githubusercontent.com/a/b/main/c.md")}&level=2`;
  const linked = async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("# From a link\n", { headers: { "content-type": "text/plain" } }),
    );
    openAt(SRC, "#from-a-link/1");
    const inputs = mount();
    await vi.waitFor(() => expect(inputs.current!.doc?.source.kind).toBe("url"));
    return inputs;
  };

  test("opening a workspace file drops ?src=, so a reload reopens the file, not the link", async () => {
    // Start-up puts a link before the remembered workspace file (decision 66):
    // with ?src= left in place, every reload went back to the shared document.
    const inputs = await linked();
    act(() =>
      inputs.current!.openDocument({
        markdown: "# Kept\n",
        source: { kind: "workspace", root: "opfs", path: "kept/README.md" },
      }),
    );
    // The viewer's own settings stay; only the link goes.
    expect(location.search).toBe("?level=2");
    expect(location.hash).toBe("#from-a-link/1");
  });

  test("opening a local file or the draft drops a #doc= share link", async () => {
    // Under #doc= the hash is reserved, so the file's slide address was never written either.
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(PASTED));
    openAt("", `#doc=${await encodeDoc(SHARED)}`);
    const inputs = mount();
    await vi.waitFor(() => expect(inputs.current!.doc?.source.kind).toBe("fragment"));
    act(() => inputs.current!.reopenDraft());
    expect(inputs.current!.doc).toEqual(PASTED);
    expect(location.hash).toBe("");

    openAt("", `#doc=${await encodeDoc(SHARED)}`);
    act(() =>
      inputs.current!.apply({
        ok: true,
        doc: { markdown: "# Some file\n", source: { kind: "file", name: "some.md" } },
      }),
    );
    expect(location.hash).toBe("");
  });

  test("an edited linked document lets go of its link in the edit that saves it", async () => {
    // A reload loads the link before the draft, so with ?src= in place it showed the text
    // without the edits, which the header had called saved.
    const inputs = await linked();
    act(() => inputs.current!.edit("# From a link, edited\n"));
    expect(stored()).toEqual({ markdown: "# From a link, edited\n", source: { kind: "paste" } });
    expect(location.search).toBe("?level=2");
    expect(location.hash).toBe("#from-a-link/1");
  });

  test("an edit that cannot be saved keeps the link: a reload has nothing else to show", async () => {
    const inputs = await linked();
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    act(() => inputs.current!.edit("# From a link, edited\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toBeNull();
    expect(location.search).toBe(SRC);
    // Room again: the next edit is saved, and only then does the link go.
    blocked.mockRestore();
    act(() => inputs.current!.edit("# From a link, edited twice\n"));
    expect(stored()).toMatchObject({ markdown: "# From a link, edited twice\n" });
    expect(location.search).toBe("?level=2");
  });

  test("deleting all of a linked text saves nothing, so the link stays until there is text", async () => {
    // An empty document is not kept as a draft (src/share/draft.ts), and "select all, delete" is
    // how a reader starts over.
    const inputs = await linked();
    act(() => inputs.current!.edit(""));
    expect(location.search).toBe(SRC);
    act(() => inputs.current!.edit("# My own\n"));
    expect(location.search).toBe("?level=2");
  });

  test("editing the sample leaves a link that has not loaded yet in the address", async () => {
    // The sample stands in while the page asks about an unknown host: the link is still wanted.
    const ask = `?src=${encodeURIComponent("https://example.com/plan.md")}`;
    openAt(ask, "");
    const inputs = mount();
    await vi.waitFor(() => expect(inputs.current!.confirm).not.toBeNull());
    act(() => inputs.current!.edit("# Sample, edited\n"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(stored()).toMatchObject({ markdown: "# Sample, edited\n" });
    expect(location.search).toBe(ask);
  });

  test("a link opened after an edit stays in the address", async () => {
    // The edit's own save is still waiting when the new link's address is already in place.
    const inputs = await linked();
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    act(() => inputs.current!.edit("# From a link, edited\n"));
    const link = `#doc=${await encodeDoc(SHARED)}`;
    window.location.hash = link;
    await vi.waitFor(() => expect(inputs.current!.doc?.source.kind).toBe("fragment"));
    await pause(DRAFT_DEBOUNCE_MS + 200);
    expect(location.hash).toBe(link);
    expect(stored()).toMatchObject({ markdown: "# From a link, edited\n" });
  });

  test("a pasted share link the user then declines to load leaves the address as it was", async () => {
    // Cancelling the unsaved-changes question kept the old document on screen
    // under the new link, which a reload would then open.
    openAt("?level=2", "#intro/1");
    const inputs = mount();
    const asked: (() => void)[] = [];
    act(() => inputs.current!.setReplaceGuard((proceed) => asked.push(proceed)));
    const link = `#doc=${await encodeDoc(SHARED)}`;
    window.location.hash = link;
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(location.hash).toBe("#intro/1");
    // Agreeing later loads it and puts the link back in the address bar.
    act(() => asked[0]!());
    expect(location.hash).toBe(link);
    await vi.waitFor(() => expect(inputs.current!.doc?.source.kind).toBe("fragment"));
  });
});
