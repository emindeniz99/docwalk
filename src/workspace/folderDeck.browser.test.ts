import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { MAX_DOCUMENT_BYTES, type FolderDeckSource } from "../inputs/types";
import { useDocument } from "../shell/useDocument";
import { workspaceCommands } from "./commands";
import { FilesPanel } from "./FilesPanel";
import { listTree, readText, remove, rename, writeText } from "./fs";
import { restoreFile } from "./restore";
import { opfsRoot, rememberedFile } from "./store";
import { openTabChannel } from "./tabs";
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

/** The menu of a folder's row in the file tree, opened. */
async function rowMenu(name: string) {
  await userEvent.click(document.querySelector(`[aria-label="Actions for ${name}"]`)!);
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
    expect(app.doc().markdown).toContain("[later](#later)");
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

  test("a file that cannot be read opens nothing and is named: a deck without it would look whole", async () => {
    await fill();
    await writeText(await opfsRoot(), `${dir}/3-bad.md`, new Uint8Array([0xff, 0xfe, 0x00]));
    const app = await mount();
    const before = app.doc();
    act(() => app.workspace().openDeck(dir));
    await vi.waitFor(() => expect(app.inputs().notice?.message).toContain("3-bad.md"));
    expect(app.doc()).toBe(before);
  });

  test("a file opened while the deck is still read stays open: the newest choice wins", async () => {
    await fill();
    const app = await mount();
    const getFile = FileSystemFileHandle.prototype.getFile;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(FileSystemFileHandle.prototype, "getFile").mockImplementation(async function (
      this: FileSystemFileHandle,
    ) {
      if (this.name === "10-later.md") await held;
      return getFile.call(this);
    });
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
  });

  test("a folder that is gone keeps the deck on screen and says that it is old, once", async () => {
    const app = await openDeck();
    const text = app.doc().markdown;
    await elsewhere((handle) => rename(handle, dir, `${dir}-moved`));
    await vi.waitFor(() => expect(app.inputs().notice?.message).toContain(dir));
    expect(app.doc().markdown).toBe(text);
    act(() => app.inputs().setNotice(null));
    await elsewhere(async () => {});
    await new Promise((r) => setTimeout(r, 300));
    expect(app.inputs().notice).toBeNull();
    await (await opfsRoot()).removeEntry(`${dir}-moved`, { recursive: true });
  });

  test("a press on a file of the deck opens that file for editing", async () => {
    const app = await openDeck();
    act(() => app.workspace().openDeckFile(`${dir}/10-later.md`));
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
    // The workspace itself is untouched by all this.
    expect((await listTree(await opfsRoot())).nodes.some((n) => n.path === dir)).toBe(true);
  });
});
