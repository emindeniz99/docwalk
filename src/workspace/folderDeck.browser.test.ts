import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { MAX_DOCUMENT_BYTES, type FolderDeckSource } from "../inputs/types";
import { useDocument } from "../shell/useDocument";
import { workspaceCommands } from "./commands";
import { FilesPanel } from "./FilesPanel";
import { readDeckFiles } from "./folderDeck";
import { listTree, readText, remove, rename, writeText } from "./fs";
import { restoreFile } from "./restore";
import { opfsRoot, rememberedFile, rememberFile } from "./store";
import { openTabChannel, withWriteLock } from "./tabs";
import { offersDeck } from "./types";
import { useWorkspace, type Workspace } from "./useWorkspace";

/**
 * Several files of a folder as one deck (decision 215), on a real private
 * file system. The deck only ever reads: every test ends with the files the
 * disk had, and what the reader sees must be the folder as it is now, or a
 * notice that says it is not.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Wired {
  inputs: ReturnType<typeof useDocument>;
  workspace: Workspace;
}

function Harness({ report }: { report: (wired: Wired) => void }) {
  const inputs = useDocument({ follow: false });
  const workspace = useWorkspace({ inputs, enabled: true });
  report({ inputs, workspace });
  return h(FilesPanel, { workspace });
}

let root: Root | null = null;
let dir = "";

async function mount() {
  const result: { current: Wired | null } = { current: null };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(Harness, { report: (r) => (result.current = r) })));
  await vi.waitFor(() => expect(result.current!.workspace.listing).not.toBeNull());
  return {
    /** The open document, read again at every call. */
    doc: () => result.current!.inputs.doc!,
    source: () => result.current!.inputs.doc!.source as FolderDeckSource,
    inputs: () => result.current!.inputs,
    workspace: () => result.current!.workspace,
  };
}

/** Another tab, or another program: writes past the workspace hook, then says so. */
async function elsewhere(change: (handle: FileSystemDirectoryHandle) => Promise<unknown>) {
  await change(await opfsRoot());
  const channel = openTabChannel(() => {})!;
  channel.announce("tree");
  channel.close();
}

const TEXTS = {
  "10-later.md": "# Later\n\nl\n",
  "2-sooner.md": "# Sooner\n\ns\n",
  "README.md": "# Index\n\n[later](10-later.md)\n",
  "LICENSE.txt": "no slide",
  "sub/deep.md": "# Deep\n",
};

async function fill(texts: Record<string, string> = TEXTS) {
  const handle = await opfsRoot();
  for (const [name, text] of Object.entries(texts)) await writeText(handle, `${dir}/${name}`, text);
}

beforeEach(async () => {
  localStorage.clear();
  dir = `deck-test-${crypto.randomUUID()}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  localStorage.clear();
  await (await opfsRoot()).removeEntry(dir, { recursive: true }).catch(() => undefined);
});

const names = (source: FolderDeckSource) => source.files.map((f) => f.path.slice(dir.length + 1));

/** Reading the file `name` waits until the returned function is called. */
function holdReading(name: string) {
  const getFile = FileSystemFileHandle.prototype.getFile;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  vi.spyOn(FileSystemFileHandle.prototype, "getFile").mockImplementation(async function (
    this: FileSystemFileHandle,
  ) {
    if (this.name === name) await held;
    return getFile.call(this);
  });
  return release;
}

/** The menu of a folder's row in the file tree, opened. */
async function rowMenu(name: string) {
  // React Aria draws the tree empty and adds its rows in a later task: a listing is no row yet.
  await userEvent.click(page.getByRole("button", { name: `Actions for ${name}`, exact: true }));
  await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull());
  return [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent);
}

describe("opening a folder as one deck", () => {
  test("a folder's menu opens its own Markdown files, README first, then as listed", async () => {
    await fill();
    const app = await mount();
    expect(await rowMenu(dir)).toContain("Open files as one deck");
    await userEvent.click(
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (el) => el.textContent === "Open files as one deck",
      )!,
    );
    await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
    expect(names(app.source())).toEqual(["README.md", "2-sooner.md", "10-later.md"]);
    expect(app.source().name).toBe(dir);
    expect(app.doc().markdown).toContain("[later](#10-later~later)");
    expect(app.doc().markdown).not.toContain("Deep");
    // Reading it changed nothing on the disk, and typing into it changes nothing at all.
    act(() => app.inputs().edit("# Mine\n"));
    expect(app.doc().markdown).toContain("# Index");
    const handle = await opfsRoot();
    for (const [name, text] of Object.entries(TEXTS)) {
      expect((await readText(handle, `${dir}/${name}`)).text).toBe(text);
    }
  });

  test("a folder with one Markdown file offers no deck: opening the file is that deck", async () => {
    await fill({ "a.md": "# A\n", "notes.txt": "n" });
    await mount();
    expect(await rowMenu(dir)).not.toContain("Open files as one deck");
  });

  test("the palette offers the folder of the open file", async () => {
    await fill();
    const app = await mount();
    const command = () => workspaceCommands(app.workspace()).find((c) => c.id === "ws-deck");
    expect(command()).toBeUndefined();
    act(() => app.workspace().openFile(`${dir}/2-sooner.md`));
    await vi.waitFor(() => expect(app.doc().source.kind).toBe("workspace"));
    expect(command()!.label).toBe(`Open the files of ${dir} as one deck`);
    act(() => command()!.run());
    await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
  });

  test("the last keystrokes of the open file are in the deck", async () => {
    await fill();
    const app = await mount();
    act(() => app.workspace().openFile(`${dir}/2-sooner.md`));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    act(() => app.inputs().edit("# Sooner\n\ntyped just now\n"));
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
    expect(app.doc().markdown).toContain("typed just now");
  });

  test("a file that cannot be read is left out and named, since a deck without it would look whole", async () => {
    await fill();
    // macOS keeps such a twin beside every file on a disk of another system.
    await writeText(await opfsRoot(), `${dir}/._a.md`, new Uint8Array([0xff, 0xfe, 0x00]));
    const app = await mount();
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
    expect(names(app.source())).toEqual(["README.md", "2-sooner.md", "10-later.md"]);
    expect(app.source().leftOut).toEqual([expect.stringContaining(`${dir}/._a.md: `)]);
    // Once it can be read, it is in the deck and off the list.
    await elsewhere((handle) => writeText(handle, `${dir}/._a.md`, "# Readable\n"));
    await vi.waitFor(() => expect(names(app.source())).toHaveLength(4));
    expect(app.source().leftOut).toEqual([]);
    // One that comes and goes changes the list alone.
    await elsewhere((handle) => writeText(handle, `${dir}/._b.md`, new Uint8Array([0xff])));
    await vi.waitFor(() => expect(app.source().leftOut).toHaveLength(1));
    await elsewhere((handle) => remove(handle, `${dir}/._b.md`));
    await vi.waitFor(() => expect(app.source().leftOut).toEqual([]));
  });

  test("a name docwalk cannot use is left out, and the pane says what is wrong with it", async () => {
    // A disk may hold names this workspace refuses; OPFS refuses some itself, so the listing says so.
    await fill();
    const entries = FileSystemDirectoryHandle.prototype.entries;
    vi.spyOn(FileSystemDirectoryHandle.prototype, "entries").mockImplementation(function (
      this: FileSystemDirectoryHandle,
    ) {
      const own = entries.call(this);
      const inDeck = this.name === dir;
      return (async function* () {
        yield* own;
        if (inDeck) yield ["a:b.md", { kind: "file" } as FileSystemFileHandle];
      })() as ReturnType<typeof entries>;
    });
    const read = await readDeckFiles(await opfsRoot(), dir);
    expect(read.files).toHaveLength(3);
    expect(read.leftOut).toEqual(['“a:b.md”: A name cannot contain / \\ : * ? " < > or |.']);
  });

  test("a folder none of whose files can be read opens nothing, and the notice names one", async () => {
    await fill({ "a.md": "", "b.md": "" });
    for (const name of ["a.md", "b.md"])
      await writeText(await opfsRoot(), `${dir}/${name}`, new Uint8Array([0xff, 0xfe, 0x00]));
    const app = await mount();
    const before = app.doc();
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.inputs().notice?.message).toContain(`${dir}/a.md: `));
    expect(app.doc()).toBe(before);
  });

  test("a folder called like a Markdown file is no file of the deck, and only a README comes first", async () => {
    await fill({
      "b.md": "# B\n",
      "a-readme.md": "# A\n",
      "c.md/d.md": "# D\n",
      "ReadMe.markdown": "# R\n",
      "a-1.md": "# 1\n",
      "readme-old.md": "# Old\n",
    });
    const app = await mount();
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
    expect(names(app.source())).toEqual([
      "ReadMe.markdown",
      "a-1.md",
      "a-readme.md",
      "b.md",
      "readme-old.md",
    ]);
    expect(app.source().leftOut).toEqual([]);
  });

  test("a folder inside another offers its own files, not its parent's", async () => {
    await fill({
      "sub/one.md": "# 1\n",
      "sub/two.md": "# 2\n",
      "sub/deeper/x.md": "# X\n",
      "a.md": "# A\n",
    });
    const app = await mount();
    const listing = app.workspace().listing;
    expect(offersDeck(listing, dir)).toBe(false);
    expect(offersDeck(listing, `${dir}/sub`)).toBe(true);
    expect(offersDeck(listing, `${dir}/sub/deeper`)).toBe(false);
    expect(offersDeck(listing, `${dir}/none`)).toBe(false);
    act(() => app.workspace().openDeck(`${dir}/sub`));
    await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
    expect(names(app.source())).toEqual(["sub/one.md", "sub/two.md"]);
  });

  test("edits another tab made impossible to save are asked about, and the deck waits", async () => {
    await fill();
    const app = await mount();
    const path = `${dir}/2-sooner.md`;
    act(() => app.workspace().openFile(path));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    act(() => app.inputs().edit("# Sooner\n\nmine\n"));
    // Past the hook and unannounced, as another program would.
    await writeText(await opfsRoot(), path, "# Sooner\n\ntheirs, and longer\n");
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.workspace().dialog?.kind).toBe("conflict"));
    await new Promise((r) => setTimeout(r, 200));
    expect(app.doc().markdown).toContain("mine");
    expect(app.doc().source.kind).toBe("workspace");
  });

  test("what is typed while the text before it is written is saved too", async () => {
    await fill();
    const app = await mount();
    const path = `${dir}/2-sooner.md`;
    act(() => app.workspace().openFile(path));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    const release = holdReading("10-later.md");
    act(() => app.workspace().openFile(`${dir}/10-later.md`));
    await new Promise((r) => setTimeout(r, 100));
    act(() => app.inputs().edit("# Sooner\n\nfirst\n"));
    // Another tab holds the write lock, so the write of "first" waits.
    let unlock = () => {};
    void withWriteLock(() => new Promise<void>((resolve) => (unlock = resolve)));
    release();
    await new Promise((r) => setTimeout(r, 100));
    act(() => app.inputs().edit("# Sooner\n\nfirst second\n"));
    unlock();
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["10-later.md"]));
    await vi.waitFor(async () =>
      expect((await readText(await opfsRoot(), path)).text).toContain("second"),
    );
  });

  test("a second press while the first one saves drops no edit another tab made impossible to save", async () => {
    await fill();
    const app = await mount();
    const path = `${dir}/2-sooner.md`;
    act(() => app.workspace().openFile(path));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    act(() => app.inputs().edit("# Sooner\n\nmine\n"));
    await writeText(await opfsRoot(), path, "# Sooner\n\ntheirs, and longer\n");
    act(() => {
      app.workspace().openFile(`${dir}/10-later.md`);
      app.workspace().openDeck(dir);
    });
    await vi.waitFor(() => expect(app.workspace().dialog?.kind).toBe("conflict"));
    await new Promise((r) => setTimeout(r, 200));
    expect(app.doc().markdown).toContain("mine");
  });

  test("text the browser cannot save stays on screen, and the next press asks about it", async () => {
    await fill();
    const app = await mount();
    act(() => app.workspace().openFile(`${dir}/2-sooner.md`));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    act(() => app.inputs().edit("# Sooner\n\nmine\n"));
    vi.spyOn(FileSystemFileHandle.prototype, "createWritable").mockRejectedValue(
      new DOMException("", "QuotaExceededError"),
    );
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.inputs().notice?.message).toContain("full"));
    await new Promise((r) => setTimeout(r, 200));
    expect(app.doc().markdown).toContain("mine");
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.workspace().dialog?.kind).toBe("discard"));
    expect(app.doc().markdown).toContain("mine");
  });

  test("what is typed while the deck is still read is saved, and in the deck", async () => {
    await fill();
    const app = await mount();
    act(() => app.workspace().openFile(`${dir}/2-sooner.md`));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    const release = holdReading("10-later.md");
    act(() => app.workspace().openDeck(dir));
    await new Promise((r) => setTimeout(r, 100));
    act(() => app.inputs().edit("# Sooner\n\ntyped while it was read\n"));
    release();
    await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
    await vi.waitFor(() => expect(app.doc().markdown).toContain("typed while it was read"));
    expect((await readText(await opfsRoot(), `${dir}/2-sooner.md`)).text).toContain("typed while");
  });

  test("what is typed over another tab's change while the deck is read keeps the file open", async () => {
    await fill();
    const app = await mount();
    const path = `${dir}/2-sooner.md`;
    act(() => app.workspace().openFile(path));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    const release = holdReading("10-later.md");
    act(() => app.workspace().openDeck(dir));
    await new Promise((r) => setTimeout(r, 100));
    await writeText(await opfsRoot(), path, "# Sooner\n\ntheirs, and longer\n");
    act(() => app.inputs().edit("# Sooner\n\nmine\n"));
    release();
    await vi.waitFor(() => expect(app.workspace().dialog?.kind).toBe("conflict"));
    await new Promise((r) => setTimeout(r, 200));
    expect(app.doc().markdown).toContain("mine");
  });

  test("a file opened while the deck is still read stays open: the newest choice wins", async () => {
    await fill();
    const app = await mount();
    const release = holdReading("10-later.md");
    act(() => app.workspace().openDeck(dir));
    act(() => app.workspace().openFile(`${dir}/2-sooner.md`));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["2-sooner.md"]));
    act(() => app.inputs().edit("# Sooner\n\ntyped meanwhile\n"));
    release();
    await new Promise((r) => setTimeout(r, 300));
    expect(app.doc().markdown).toContain("typed meanwhile");
    expect(app.doc().source.kind).toBe("workspace");
  });

  test("files larger together than one document may be open nothing", async () => {
    const half = `# H\n\n${"x".repeat(MAX_DOCUMENT_BYTES / 2)}\n`;
    await fill({ "a.md": half, "b.md": half });
    const app = await mount();
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.inputs().notice?.message).toContain("2 MB"));
    expect(app.doc().source.kind).toBe("sample");
  });
});

async function openDeck() {
  await fill();
  const app = await mount();
  act(() => app.workspace().openDeck(dir));
  await vi.waitFor(() => expect(app.source().kind).toBe("folder-deck"));
  return app;
}

describe("a deck that is open follows its folder", () => {
  test("an edit, a new file and a deleted file elsewhere show, as the same document", async () => {
    const app = await openDeck();
    const opened = app.inputs().openedId;
    await elsewhere(async (handle) => {
      await writeText(handle, `${dir}/2-sooner.md`, "# Sooner\n\nedited elsewhere\n");
      await writeText(handle, `${dir}/3-new.md`, "# New\n");
      await remove(handle, `${dir}/README.md`);
    });
    await vi.waitFor(() =>
      expect(names(app.source())).toEqual(["2-sooner.md", "3-new.md", "10-later.md"]),
    );
    expect(app.doc().markdown).toContain("edited elsewhere");
    // The same document, so the viewer stays on the slide shown.
    expect(app.inputs().openedId).toBe(opened);
  });

  test("a check that finds nothing new leaves the document alone, so no deck is rebuilt", async () => {
    const app = await openDeck();
    const before = app.doc();
    const read = vi.spyOn(FileSystemFileHandle.prototype, "getFile");
    act(() => void globalThis.dispatchEvent(new Event("focus")));
    await vi.waitFor(() => expect(read.mock.calls.length).toBeGreaterThanOrEqual(3));
    await new Promise((r) => setTimeout(r, 100));
    expect(app.doc()).toBe(before);
    // Nor did the check that follows the opening show the deck a second time.
    expect(app.inputs().docId).toBe(1);
  });

  test("a folder that is gone keeps the deck on screen and says that it is old, once each time", async () => {
    const app = await openDeck();
    const text = app.doc().markdown;
    await elsewhere((handle) => rename(handle, dir, `${dir}-moved`));
    await vi.waitFor(() =>
      expect(app.inputs().notice?.message).toBe(
        `The folder ${dir} cannot be read any more. The slides show its files as they were.`,
      ),
    );
    expect(app.doc().markdown).toBe(text);
    act(() => app.inputs().setNotice(null));
    await elsewhere(async () => {});
    await new Promise((r) => setTimeout(r, 300));
    expect(app.inputs().notice).toBeNull();
    // It comes back and goes again: that is news.
    await elsewhere((handle) => rename(handle, `${dir}-moved`, dir));
    await new Promise((r) => setTimeout(r, 300));
    await elsewhere((handle) => rename(handle, dir, `${dir}-moved`));
    await vi.waitFor(() => expect(app.inputs().notice?.message).toContain(dir));
    await (await opfsRoot()).removeEntry(`${dir}-moved`, { recursive: true });
  });

  test("files that grow past the limit keep the deck, and the notice gives that as the reason", async () => {
    const app = await openDeck();
    const text = app.doc().markdown;
    const half = `# H\n\n${"x".repeat(MAX_DOCUMENT_BYTES / 2)}\n`;
    await elsewhere(async (handle) => {
      await writeText(handle, `${dir}/2-sooner.md`, half);
      await writeText(handle, `${dir}/3-new.md`, half);
    });
    await vi.waitFor(() =>
      expect(app.inputs().notice?.message).toBe(
        "The files hold more than 2 MB together, which is too much for one deck. The slides show its files as they were.",
      ),
    );
    expect(app.doc().markdown).toBe(text);
  });

  test("a folder renamed in the panel takes its deck along, as it does an open file", async () => {
    const app = await openDeck();
    const { markdown } = app.doc();
    const opened = app.inputs().openedId;
    const node = app.workspace().listing!.nodes.find((n) => n.path === dir)!;
    const from = dir;
    dir = `${dir}-renamed`;
    await act(async () => expect(await app.workspace().renameEntry(node, dir)).toBeNull());
    expect(app.source()).toMatchObject({ kind: "folder-deck", path: dir, name: dir });
    expect(names(app.source())).toEqual(["README.md", "2-sooner.md", "10-later.md"]);
    expect(app.doc().markdown).toBe(markdown);
    expect(app.inputs().openedId).toBe(opened);
    expect(rememberedFile()).toEqual({ root: "opfs", path: dir, deck: true });
    // The deck still follows the folder, and no notice says that the old one is gone.
    await elsewhere((handle) => writeText(handle, `${dir}/3-new.md`, "# New\n"));
    await vi.waitFor(() => expect(names(app.source())).toContain("3-new.md"));
    expect(app.inputs().notice).toBeNull();
    expect((await listTree(await opfsRoot())).nodes.some((n) => n.path === from)).toBe(false);
  });

  test("a deck shown while another one is checked is not replaced by it", async () => {
    await fill({ "sub/one.md": "# 1\n", "sub/two.md": "# 2\n" });
    const app = await openDeck();
    await writeText(await opfsRoot(), `${dir}/README.md`, "# Changed\n");
    const release = holdReading("README.md");
    act(() => void globalThis.dispatchEvent(new Event("focus")));
    await new Promise((r) => setTimeout(r, 50));
    act(() => app.workspace().openDeck(`${dir}/sub`));
    await vi.waitFor(() =>
      expect(names(app.source())).toEqual(["sub/deep.md", "sub/one.md", "sub/two.md"]),
    );
    release();
    await new Promise((r) => setTimeout(r, 300));
    expect(names(app.source())).toEqual(["sub/deep.md", "sub/one.md", "sub/two.md"]);
  });

  test("a change on the disk does not drop the file the reader is opening", async () => {
    const app = await openDeck();
    // The check that follows the opening is over.
    await new Promise((r) => setTimeout(r, 300));
    const getFile = FileSystemFileHandle.prototype.getFile;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let presses = 0;
    vi.spyOn(FileSystemFileHandle.prototype, "getFile").mockImplementation(async function (
      this: FileSystemFileHandle,
    ) {
      // The press reads it first; the check of the deck after it is not held.
      if (this.name === "10-later.md" && ++presses === 1) await held;
      return getFile.call(this);
    });
    act(() => void app.workspace().openDeckFile(`${dir}/10-later.md`));
    await vi.waitFor(() => expect(presses).toBeGreaterThan(0));
    await elsewhere((handle) => writeText(handle, `${dir}/README.md`, "# Changed meanwhile\n"));
    await vi.waitFor(() => expect(app.doc().markdown).toContain("Changed meanwhile"));
    release();
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["10-later.md"]));
  });

  test("another tab's save shows without a focus event", async () => {
    // Only the text of a file changed, so the listing says nothing.
    const app = await openDeck();
    await writeText(await opfsRoot(), `${dir}/README.md`, "# Changed elsewhere\n");
    const channel = openTabChannel(() => {})!;
    channel.announce("file");
    channel.close();
    await vi.waitFor(() => expect(app.doc().markdown).toContain("Changed elsewhere"));
  });

  test("a press on a file of the deck opens that file for editing", async () => {
    const app = await openDeck();
    act(() => void app.workspace().openDeckFile(`${dir}/10-later.md`));
    await vi.waitFor(() => expect(app.doc().markdown).toBe(TEXTS["10-later.md"]));
    expect(app.doc().source).toEqual({
      kind: "workspace",
      root: "opfs",
      path: `${dir}/10-later.md`,
    });
  });

  test("a reload opens the deck again, not the sample: a talk goes on where it was", async () => {
    const app = await openDeck();
    const remembered = rememberedFile()!;
    expect(remembered).toEqual({ root: "opfs", path: dir, deck: true });
    expect(await restoreFile(remembered)).toEqual(app.doc());
    // A file has a path; only a deck can be the top of the workspace.
    rememberFile({ root: "opfs", path: "", deck: true });
    expect(rememberedFile()).toEqual({ root: "opfs", path: "", deck: true });
    rememberFile({ root: "opfs", path: "" });
    expect(rememberedFile()).toBeNull();
    // The workspace itself is untouched by all this.
    expect((await listTree(await opfsRoot())).nodes.some((n) => n.path === dir)).toBe(true);
  });
});
