import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { ExportMenu, STATUS_FADE_MS, type ExportMenuProps } from "./ExportMenu";
import { downloadBlob } from "./download";
import { exportHtml as buildHtml } from "./html";
import { exportPng } from "./png";
import { exportPptx } from "./pptx";
import type { ExportOptions } from "./types";

// The exporters have their own tests (export.browser.test.ts); here only the
// menu's status matters, so the HTML build and the download are stubbed.
vi.mock("./html", () => ({
  exportHtml: vi.fn<() => Promise<Blob>>(async () => new Blob(["<!doctype html>"])),
}));
vi.mock("./pptx", () => ({ exportPptx: vi.fn<typeof exportPptx>() }));
vi.mock("./png", () => ({ exportPng: vi.fn<typeof exportPng>() }));
vi.mock("./download", () => ({ downloadBlob: vi.fn<() => void>() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

beforeEach(async () => {
  await page.viewport(390, 844);
});

afterEach(async () => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  await page.viewport(1280, 800);
});

const options = (): ExportOptions => ({
  // A long title, so the "Downloaded <file>" message is wider than the space left of the button.
  title: "Ledgerline quarterly review and planning notes",
  slides: [{ address: "a/1", title: "A", element: document.createElement("section") }],
  size: { width: 1280, height: 720 },
});

/** The header the way App lays it out on a phone, with the Source/Preview switch under it. */
function mount(): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      h(
        "div",
        null,
        h(
          "header",
          { className: "docwalk-toolbar" },
          h(
            "div",
            { className: "docwalk-toolbar-actions" },
            h("button", { className: "docwalk-button" }, "Open"),
            h(ExportMenu, { getOptions: options }),
            h("button", { className: "docwalk-button" }, "More"),
          ),
        ),
        h(
          "button",
          { "data-testid": "source", style: { width: "100%", height: "44px" } },
          "Source",
        ),
      ),
    ),
  );
  return container;
}

async function exportHtml(el: HTMLElement): Promise<HTMLElement> {
  await userEvent.click(el.querySelector<HTMLElement>(".docwalk-export-trigger")!);
  await userEvent.click(page.getByRole("menuitem", { name: "Download HTML" }));
  const status = el.querySelector<HTMLElement>('[role="status"]')!;
  await expect.poll(() => status.textContent).toMatch(/^Downloaded /);
  return status;
}

describe("export status on a phone", () => {
  // The pill floats over the controls under the header. It once stayed there
  // for good, with its start cut off by the screen edge, and ate taps meant
  // for the Source/Preview switch.
  test("the whole message is on screen", async () => {
    const status = await exportHtml(mount());
    const box = status.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth);
  });

  test("what a file lacks is said in full, both reasons together, and stays (decision 221)", async () => {
    // Exporting again brings a late font and never a picture the format does not carry: the
    // reader needs both sentences, and on a phone the pill is at its longest here.
    vi.mocked(buildHtml).mockImplementationOnce(async (given) => {
      given.onMissing?.();
      given.onLeftOut?.();
      return new Blob(["<!doctype html>"]);
    });
    const status = await exportHtml(mount());
    expect(status.textContent).toMatch(
      /^Downloaded \S+\.html\. Pictures on the slides were left out of the download\..* Export again to retry\.$/,
    );
    const box = status.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth);
    const said = status.textContent;
    await new Promise((resolve) => setTimeout(resolve, STATUS_FADE_MS + 500));
    expect(status.textContent).toBe(said);
  });

  test("a tap on the pill reaches the control under it", async () => {
    const el = mount();
    const status = await exportHtml(el);
    const box = status.getBoundingClientRect();
    const source = el.querySelector<HTMLElement>('[data-testid="source"]')!;
    const under = source.getBoundingClientRect();
    expect(box.bottom).toBeGreaterThan(under.top);
    const x = box.left + box.width / 2;
    const y = (Math.max(box.top, under.top) + box.bottom) / 2;
    expect(document.elementFromPoint(x, y)).toBe(source);
  });

  test("a finished download's message clears itself; the live region stays for the next one", async () => {
    const el = mount();
    const status = await exportHtml(el);
    await expect
      .poll(() => status.textContent, { timeout: STATUS_FADE_MS + 2000, interval: 250 })
      .toBe("");
    expect(el.querySelector('[role="status"]')).toBe(status);
  });
});

const trigger = (el: HTMLElement) => el.querySelector<HTMLElement>(".docwalk-export-trigger")!;
const names = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent);

function mountWith(getOptions: ExportMenuProps["getOptions"], hasNotes = false): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(ExportMenu, { getOptions, hasNotes })));
  return container;
}

describe("the items with speaker notes (decisions 114, 207)", () => {
  test("they show only while the document has notes", async () => {
    const without = mountWith(() => null);
    await userEvent.click(trigger(without));
    expect(names()).toEqual([
      "Print or save as PDF",
      "Download HTML",
      "Download PowerPoint",
      "Download PNG images",
    ]);
    await userEvent.keyboard("{Escape}");
    act(() => root?.unmount());
    document.body.replaceChildren();

    const withNotes = mountWith(() => null, true);
    await userEvent.click(trigger(withNotes));
    expect(names()).toEqual([
      "Print or save as PDF",
      "Print with speaker notes",
      "Download HTML",
      "Download PowerPoint",
      "Download PowerPoint with speaker notes",
      "Download PNG images",
    ]);
    for (const item of document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      expect(item.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  });

  test("only those two ask for notes; the plain jobs never do, and nothing remembers it", async () => {
    const asked = vi.fn<ExportMenuProps["getOptions"]>(() => null);
    const el = mountWith(asked, true);
    const pick = async (name: string) => {
      await userEvent.click(trigger(el));
      await userEvent.click(page.getByRole("menuitem", { name, exact: true }));
    };
    await pick("Print with speaker notes");
    expect(asked).toHaveBeenLastCalledWith(false, true);
    // A job, not a setting: the next jobs carry no notes.
    const plain = [
      "Print or save as PDF",
      "Download HTML",
      "Download PowerPoint",
      "Download PNG images",
    ];
    for (const name of plain) {
      await pick(name);
      expect(asked).toHaveBeenLastCalledWith(false, false);
    }
    await pick("Download PowerPoint with speaker notes");
    expect(asked).toHaveBeenLastCalledWith(false, true);
    expect(asked).toHaveBeenCalledTimes(6);
  });
});

// A checked item's name ends in the "✓" its CSS draws, so the name is matched at its start.
const footer = () => page.getByRole("menuitemcheckbox", { name: /^Title in footer/ });

/** Picks Download HTML and returns the footer option the exporter received. */
async function download() {
  const calls = vi.mocked(buildHtml).mock.calls.length;
  await userEvent.click(page.getByRole("menuitem", { name: "Download HTML" }));
  await expect.poll(() => vi.mocked(buildHtml).mock.calls.length).toBe(calls + 1);
  return vi.mocked(buildHtml).mock.lastCall?.[0].footer;
}

const FOOTER_KEY = "docwalk.exportTitleFooter";

/** What every storage call does in a private window or with blocked site data. */
const refuse = () => {
  throw new DOMException("refused", "SecurityError");
};

describe("Title in footer (decision 181)", () => {
  beforeEach(() => localStorage.removeItem(FOOTER_KEY));
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(FOOTER_KEY);
  });

  test("starts unchecked; once checked, the exports carry the footer until the viewer unchecks it", async () => {
    // Viewer state in the menu, never in the Markdown (rule 1): the exporter gets it as an option.
    const el = mountWith(options);
    await userEvent.click(trigger(el));
    await expect.element(footer()).toHaveAttribute("aria-checked", "false");
    expect(await download()).toBe(false);

    await userEvent.click(trigger(el));
    await userEvent.click(footer());
    // The menu stays open on the toggle, as for Include marks.
    await expect.element(footer()).toHaveAttribute("aria-checked", "true");
    expect(await download()).toBe(true);
    await userEvent.click(trigger(el));
    await expect.element(footer()).toHaveAttribute("aria-checked", "true");
    expect(await download()).toBe(true);
  });

  test("the choice is this browser's: a new page starts with it, and unchecking forgets it (decision 188)", async () => {
    // People who print with the title want it every time, without asking each visit.
    let el = mountWith(options);
    await userEvent.click(trigger(el));
    await userEvent.click(footer());
    await expect.element(footer()).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem(FOOTER_KEY)).toBe("true");
    await userEvent.keyboard("{Escape}");
    act(() => root?.unmount());
    document.body.replaceChildren();

    // A reload mounts the menu again: it reads the stored choice.
    el = mountWith(options);
    await userEvent.click(trigger(el));
    await expect.element(footer()).toHaveAttribute("aria-checked", "true");
    expect(await download()).toBe(true);
    await userEvent.click(trigger(el));
    await userEvent.click(footer());
    await expect.element(footer()).toHaveAttribute("aria-checked", "false");
    // Off is the default, so nothing stays behind.
    expect(localStorage.getItem(FOOTER_KEY)).toBeNull();
  });

  test("without storage the menu still works: it starts unchecked and keeps the choice for the visit", async () => {
    // A private window or blocked site data makes every storage call throw.
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
    const el = mountWith(options);
    await userEvent.click(trigger(el));
    await expect.element(footer()).toHaveAttribute("aria-checked", "false");
    await userEvent.click(footer());
    await expect.element(footer()).toHaveAttribute("aria-checked", "true");
    expect(await download()).toBe(true);
  });
});

/** The numbers option an exporter received; the menu hands every job the same settings. */
async function askedForNumbers() {
  await download();
  return vi.mocked(buildHtml).mock.lastCall?.[0].numbers;
}

const numbers = () => page.getByRole("menuitemcheckbox", { name: /^Slide numbers on PNG images/ });
const NUMBERS_KEY = "docwalk.exportPngNumbers";

describe("Slide numbers on PNG images (decision 250)", () => {
  beforeEach(() => localStorage.removeItem(NUMBERS_KEY));
  afterEach(() => localStorage.removeItem(NUMBERS_KEY));

  test("off until asked for, then this browser's choice, apart from the footer's", async () => {
    let el = mountWith(options);
    await userEvent.click(trigger(el));
    await expect.element(numbers()).toHaveAttribute("aria-checked", "false");
    expect(await askedForNumbers()).toBe(false);
    await userEvent.click(trigger(el));
    await userEvent.click(numbers());
    await expect.element(numbers()).toHaveAttribute("aria-checked", "true");
    await expect.element(footer()).toHaveAttribute("aria-checked", "false");
    expect(localStorage.getItem(NUMBERS_KEY)).toBe("true");
    expect(localStorage.getItem(FOOTER_KEY)).toBeNull();
    expect(await askedForNumbers()).toBe(true);
    act(() => root?.unmount());
    document.body.replaceChildren();

    // A reload mounts the menu again.
    el = mountWith(options);
    await userEvent.click(trigger(el));
    await expect.element(numbers()).toHaveAttribute("aria-checked", "true");
    await userEvent.click(numbers());
    await expect.element(numbers()).toHaveAttribute("aria-checked", "false");
    expect(localStorage.getItem(NUMBERS_KEY)).toBeNull();
  });
});

const downloadPptx = async (el: HTMLElement) => {
  await userEvent.click(trigger(el));
  await userEvent.click(page.getByRole("menuitem", { name: "Download PowerPoint" }));
};
const said = (el: HTMLElement) => el.querySelector('[role="status"]')!.textContent;
const cancel = () => page.getByRole("button", { name: "Cancel export" });

describe("Download PowerPoint (decision 207)", () => {
  beforeEach(() => vi.mocked(downloadBlob).mockClear());

  test("saves one file named after the document", async () => {
    vi.mocked(exportPptx).mockResolvedValueOnce(new Blob(["PK"]));
    const el = mount();
    await downloadPptx(el);
    const name = "ledgerline-quarterly-review-and-planning-notes.pptx";
    await expect.poll(() => said(el)).toBe(`Downloaded ${name}.`);
    expect(vi.mocked(downloadBlob).mock.lastCall?.[1]).toBe(name);
    await expect.element(cancel()).not.toBeInTheDocument();
  });

  test("a long export can be stopped: Cancel sits beside the progress, saves nothing and gives focus back", async () => {
    // 200 slides take minutes; without a way out the viewer would reload and lose the page.
    vi.mocked(exportPptx).mockImplementationOnce(async (_options, { onSlide, signal } = {}) => {
      onSlide?.(2, 200);
      return new Promise((_resolve, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason as Error)),
      );
    });
    const el = mount();
    await downloadPptx(el);
    await expect.poll(() => said(el)).toBe("Rendering slide 2 of 200…");
    const button = cancel().element() as HTMLElement;
    const box = button.getBoundingClientRect();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);

    // From the keyboard, one stop after the Export button the menu gave focus back to.
    await expect.poll(() => document.activeElement).toBe(trigger(el));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(button);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => said(el)).toBe("Export cancelled.");
    expect(downloadBlob).not.toHaveBeenCalled();
    await expect.element(cancel()).not.toBeInTheDocument();
    // The button is gone, so focus would fall to the page.
    expect(document.activeElement).toBe(trigger(el));
  });

  test("a failure is said and saves nothing", async () => {
    vi.mocked(exportPptx).mockRejectedValueOnce(new Error("out of memory"));
    const el = mount();
    await downloadPptx(el);
    await expect.poll(() => said(el)).toBe("Export failed: out of memory");
    expect(downloadBlob).not.toHaveBeenCalled();
    await expect.element(cancel()).not.toBeInTheDocument();
  });
});

const downloadPng = async (el: HTMLElement) => {
  await userEvent.click(trigger(el));
  await userEvent.click(page.getByRole("menuitem", { name: "Download PNG images" }));
};

/** Cancel, reached from the keyboard: one stop after the Export button the menu gave focus back to. */
async function focusCancel(el: HTMLElement) {
  await expect.element(cancel()).toBeInTheDocument();
  await expect.poll(() => document.activeElement).toBe(trigger(el));
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement).toBe(cancel().element());
}

describe("cancelling Download PNG images", () => {
  beforeEach(() => vi.mocked(exportPng).mockReset());

  test("Cancel sits beside the progress; the export is stopped, said, and focus goes to Export", async () => {
    vi.mocked(exportPng).mockImplementationOnce(async (_options, { onSlide, signal } = {}) => {
      onSlide?.(2, 200);
      return new Promise((_resolve, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason as Error)),
      );
    });
    const el = mount();
    await downloadPng(el);
    await expect.poll(() => said(el)).toBe("Rendering slide 2 of 200…");
    await focusCancel(el);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => said(el)).toBe("Export cancelled.");
    await expect.element(cancel()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger(el));
  });

  test("once the images are being saved there is no Cancel: some would be saved already", async () => {
    let save: (() => void) | undefined;
    let done: (() => void) | undefined;
    vi.mocked(exportPng).mockImplementationOnce(async (_options, { onSaving } = {}) => {
      save = () => onSaving?.();
      await new Promise<void>((resolve) => (done = resolve));
      return [];
    });
    const el = mount();
    await downloadPng(el);
    await focusCancel(el);
    act(() => save!());
    await expect.element(cancel()).not.toBeInTheDocument();
    expect(said(el)).toBe("Saving the images…");
    // The button that had the focus is gone, so it would fall to the page.
    expect(document.activeElement).toBe(trigger(el));
    act(() => done!());
    await expect.poll(() => said(el)).toBe("Downloaded 0 PNG images.");
  });
});
