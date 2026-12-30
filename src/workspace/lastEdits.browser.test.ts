import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { readText, writeText } from "./fs";
import { dropLastEdits, keepLastEdits, settleLastEdits } from "./lastEdits";

/**
 * What a closing page still owed its files, as the next page finds it (decision
 * 229). `e2e/last-edits.spec.ts` covers the real reload in three engines.
 */

const PREFIX = "docwalk.workspace.last-edits:";
let root: FileSystemDirectoryHandle;

beforeEach(async () => {
  localStorage.clear();
  const top = await navigator.storage.getDirectory();
  root = await top.getDirectoryHandle(`last-edits-${crypto.randomUUID()}`, { create: true });
});
afterEach(async () => {
  dropLastEdits();
  localStorage.clear();
  await (await navigator.storage.getDirectory()).removeEntry(root.name, { recursive: true });
});

/** Renames this page's record as if another page had left it. */
function closePage() {
  const key = Object.keys(localStorage).find((k) => k.startsWith(PREFIX))!;
  const record = localStorage.getItem(key)!;
  localStorage.removeItem(key);
  localStorage.setItem(`${PREFIX}closed-page`, record);
}
const text = async (path: string) => (await readText(root, path)).text;
const left = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));

describe("the last edits of a page that closed", () => {
  test("reach their file on the next visit, and the record goes", async () => {
    await writeText(root, "plan.md", "# Plan\n");
    keepLastEdits([{ path: "plan.md", text: "# Plan, longer\n", base: "# Plan\n" }]);
    closePage();
    expect(await settleLastEdits(root)).toEqual([]);
    expect(await text("plan.md")).toBe("# Plan, longer\n");
    expect(left()).toEqual([]);
  });

  test("win over an earlier write of the same page that still landed", async () => {
    // The page closed with one write under way and newer text waiting.
    await writeText(root, "plan.md", "second");
    keepLastEdits([
      { path: "plan.md", text: "second", base: "first" },
      { path: "plan.md", text: "third", base: "first" },
    ]);
    closePage();
    expect(await settleLastEdits(root)).toEqual([]);
    expect(await text("plan.md")).toBe("third");
  });

  test("never replace a text another tab wrote since: they go into a file beside it", async () => {
    await writeText(root, "docs/plan.md", "# From another tab\n");
    await writeText(root, "docs/plan 2.md", "# Taken\n");
    keepLastEdits([{ path: "docs/plan.md", text: "# Mine\n", base: "# Plan\n" }]);
    closePage();
    expect(await settleLastEdits(root)).toEqual([{ path: "docs/plan.md", copy: "docs/plan 3.md" }]);
    expect(await text("docs/plan.md")).toBe("# From another tab\n");
    expect(await text("docs/plan 2.md")).toBe("# Taken\n");
    expect(await text("docs/plan 3.md")).toBe("# Mine\n");
  });

  test("come back when the file was deleted meanwhile", async () => {
    keepLastEdits([{ path: "gone.md", text: "# Mine\n", base: "# Plan\n" }]);
    closePage();
    expect(await settleLastEdits(root)).toEqual([{ path: "gone.md", copy: "gone.md" }]);
    expect(await text("gone.md")).toBe("# Mine\n");
  });

  test("of a page that is still open are left to that page", async () => {
    await writeText(root, "plan.md", "# Plan\n");
    keepLastEdits([{ path: "plan.md", text: "# Mine\n", base: "# Plan\n" }]);
    await settleLastEdits(root);
    expect(await text("plan.md")).toBe("# Plan\n");
  });

  test("a damaged record, or a path that leaves the workspace, writes nothing", async () => {
    localStorage.setItem(`${PREFIX}a`, "{not json");
    localStorage.setItem(
      `${PREFIX}b`,
      JSON.stringify([{ path: "../up.md", text: "x", known: [] }]),
    );
    expect(await settleLastEdits(root)).toEqual([]);
    expect(left()).toEqual([]);
    const names: string[] = [];
    for await (const name of root.keys()) names.push(name);
    expect(names).toEqual([]);
  });

  test("a storage that is full says so, so the page can ask before it leaves", () => {
    const big = "x".repeat(6_000_000);
    expect(keepLastEdits([{ path: "big.md", text: big, base: "" }])).toBe(false);
    expect(keepLastEdits([])).toBe(true);
  });
});
