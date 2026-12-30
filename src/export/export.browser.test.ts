import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import fontUrl from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import type { SavedStroke } from "../annotate/savedMarks";
import { SHOWN_PICTURE } from "../deck/controller";
import { buildSlide } from "../deck/slides";
import { loadBlockedImage } from "../render/remoteImages";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { inlineFonts, sameOriginRules } from "./css";
import { ExportMenu } from "./ExportMenu";
import { EXPORT_CSP, exportHtml } from "./html";
import { exportPng, refuseForeignImages, slidePictures, type PngFile } from "./png";
import { printDeck } from "./print";
import { withBoardPages } from "./boardPages";
import type { ExportOptions, ExportSlide } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SIZE = { width: 1280, height: 720 };

/**
 * Slides shaped like the deck's (`section[data-docwalk-id] > .docwalk-slide`),
 * built in a <template> so remote images in them never load while the test
 * sets up: any request seen later was made by the exporter.
 */
function slide(id: string, title: string, extra = ""): ExportSlide {
  const template = document.createElement("template");
  template.innerHTML = `
    <section data-docwalk-id="${id}" data-page="1" class="present" style="display: block; top: 0px">
      <div class="docwalk-slide">
        <nav class="docwalk-breadcrumb" aria-label="Section path">Design</nav>
        <div class="docwalk-slide-body"><h2>${title}</h2><p>Body of ${title}.</p>${extra}</div>
        <p class="docwalk-overflow" role="status" hidden></p>
      </div>
    </section>`;
  return {
    address: `${id}/1`,
    title,
    element: template.content.firstElementChild as HTMLElement,
  };
}

const DIAGRAM = `
  <figure class="docwalk-diagram" tabindex="0" role="button" aria-label="Diagram. Press Enter to open it full screen."
    data-source="flowchart LR; A-->B; click A href 'https://example.com'">
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 40" style="width: 100px">
      <style>.edge { stroke: currentColor } .bg { fill: url(https://tracker.example/fill.svg) }</style>
      <defs><marker id="arrow"><path d="M0,0 L4,2 L0,4"></path></marker></defs>
      <path class="edge" d="M5,20 L90,20" marker-end="url(#arrow)"></path>
      <text x="5" y="12">Ledger</text>
      <use href="https://tracker.example/sprite.svg#x"></use>
    </svg>
  </figure>`;

const HOSTILE = `
  <p><a href="https://example.com/spec">the spec</a> and <a href="javascript:alert(1)">a trap</a></p>
  <img class="docwalk-blocked-image" alt="Blocked chart" data-docwalk-src="https://images.example/chart.png">
  <img alt="Loaded chart" src="https://images.example/loaded.png" srcset="https://images.example/2x.png 2x" loading="lazy">
  <p onclick="alert(1)" style="background: url(https://tracker.example/bg.png)">Click</p>
  <script>alert(1)</script>`;

function deck(...slides: ExportSlide[]): ExportOptions {
  return { title: "Ledger <b>redesign</b> & plan", slides, size: SIZE };
}

async function parseExport(options: ExportOptions): Promise<{ text: string; doc: Document }> {
  const blob = await exportHtml(options);
  const text = await blob.text();
  return { text, doc: new DOMParser().parseFromString(text, "text/html") };
}

/** Requests the page made after `since` (ms) to anything that is not this origin or a data: URL. */
function foreignRequests(since: number): string[] {
  return performance
    .getEntriesByType("resource")
    .filter((e) => e.startTime >= since)
    .map((e) => e.name)
    .filter((name) => !name.startsWith(location.origin) && !name.startsWith("data:"));
}

describe("exportHtml", () => {
  test("is one parseable HTML document holding every slide title, in order", async () => {
    const titles = ["Context", "Data model", "Rollout"];
    const { doc, text } = await parseExport(deck(...titles.map((t, i) => slide(`s${i}`, t))));
    expect(text.startsWith("<!doctype html>")).toBe(true);
    const pages = [...doc.querySelectorAll(".docwalk-export-page")];
    expect(pages).toHaveLength(3);
    expect(pages.map((p) => p.querySelector("h2")?.textContent)).toEqual(titles);
  });

  test("carries a strict CSP as the first thing after the charset, so the browser refuses anything that slipped through", async () => {
    const { doc } = await parseExport(deck(slide("a", "A")));
    const head = [...doc.head.children];
    expect(head[0]?.getAttribute("charset")).toBe("utf-8");
    expect(head[1]?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(head[1]?.getAttribute("content")).toBe(EXPORT_CSP);
    expect(EXPORT_CSP).toContain("default-src 'none'");
  });

  test("has no scripts, no event-handler attributes and no javascript: links, even when the slide carried them", async () => {
    const { doc } = await parseExport(deck(slide("a", "Hostile", HOSTILE)));
    expect(doc.querySelectorAll("script")).toHaveLength(0);
    const handlers = [...doc.querySelectorAll("*")].flatMap((el) =>
      [...el.attributes].filter((a) => a.name.toLowerCase().startsWith("on")).map((a) => a.name),
    );
    expect(handlers).toEqual([]);
    expect(doc.querySelector('a[href^="javascript"]')).toBeNull();
    expect(doc.body.textContent).toContain("Click");
  });

  test("contains no http(s) URL except the document's own links, so opening it offline makes no request", async () => {
    const { doc, text } = await parseExport(deck(slide("a", "Remote", HOSTILE + DIAGRAM)));
    const links = [...doc.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["https://example.com/spec"]);
    // Links stay (they are the document's words) but never send a referrer.
    expect(doc.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");
    let rest = text;
    for (const href of links) rest = rest.replaceAll(`href="${href}"`, "");
    expect(rest.match(/https?:\/\/[^\s"')<]*/g) ?? []).toEqual([]);
  });

  test("blocked and loaded remote images both end up as blocked placeholders with their alt text", async () => {
    const { doc } = await parseExport(deck(slide("a", "Images", HOSTILE)));
    const images = [...doc.querySelectorAll("img")];
    expect(images.map((i) => i.alt)).toEqual(["Blocked chart", "Loaded chart"]);
    for (const img of images) {
      expect(img.classList.contains("docwalk-blocked-image")).toBe(true);
      expect(img.hasAttribute("src") || img.hasAttribute("data-docwalk-src")).toBe(false);
    }
  });

  // The file is forwarded to people who never saw the document, so it names no host that the
  // reader's pictures come from: not on the blocked placeholder, not after a click loaded one.
  test("names no picture's host, whether the picture was blocked or loaded", async () => {
    const markdown =
      "## P\n\n![Chart](https://blocked-host.invalid/a.png)\n\n![](https://bare-host.invalid/b.png)\n\n" +
      "![Photo](https://clicked-host.invalid/c.png)\n\n![Shown](https://shown-host.invalid/d.png)\n";
    const element = buildSlide(sectionize(parseMarkdown(markdown)).sections[0]!);
    const [, , clicked, shown] = element.querySelectorAll("img");
    loadBlockedImage(clicked!);
    loadBlockedImage(shown!);
    // As `clonePages` marks what the deck shows; the read of it fails here, as the host is none.
    shown!.setAttribute(SHOWN_PICTURE, shown!.src);
    const { doc, text } = await parseExport(deck({ address: "p/1", title: "P", element }));
    expect(doc.querySelectorAll("img")).toHaveLength(4);
    expect(text).not.toMatch(/-host\.invalid/);
  });

  test("an image the deck still waits for says nothing about loading in a file, where nothing loads (decision 223)", async () => {
    const frame = `<span class="docwalk-loading-frame" data-docwalk-label="Loading image…" data-docwalk-alt="Queue"><img alt="Queue" src="/queue.png"></span>`;
    const { doc } = await parseExport(deck(slide("a", "Image", `<p>${frame}</p>`)));
    expect(doc.querySelector(".docwalk-loading-frame")).toBeNull();
    expect(doc.querySelector("p > img")?.outerHTML).toBe(
      '<img alt="Queue" class="docwalk-blocked-image">',
    );
  });

  test("diagrams stay inline SVG with their markers, but lose the button role nothing can press", async () => {
    const { doc } = await parseExport(deck(slide("a", "Diagram", DIAGRAM)));
    const figure = doc.querySelector(".docwalk-diagram");
    expect(figure?.querySelector("svg text")?.textContent).toBe("Ledger");
    expect(figure?.querySelector("path.edge")?.getAttribute("marker-end")).toBe("url(#arrow)");
    expect(figure?.getAttribute("role")).toBeNull();
    expect(figure?.hasAttribute("tabindex")).toBe(false);
    // An external <use> would fetch its sprite; DOMPurify drops the element or the hook drops its href.
    expect(figure?.querySelector("use[href], use[*|href]")).toBeNull();
  });

  test("the title is text, never markup, and reveal.js's live-state styles are gone", async () => {
    const { doc } = await parseExport(deck(slide("a", "A")));
    expect(doc.title).toBe("Ledger <b>redesign</b> & plan");
    expect(doc.head.querySelector("b")).toBeNull();
    const section = doc.querySelector("section[data-docwalk-id]");
    expect(section?.getAttribute("style")).toBeNull();
    expect(section?.classList.contains("present")).toBe(false);
    // A hidden diagnostic would print as an empty yellow box.
    expect(doc.querySelector(".docwalk-overflow")).toBeNull();
  });

  test("inlines the app's CSS, so the file looks like the deck without the app", async () => {
    const { doc } = await parseExport(deck(slide("a", "A")));
    const css = doc.querySelector("style")?.textContent ?? "";
    expect(css).toContain(".docwalk-slide");
    expect(css).toContain("--dw-color-slide");
    expect(css).toContain("@page { size: 1280px 720px; margin: 0; }");
    expect(doc.documentElement.dataset["theme"]).toBe("light");
  });

  test("embeds a self-hosted font as a data: URL when it is under budget", async () => {
    const style = document.createElement("style");
    style.textContent = `@font-face { font-family: "Export Test"; src: url("${fontUrl}") format("woff2"); unicode-range: U+0000-00FF; }`;
    document.head.append(style);
    try {
      const { doc } = await parseExport(deck(slide("a", "Fonts")));
      const css = doc.querySelector("style")?.textContent ?? "";
      expect(css).toMatch(/@font-face \{ src: url\("data:font\/woff2;base64,[A-Za-z0-9+/=]+"\)/);
      // The face keeps its name, or the text never asks for the embedded bytes.
      expect(css).toMatch(/@font-face \{ src: url\("data:[^}]*font-family: "Export Test";/);
      expect(css).toContain("Fonts embedded as data: URLs");
    } finally {
      style.remove();
    }
  });

  test("falls back to the system font stack, and says so, when the fonts pass the budget", async () => {
    const style = document.createElement("style");
    style.textContent = `@font-face { font-family: "Export Test"; src: url("${fontUrl}") format("woff2"); }`;
    document.head.append(style);
    try {
      const fonts = await inlineFonts(sameOriginRules(document), "Hi", 1000);
      expect(fonts.css).toBe("");
      expect(fonts.note).toContain("system font stack");
    } finally {
      style.remove();
    }
  });

  test("a font URL that answers with something other than a font is not embedded", async () => {
    // A static host serves its index.html with a 200 for a missing file.
    const style = document.createElement("style");
    style.textContent = `@font-face { font-family: "Export Test"; src: url("/") format("woff2"); }`;
    document.head.append(style);
    try {
      const fonts = await inlineFonts(sameOriginRules(document), "Hi", 1_500_000);
      expect(fonts.css).toBe("");
    } finally {
      style.remove();
    }
  });
});

describe("printDeck", () => {
  afterEach(() => document.querySelectorAll("iframe").forEach((f) => f.remove()));

  test("prints a hidden frame with one 1280x720 page per slide and removes it after printing", async () => {
    let seen: {
      pages: number;
      breaks: string[];
      sizes: string[];
      pageRule: string;
      inDom: boolean;
    } | null = null;
    await printDeck(deck(slide("a", "One"), slide("b", "Two"), slide("c", "Three")), (win) => {
      const doc = win.document;
      const pages = [...doc.querySelectorAll<HTMLElement>(".docwalk-export-page")];
      const pageRule = [...doc.styleSheets]
        .flatMap((s) => [...s.cssRules])
        // The frame is another realm, so `instanceof CSSPageRule` would be false.
        .find((r): r is CSSPageRule => r.cssText.startsWith("@page"));
      seen = {
        pages: pages.length,
        breaks: pages.map((p) => win.getComputedStyle(p).breakBefore),
        sizes: pages.map((p) => `${p.offsetWidth}x${p.offsetHeight}`),
        pageRule: pageRule?.style.getPropertyValue("size") ?? "",
        inDom: document.querySelector("iframe[data-docwalk-print]") !== null,
      };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual({
      pages: 3,
      // A page break before every slide but the first: one slide per printed page.
      breaks: ["auto", "page", "page"],
      sizes: ["1280x720", "1280x720", "1280x720"],
      pageRule: "1280px 720px",
      inDom: true,
    });
    expect(document.querySelector("iframe[data-docwalk-print]")).toBeNull();
  });

  test("the frame copies the app's styles, so slides print in the deck's look", async () => {
    let background = "";
    await printDeck(deck(slide("a", "One")), (win) => {
      const slideEl = win.document.querySelector<HTMLElement>(".docwalk-slide")!;
      background = win.getComputedStyle(slideEl).backgroundColor;
      win.dispatchEvent(new Event("afterprint"));
    });
    const probe = document.createElement("div");
    probe.style.background = "var(--dw-color-slide)";
    document.body.append(probe);
    expect(background).toBe(getComputedStyle(probe).backgroundColor);
    probe.remove();
  });

  test("the frame lays slides out in standards mode, as the stage was measured, so a table keeps the slide's line height", async () => {
    // A bare iframe holds about:blank, which is in quirks mode: tables reset
    // line-height to `normal`, so printed pages would not match the measured stage.
    let seen = { mode: "", lineHeight: "" };
    const table = "<table><tbody><tr><td>Cell</td></tr></tbody></table>";
    await printDeck(deck(slide("a", "Table", table)), (win) => {
      const cell = win.document.querySelector("td")!;
      seen = { mode: win.document.compatMode, lineHeight: win.getComputedStyle(cell).lineHeight };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen.mode).toBe("CSS1Compat");
    expect(seen.lineHeight).not.toBe("normal");
  });

  test("a frame left behind by a browser that never fired afterprint is cleared by the next print", async () => {
    await printDeck(deck(slide("a", "One")), () => undefined);
    expect(document.querySelectorAll("iframe[data-docwalk-print]")).toHaveLength(1);
    // Until then it sits in the page: its links must not take keyboard focus.
    expect(document.querySelector<HTMLIFrameElement>("iframe[data-docwalk-print]")?.inert).toBe(
      true,
    );
    await printDeck(deck(slide("a", "One")), () => undefined);
    expect(document.querySelectorAll("iframe[data-docwalk-print]")).toHaveLength(1);
  });
});

/** Records the downloads the exporter starts, without starting any. */
function downloads() {
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    names.push(this.download);
  });
  return names;
}

describe("exportPng", () => {
  test("renders a slide to a 2x PNG named after its address, without any request off this origin", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const since = performance.now();
    const saved: PngFile[] = [];
    const files = await exportPng(
      { title: "T", slides: [slide("data-model", "Data model", HOSTILE + DIAGRAM)], size: SIZE },
      { save: (file) => void saved.push(file) },
    );
    expect(files).toEqual(saved);
    expect(files.map((f) => f.name)).toEqual(["1-data-model-1.png"]);
    const bytes = new Uint8Array(await files[0]!.blob.arrayBuffer());
    // The PNG signature, then IHDR width and height (big-endian) at 2x the slide.
    expect(Array.from(bytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const view = new DataView(bytes.buffer);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([2560, 1440]);

    const fetched = fetchSpy.mock.calls.map(([input]) =>
      String(input instanceof Request ? input.url : input),
    );
    expect(
      fetched.filter((u) => !new URL(u, location.href).href.startsWith(location.origin)),
    ).toEqual([]);
    expect(foreignRequests(since)).toEqual([]);
    expect(document.querySelector(".docwalk-export-capture")).toBeNull();
    fetchSpy.mockRestore();
  });

  test("an image that never arrives leaves its alt text in the picture, and the export says so", async () => {
    // The fetch filter's own time limit starts only after the wait for the page's images.
    const decode = HTMLImageElement.prototype.decode;
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (
      this: HTMLImageElement,
    ) {
      return this.alt === "Queue" ? new Promise<void>(() => undefined) : decode.call(this);
    });
    const onMissing = vi.fn<() => void>();
    let shown = "";
    await exportPng(
      {
        title: "T",
        slides: [slide("a", "Image", `<img alt="Queue" src="/favicon.svg">`)],
        size: SIZE,
        onMissing,
      },
      {
        save: () => {
          shown = document.querySelector(
            ".docwalk-export-capture .docwalk-blocked-image",
          )!.outerHTML;
        },
      },
    );
    vi.restoreAllMocks();
    expect(shown).toBe('<span class="docwalk-blocked-image">Queue</span>');
    expect(onMissing).toHaveBeenCalled();
  });

  test("the words of an image that is not shown can be read in the picture", async () => {
    // The browser draws an image's alt text itself, and the capture has no way to copy that: a
    // remote image left an empty box in the PNG and in PowerPoint, a broken one left nothing.
    const ink = async (img: string) => {
      const [file] = await exportPng(
        { title: "T", slides: [slide("a", "Image", `<p>${img}</p>`)], size: SIZE },
        { save: () => undefined },
      );
      const picture = await createImageBitmap(file!.blob);
      const canvas = new OffscreenCanvas(picture.width, picture.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, picture.width, picture.height);
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 128 && data[i]! < 100) dark += 1;
      return dark;
    };
    for (const rest of [
      'class="docwalk-blocked-image" data-docwalk-src="https://images.example/chart.png"',
      `src="${location.origin}/no-such-image.png"`,
      "",
    ])
      expect(
        (await ink(`<img alt="Queue length by hour" ${rest}>`)) -
          (await ink(`<img alt="" ${rest}>`)),
        `words of <img ${rest}>`,
      ).toBeGreaterThan(500);
  });

  test("while a slide is captured, its links cannot take keyboard focus from the off-screen copy", async () => {
    let focusedHiddenLink = true;
    await exportPng(
      { title: "T", slides: [slide("a", "Links", HOSTILE)], size: SIZE },
      {
        save: () => {
          const link = document.querySelector<HTMLElement>(".docwalk-export-capture a[href]")!;
          link.focus();
          focusedHiddenLink = document.activeElement === link;
        },
      },
    );
    expect(focusedHiddenLink).toBe(false);
  });

  test("a cancel stops after the slide being drawn and saves none of the images", async () => {
    // A half set of images is no export, so none is saved until the last one is drawn.
    const saved = downloads();
    const stop = new AbortController();
    const drawn: number[] = [];
    await expect(
      exportPng(
        { title: "T", slides: [slide("a", "A"), slide("b", "B"), slide("c", "C")], size: SIZE },
        {
          onSlide: (current) => {
            drawn.push(current);
            if (current === 2) stop.abort();
          },
          signal: stop.signal,
          onSaving: () => expect.unreachable("nothing is left to save"),
        },
      ),
    ).rejects.toThrow(/abort/i);
    vi.restoreAllMocks();
    expect(drawn).toEqual([1, 2]);
    expect(saved).toEqual([]);
    expect(document.querySelector(".docwalk-export-capture")).toBeNull();
  });

  test("the images are downloaded once all are drawn, and the caller hears when that starts", async () => {
    const saved = downloads();
    const events: string[] = [];
    await exportPng(
      { title: "T", slides: [slide("a", "A"), slide("b", "B")], size: SIZE },
      {
        onSlide: (current) => events.push(`slide ${current}, ${saved.length} saved`),
        onSaving: () => events.push(`saving, ${saved.length} saved`),
      },
    );
    vi.restoreAllMocks();
    expect(events).toEqual(["slide 1, 0 saved", "slide 2, 0 saved", "saving, 0 saved"]);
    expect(saved).toEqual(["1-a-1.png", "2-b-1.png"]);
  });

  test("the capture's fetch filter refuses foreign and empty image URLs, the second line behind the slide prep", async () => {
    // Empty matters: a blocked image has no src, and "" resolves to the page itself.
    for (const url of ["https://images.example/a.png", "//images.example/a.png", "", "  "]) {
      expect(await refuseForeignImages(url)).toMatch(/^data:image\//);
    }
    expect(await refuseForeignImages(`${location.origin}/logo.png`)).toBe(false);
    expect(await refuseForeignImages("/logo.png")).toBe(false);
  });
});

/** The Export menu's checkbox items, by name, once the menu is open. */
const checkboxes = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];

/** The Export menu's "Include marks" item, once the menu is open. */
const include = () => checkboxes().find((item) => item.textContent === "Include marks")!;

describe("ExportMenu", () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();
  });

  function render(
    getOptions: (withMarks: boolean, withNotes: boolean) => ExportOptions | null,
    hasMarks = false,
  ) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(h(ExportMenu, { getOptions, hasMarks })));
    return container;
  }

  test("saved marks go into an export unless the viewer leaves them out, and the menu says which (decision 105)", async () => {
    const asked = vi.fn<(withMarks: boolean, withNotes: boolean) => ExportOptions | null>(
      () => null,
    );
    const trigger = render(asked, true).querySelector<HTMLElement>(".docwalk-export-trigger")!;
    await userEvent.click(trigger);
    expect(include().textContent).toBe("Include marks");
    expect(include().getAttribute("aria-checked")).toBe("true");
    await userEvent.click(document.querySelector<HTMLElement>('[role="menuitem"]')!);
    expect(asked).toHaveBeenLastCalledWith(true, false);

    // The menu stays open on the toggle, so the export comes next from the same menu.
    await userEvent.click(trigger);
    await userEvent.click(include());
    expect(include().getAttribute("aria-checked")).toBe("false");
    await userEvent.click(document.querySelector<HTMLElement>('[role="menuitem"]')!);
    expect(asked).toHaveBeenLastCalledWith(false, false);
    // It stays off for the next export, until the viewer turns it back on.
    await userEvent.click(trigger);
    expect(include().getAttribute("aria-checked")).toBe("false");
  });

  test("without saved marks the menu offers no marks option and asks for none", async () => {
    const asked = vi.fn<(withMarks: boolean, withNotes: boolean) => ExportOptions | null>(
      () => null,
    );
    await userEvent.click(render(asked).querySelector<HTMLElement>(".docwalk-export-trigger")!);
    // The footer's and the numbers' checkboxes are always there (181, 250); the marks' is not.
    expect(checkboxes().map((item) => item.textContent)).toEqual([
      "Title in footer",
      "Slide numbers on PNG images",
    ]);
    await userEvent.click(document.querySelector<HTMLElement>('[role="menuitem"]')!);
    expect(asked).toHaveBeenLastCalledWith(false, false);
  });

  test("the trigger is a named 44px button and the menu offers the exports by name", async () => {
    const el = render(() => null);
    const trigger = el.querySelector<HTMLElement>(".docwalk-export-trigger")!;
    expect(trigger.textContent).toBe("Export");
    expect(trigger.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.click(trigger);
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual([
      "Print or save as PDF",
      "Download HTML",
      "Download PowerPoint",
      "Download PNG images",
    ]);
    for (const item of items)
      expect(item.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  });

  test("the menu works from the keyboard, and an empty deck is reported instead of exporting nothing", async () => {
    const el = render(() => null);
    act(() => el.querySelector<HTMLElement>(".docwalk-export-trigger")!.focus());
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await vi.waitFor(() =>
      expect(el.querySelector('[role="status"]')?.textContent).toBe(
        "Nothing to export yet: the deck has no slides.",
      ),
    );
  });

  test("a failure while collecting the slides is announced, not lost as an unhandled rejection", async () => {
    const el = render(() => {
      throw new Error("the deck changed while exporting");
    });
    await userEvent.click(el.querySelector<HTMLElement>(".docwalk-export-trigger")!);
    await userEvent.click(document.querySelector<HTMLElement>('[role="menuitem"]')!);
    await vi.waitFor(() =>
      expect(el.querySelector('[role="status"]')?.textContent).toBe(
        "Export failed: the deck changed while exporting",
      ),
    );
    expect(el.querySelector(".docwalk-export-trigger")?.hasAttribute("data-pending")).toBe(false);
  });
});

describe("saved marks in exports (decision 105)", () => {
  // A review's marks are its outcome: the PDF, the HTML file and the PNGs
  // carry them over the slide they were drawn on.
  /** A pen line in the upper half and an arrow across the middle, on the 4096 grid. */
  const MARKS: SavedStroke[] = [
    { tool: "pen", color: "primary", points: [320, 1024, 1024, 1024, 2048, 1100] },
    { tool: "arrow", color: "primary", points: [320, 2048, 3776, 2048] },
  ];
  const marked = (s: ExportSlide): ExportSlide => ({ ...s, marks: MARKS });

  test("the HTML file draws each slide's marks over its page, as SVG built from their numbers", async () => {
    const { doc, text } = await parseExport(
      deck(marked(slide("a", "Marked")), slide("b", "Plain")),
    );
    const [first, second] = [...doc.querySelectorAll(".docwalk-export-page")];
    const overlay = first!.querySelector("svg.docwalk-export-marks")!;
    expect(overlay.getAttribute("viewBox")).toBe("0 0 1280 720");
    const pen = overlay.querySelector('path[data-tool="pen"][data-color="primary"]');
    expect(pen?.getAttribute("d")).toMatch(/^M [\d.]+ [\d.]+ Q/);
    const line = overlay.querySelector('g[data-tool="arrow"] line')!;
    // 320 and 3776 of 4096 across 1280 slide px, 2048 of 4096 down 720.
    expect(["x1", "y1", "x2", "y2"].map((a) => Number(line.getAttribute(a)))).toEqual([
      100, 360, 1180, 360,
    ]);
    expect(second!.querySelector(".docwalk-export-marks")).toBeNull();
    // The file colours the marks with the slide's own tokens; nothing else would.
    expect(text).toContain(".docwalk-export-marks");
  });

  test("a saved ellipse and rectangle are an <ellipse> and a <rect> under the marks overlay (decision 110)", async () => {
    const shapes: SavedStroke[] = [
      { tool: "ellipse", color: "ink", points: [3072, 2048, 1024, 1024] },
      { tool: "rect", color: "focus", points: [1024, 1024, 3072, 2048] },
    ];
    const { doc } = await parseExport(deck({ ...slide("a", "Shapes"), marks: shapes }));
    const overlay = doc.querySelector(".docwalk-export-page .docwalk-export-marks")!;
    const ellipse = overlay.querySelector('ellipse[data-tool="ellipse"][data-color="ink"]')!;
    expect(["cx", "cy", "rx", "ry"].map((a) => Number(ellipse.getAttribute(a)))).toEqual([
      640, 270, 320, 90,
    ]);
    const rect = overlay.querySelector('rect[data-tool="rect"][data-color="focus"]')!;
    expect(["x", "y", "width", "height"].map((a) => Number(rect.getAttribute(a)))).toEqual([
      320, 180, 640, 180,
    ]);
  });

  test("a saved rectangle shows in the PNG as an outline: stroke colour on its edge, slide colour inside", async () => {
    const rect: SavedStroke[] = [
      { tool: "rect", color: "primary", points: [320, 512, 3776, 3584] },
    ];
    const files = await exportPng(
      { title: "T", slides: [{ ...slide("a", "Shape"), marks: rect }], size: SIZE },
      { save: () => undefined },
    );
    // The left edge is at x = 100 slide px; the image is at 2x. Inside there is no fill.
    const [edge, inside] = await Promise.all([
      pixel(files[0]!.blob, 200, 720),
      pixel(files[0]!.blob, 1280, 720),
    ]);
    expect(near(edge!, token("--dw-color-primary"))).toBe(true);
    expect(near(inside!, token("--dw-color-slide"))).toBe(true);
  });

  test("a highlighter stroke in the PNG tints the slide once, also where it crosses itself, and a line shows in its colour (decision 205)", async () => {
    const strokes: SavedStroke[] = [
      // A loop: right along y = 540, up, and back down across the first leg at x = 640.
      {
        tool: "highlighter",
        color: "primary",
        points: [640, 3072, 3200, 3072, 3200, 2400, 2048, 2400, 2048, 3700],
      },
      { tool: "line", color: "ink", points: [320, 2048, 3776, 2048] },
    ];
    const files = await exportPng(
      { title: "T", slides: [{ ...slide("a", "Marked"), marks: strokes }], size: SIZE },
      { save: () => undefined },
    );
    const at = (x: number, y: number) => pixel(files[0]!.blob, 2 * x, 2 * y);
    const [leg, crossing, edge, outside, line] = await Promise.all([
      at(400, 540),
      at(640, 540),
      // 12 px off the centre line: inside a 28 px stroke.
      at(400, 552),
      at(400, 560),
      at(640, 360),
    ]);
    const [pen, paper] = [token("--dw-color-primary"), token("--dw-color-slide")];
    const tint = pen.map((n, i) => (i === 3 ? 255 : n * 0.2 + paper[i]! * 0.8));
    expect(near(leg!, tint), `${leg}`).toBe(true);
    expect(near(crossing!, tint), `${crossing}`).toBe(true);
    expect(near(edge!, tint), `${edge}`).toBe(true);
    expect(near(outside!, paper), `${outside}`).toBe(true);
    expect(near(line!, token("--dw-color-ink")), `${line}`).toBe(true);
  });

  test("a saved stroke shows in the PNG in its colour, where it was drawn", async () => {
    const files = await exportPng(
      { title: "T", slides: [marked(slide("a", "Marked")), slide("b", "Plain")], size: SIZE },
      { save: () => undefined },
    );
    // The arrow runs along y = 360 slide px; the image is at 2x.
    const [onMark, plain] = await Promise.all(files.map((f) => pixel(f.blob, 1280, 720)));
    expect(near(onMark!, token("--dw-color-primary"))).toBe(true);
    expect(near(plain!, token("--dw-color-slide"))).toBe(true);
  });

  test("the print view draws them over the page it prints", async () => {
    let box = { width: 0, height: 0 };
    await printDeck(deck(marked(slide("a", "Marked"))), (win) => {
      const overlay = win.document.querySelector(".docwalk-export-page .docwalk-export-marks")!;
      box = overlay.getBoundingClientRect();
      win.dispatchEvent(new Event("afterprint"));
    });
    expect({ width: box.width, height: box.height }).toEqual({ width: 1280, height: 720 });
  });
});

/** The same section's second page. */
const second = (s: ExportSlide): ExportSlide => ({
  ...s,
  address: s.address.replace("/1", "/2"),
});

/** Two pages of section a, one of section b. */
const sections = () => [slide("a", "One"), second(slide("a", "One")), slide("b", "Two")];

describe("whiteboards in exports (decision 110)", () => {
  // A section's board is part of what a review produced, so it follows the
  // section's last page, titled by the section, with its strokes over blank paper.
  const BOARD: SavedStroke[] = [{ tool: "rect", color: "primary", points: [320, 512, 3776, 3584] }];
  const boards = (id: string) => (id === "a" ? BOARD : []);

  test("a section whose board has marks gets one more page after its last slide, titled for the section", () => {
    const slides = withBoardPages(sections(), boards);
    expect(slides.map((s) => s.address)).toEqual(["a/1", "a/2", "a/board", "b/1"]);
    expect(slides[2]!.title).toBe("Whiteboard: One");
    expect(slides[2]!.marks).toEqual(BOARD);
  });

  test("no page for a section whose board has no marks, and none are added when no board has any", () => {
    expect(withBoardPages(sections(), () => [])).toEqual(sections());
    const slides = withBoardPages(sections(), (id) => (id === "b" ? BOARD : []));
    expect(slides.map((s) => s.address)).toEqual(["a/1", "a/2", "b/1", "b/board"]);
  });

  test("the print view shows the board as a blank page with its marks, named by its title and not counted as a slide (decision 181)", async () => {
    // A board is no slide in the deck (110), so counting it would put "Slide 4 of 4" on paper
    // where the room saw slide 3 of 3.
    let seen: {
      labels: string[];
      title: string | null;
      text: string;
      marks: number;
      body: number;
    } | null = null;
    await printDeck(deck(...withBoardPages(sections(), boards)), (win) => {
      const pages = [...win.document.querySelectorAll<HTMLElement>("main > .docwalk-export-page")];
      const board = pages[2]!;
      seen = {
        labels: pages.map((p) => p.getAttribute("aria-label") ?? ""),
        title: board.querySelector(".docwalk-export-board")?.getAttribute("aria-label") ?? null,
        text: board.textContent?.trim() ?? "",
        marks: board.querySelectorAll("svg.docwalk-export-marks rect").length,
        body: board.querySelectorAll(".docwalk-slide-body").length,
      };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual({
      labels: ["Slide 1 of 3", "Slide 2 of 3", "Whiteboard: One", "Slide 3 of 3"],
      title: "Whiteboard: One",
      text: "",
      marks: 1,
      body: 0,
    });
  });

  test("in a print with notes the board page comes after the section's last slide and after its notes page (decisions 110, 114)", async () => {
    // The notes belong to the section's last slide, so the order is slide, notes, board. A change
    // of it would reshuffle every handout, so it is pinned here.
    const slides = sections();
    slides[1] = { ...slides[1]!, notes: ["Say this."] };
    let shape: string[] = [];
    await printDeck(deck(...withBoardPages(slides, boards)), (win) => {
      const main = win.document.querySelector("main")!;
      shape = [...main.children].map((c) =>
        c.classList.contains("docwalk-export-notes")
          ? "notes"
          : c.querySelector(".docwalk-export-board")
            ? "board"
            : "page",
      );
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(shape).toEqual(["page", "page", "notes", "board", "page"]);
  });

  test("the HTML file and the PNG files carry the board page too, named by its address", async () => {
    const options = deck(...withBoardPages(sections(), boards));
    const { doc } = await parseExport(options);
    expect(doc.querySelectorAll(".docwalk-export-page")).toHaveLength(4);
    expect(doc.querySelectorAll(".docwalk-export-board")).toHaveLength(1);
    const files = await exportPng(options, { save: () => undefined });
    expect(files.map((f) => f.name)).toEqual([
      "1-a-1.png",
      "2-a-2.png",
      "3-a-board.png",
      "4-b-1.png",
    ]);
  });
});

const withNotes = (s: ExportSlide, ...notes: string[]): ExportSlide => ({ ...s, notes });
const SHAPE = (main: Element) =>
  [...main.children].map((c) => (c.classList.contains("docwalk-export-notes") ? "notes" : "page"));

describe("speaker notes in a printed handout (decision 114)", () => {
  afterEach(() => document.querySelectorAll("iframe").forEach((f) => f.remove()));

  test("a print with notes puts each section's notes after its last page, as text", async () => {
    // Section one is split in two pages and prints its notes once, after the second.
    const options = deck(
      slide("a", "One"),
      withNotes(slide("a", "One, continued"), "Open with the <b>ledger</b> story <img src=x>"),
      withNotes(slide("b", "Two"), "Ask about the cutover.\nSecond line.", "A second comment."),
    );
    let seen: {
      shape: string[];
      markup: number;
      text: string;
      heading: string;
      label: string | null;
      paragraphs: string[];
    } | null = null;
    await printDeck(options, (win) => {
      const main = win.document.querySelector("main")!;
      const blocks = [...main.querySelectorAll<HTMLElement>(".docwalk-export-notes")];
      seen = {
        shape: SHAPE(main),
        markup: blocks[0]!.querySelectorAll("b, img").length,
        text: blocks[0]!.textContent ?? "",
        heading: blocks[1]!.querySelector("h2")?.textContent ?? "",
        label: blocks[1]!.getAttribute("aria-label"),
        paragraphs: [...blocks[1]!.querySelectorAll("p")].map((p) => p.textContent ?? ""),
      };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual({
      shape: ["page", "page", "notes", "page", "notes"],
      markup: 0,
      text: expect.stringContaining("Open with the <b>ledger</b> story <img src=x>"),
      heading: "Two",
      label: "Speaker notes: Two",
      // One paragraph per comment; the line break stays in the text.
      paragraphs: ["Ask about the cutover.\nSecond line.", "A second comment."],
    });
  });

  test("a notes page starts on a new printed page, and so does the slide after it, and nothing is drawn over it", async () => {
    const marks: SavedStroke[] = [
      { tool: "arrow", color: "primary", points: [320, 2048, 3776, 2048] },
    ];
    const options = deck({ ...withNotes(slide("a", "One"), "Note one"), marks }, slide("b", "Two"));
    let seen: { breaks: string[]; overlays: number; notesMarks: number; white: string } | null =
      null;
    await printDeck(options, (win) => {
      const main = win.document.querySelector("main")!;
      const notes = main.querySelector<HTMLElement>(".docwalk-export-notes")!;
      seen = {
        breaks: [...main.children].map((c) => win.getComputedStyle(c).breakBefore),
        overlays: main.querySelectorAll(".docwalk-export-page .docwalk-export-marks").length,
        notesMarks: notes.querySelectorAll("svg").length,
        white: win.getComputedStyle(notes.querySelector("p")!).whiteSpace,
      };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual({
      // Page, notes and the page after the notes each begin a printed page.
      breaks: ["auto", "page", "page"],
      overlays: 1,
      notesMarks: 0,
      white: "pre-wrap",
    });
  });

  test("a notes page's title prints larger than the note under it", async () => {
    // The title takes the slide title's size, not the UI heading's, which is smaller than the text.
    let sizes: { title: number; text: number } | null = null;
    await printDeck(deck(withNotes(slide("a", "One"), "Note one")), (win) => {
      const notes = win.document.querySelector<HTMLElement>(".docwalk-export-notes")!;
      const px = (el: Element) => Number.parseFloat(win.getComputedStyle(el).fontSize);
      sizes = { title: px(notes.querySelector("h2")!), text: px(notes.querySelector("p")!) };
      win.dispatchEvent(new Event("afterprint"));
    });
    const { title, text } = sizes!;
    expect(title).toBeGreaterThan(text);
  });

  test("a long note runs onto more printed pages and is not clipped", async () => {
    // Rule 3: the block grows with its text; print breaks it across pages.
    const words = Array.from({ length: 3000 }, (_, i) => `word${i}`);
    const long = words.join(" ");
    let seen: {
      overflow: string;
      grows: boolean;
      clipped: boolean;
      complete: boolean;
      wide: string;
    } | null = null;
    await printDeck(deck(withNotes(slide("a", "One"), long)), (win) => {
      const block = win.document.querySelector<HTMLElement>(".docwalk-export-notes")!;
      seen = {
        overflow: win.getComputedStyle(block).overflow,
        grows: block.getBoundingClientRect().height > 2 * 720,
        clipped: block.scrollHeight !== block.clientHeight,
        complete: block.textContent?.includes(words.at(-1)!) === true,
        wide: `${block.offsetWidth}`,
      };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual({
      overflow: "visible",
      grows: true,
      clipped: false,
      complete: true,
      wide: "1280",
    });
  });

  test("a plain print carries no notes when the options carry none", async () => {
    let blocks = -1;
    await printDeck(deck(slide("a", "One"), slide("b", "Two")), (win) => {
      blocks = win.document.querySelectorAll(".docwalk-export-notes").length;
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(blocks).toBe(0);
  });

  test("a slide whose notes list is empty gets no notes page", async () => {
    let shape: string[] = [];
    await printDeck(deck(withNotes(slide("a", "One")), slide("b", "Two")), (win) => {
      shape = SHAPE(win.document.querySelector("main")!);
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(shape).toEqual(["page", "page"]);
  });

  test("the HTML file never carries notes, even from options that hold them", async () => {
    // People forward the HTML file: the exporter drops notes itself, whatever the menu asks.
    const { doc, text } = await parseExport(
      deck(withNotes(slide("a", "One"), "Private remark about pricing"), slide("b", "Two")),
    );
    expect(doc.querySelector(".docwalk-export-notes")).toBeNull();
    expect(text).not.toContain("Private remark about pricing");
    expect(doc.querySelectorAll(".docwalk-export-page")).toHaveLength(2);
  });
});

/** Each child of an export's `<main>`: its footer's number and title, or null when it has none. */
const footers = (main: Element) =>
  [...main.children].map((child) => {
    const footer = child.querySelector(".docwalk-export-footer");
    if (!footer) return null;
    const title = footer.querySelector(".docwalk-export-title");
    return {
      number: footer.querySelector(".docwalk-export-number")?.textContent ?? "",
      title: title ? (title.textContent ?? "") : null,
    };
  });

/** The texts an outline built from headings would list (decision 181): headings that keep their role. */
const outlineHeadings = (root: ParentNode) =>
  [...root.querySelectorAll("h1, h2, h3, h4, h5, h6, [role='heading']")]
    .filter((el) => !["none", "presentation"].includes(el.getAttribute("role") ?? ""))
    .filter((el) => !el.closest("[aria-hidden='true']"))
    .map((el) => el.textContent?.trim());

/** A page whose body is `html` as given, for the headings pagination writes itself. */
function pageOf(id: string, n: number, title: string, html: string): ExportSlide {
  const s = slide(id, title);
  s.element.dataset["page"] = String(n);
  s.element.querySelector(".docwalk-slide-body")!.innerHTML = html;
  return { ...s, address: `${id}/${n}` };
}

/** The footers of a print view, read before the frame goes. */
async function printed(options: ExportOptions) {
  let seen: ReturnType<typeof footers> = [];
  await printDeck(options, (win) => {
    seen = footers(win.document.querySelector("main")!);
    win.dispatchEvent(new Event("afterprint"));
  });
  return seen;
}

describe("page numbers and the footer (decision 181)", () => {
  afterEach(() => document.querySelectorAll("iframe").forEach((f) => f.remove()));

  test("each slide page prints n / total as the deck's counter writes it, every page of a split section included", async () => {
    // The number on paper must be the number the room saw: section a was split
    // over two pages, so b is slide 3 of 3.
    expect((await printed(deck(...sections()))).map((f) => f?.number)).toEqual([
      "1 / 3",
      "2 / 3",
      "3 / 3",
    ]);
  });

  test("a notes page and a whiteboard page are no slides: they take no number and the total leaves them out", async () => {
    const slides = sections();
    slides[1] = { ...slides[1]!, notes: ["Say this."] };
    const board: SavedStroke[] = [
      { tool: "rect", color: "primary", points: [320, 512, 3776, 3584] },
    ];
    const options = deck(...withBoardPages(slides, (id) => (id === "a" ? board : [])));
    // Slide, slide, notes, board, slide (decisions 110 and 114 fix that order).
    expect((await printed(options)).map((f) => f?.number ?? null)).toEqual([
      "1 / 3",
      "2 / 3",
      null,
      null,
      "3 / 3",
    ]);
  });

  test("the title prints in the footer only when asked for, and markup in it stays text", async () => {
    // The footer is the viewer's choice (off by default); the number is always there.
    expect(await printed(deck(slide("a", "One")))).toEqual([{ number: "1 / 1", title: null }]);
    const title = "Ledger <b>redesign</b> & plan";
    let markup = -1;
    let seen: ReturnType<typeof footers> = [];
    await printDeck({ ...deck(slide("a", "One"), slide("b", "Two")), footer: true }, (win) => {
      const main = win.document.querySelector("main")!;
      seen = footers(main);
      markup = main.querySelectorAll(".docwalk-export-title *").length;
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual([
      { number: "1 / 2", title },
      { number: "2 / 2", title },
    ]);
    expect(markup).toBe(0);
  });

  test("the cover page has no footer and still counts as slide 1; its continuation page and the rest keep theirs (decision 188)", async () => {
    // The cover shows the title whole already, so a footer there repeats it; the next
    // page still reads "2 / n" because the room's counter calls the cover slide 1.
    const cover = slide("talk", "Talk");
    cover.element.dataset["kind"] = "cover";
    const coverMore = pageOf("talk", 2, "Talk", "<p>More of the intro.</p>");
    coverMore.element.dataset["kind"] = "cover";
    const options = { ...deck(cover, coverMore, slide("a", "One")), footer: true };
    const title = "Ledger <b>redesign</b> & plan";
    const expected = [null, { number: "2 / 3", title }, { number: "3 / 3", title }];
    expect(await printed(options)).toEqual(expected);
    const { doc } = await parseExport(options);
    expect(footers(doc.querySelector("main")!)).toEqual(expected);
    // Off, the cover still prints no number: the footer is gone, not only its title.
    expect((await printed({ ...options, footer: false })).map((f) => f?.number ?? null)).toEqual([
      null,
      "2 / 3",
      "3 / 3",
    ]);
  });

  test("the footer sits in the slide's bottom padding, inside its side margins, in caption type and the slide's muted colour", async () => {
    let seen: Record<string, boolean | string> = {};
    await printDeck({ ...deck(slide("a", "One")), footer: true }, (win) => {
      const doc = win.document;
      const page = doc.querySelector(".docwalk-export-page")!.getBoundingClientRect();
      const body = doc.querySelector(".docwalk-slide-body")!.getBoundingClientRect();
      const footer = doc.querySelector(".docwalk-export-footer")!.getBoundingClientRect();
      const number = doc.querySelector(".docwalk-export-number")!;
      const probe = doc.createElement("span");
      probe.style.color = "var(--dw-color-slide-muted)";
      probe.style.fontSize = "var(--dw-type-caption-size)";
      doc.body.append(probe);
      const style = win.getComputedStyle(number);
      seen = {
        // Below everything the slide measured, so it covers no content.
        belowBody: footer.top >= body.bottom,
        onPage: footer.bottom <= page.bottom,
        margins: footer.left === body.left && footer.right === body.right,
        numberAtEnd: number.getBoundingClientRect().right === footer.right,
        color: style.color === win.getComputedStyle(probe).color,
        size: style.fontSize === win.getComputedStyle(probe).fontSize,
      };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual({
      belowBody: true,
      onPage: true,
      margins: true,
      numberAtEnd: true,
      color: true,
      size: true,
    });
  });

  test("a title longer than the line ends in an ellipsis on one line and leaves the number whole", async () => {
    let seen: Record<string, boolean | string> = {};
    const options = {
      ...deck(slide("a", "One")),
      title: "Ledger ".repeat(80).trim(),
      footer: true,
    };
    await printDeck(options, (win) => {
      const title = win.document.querySelector<HTMLElement>(".docwalk-export-title")!;
      const number = win.document.querySelector<HTMLElement>(".docwalk-export-number")!;
      // The text's own box: a wrapped title would be several lines tall, whatever the flex row does.
      const textHeight = (el: Element) => {
        const range = win.document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().height;
      };
      seen = {
        cut: title.scrollWidth > title.clientWidth,
        ellipsis: win.getComputedStyle(title).textOverflow,
        oneLine: textHeight(title) === textHeight(number),
        numberWhole: number.scrollWidth <= number.clientWidth && number.textContent === "1 / 1",
      };
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(seen).toEqual({ cut: true, ellipsis: "ellipsis", oneLine: true, numberWhole: true });
  });

  test("the HTML file prints the same numbers and footer; a PNG carries neither, since images go into other decks", async () => {
    const options = { ...deck(slide("a", "One"), slide("b", "Two")), footer: true };
    const { doc } = await parseExport(options);
    const title = "Ledger <b>redesign</b> & plan";
    expect(footers(doc.querySelector("main")!)).toEqual([
      { number: "1 / 2", title },
      { number: "2 / 2", title },
    ]);
    const inCapture: number[] = [];
    await exportPng(options, {
      save: () =>
        void inCapture.push(
          document.querySelectorAll(".docwalk-export-capture .docwalk-export-footer").length,
        ),
    });
    expect(inCapture).toEqual([0, 0]);
  });

  test("an outline built from the headings lists each section once: continued titles, the notes title and the footnotes label are no headings", async () => {
    // Chromium (headless) and Firefox build PDF bookmarks from headings; a split section must not
    // add "One · continued" for each page, nor the hidden "Footnotes" label of every slide.
    const footnotes = `<div data-footnotes class="footnotes"><h2 class="sr-only" id="footnote-label">Footnotes</h2><ol><li>A note.</li></ol></div>`;
    const continued = `<h2 class="docwalk-part-title">One<span class="docwalk-continued"> · continued</span></h2><p>More.</p>`;
    const slides = [
      pageOf("a", 1, "One", `<h2>One</h2><h3>Detail</h3><p>Text.</p>${footnotes}`),
      { ...pageOf("a", 2, "One", continued), notes: ["Say this."] },
      slide("b", "Two"),
    ];
    let headings: (string | undefined)[] = [];
    let continuedShown = "";
    await printDeck(deck(...slides), (win) => {
      headings = outlineHeadings(win.document);
      continuedShown = win.document.querySelector(".docwalk-part-title")?.textContent ?? "";
      win.dispatchEvent(new Event("afterprint"));
    });
    expect(headings).toEqual(["One", "Detail", "Two"]);
    // The page still shows its title; only the outline leaves it out.
    expect(continuedShown).toBe("One · continued");
    const { doc } = await parseExport(deck(...slides));
    expect(outlineHeadings(doc)).toEqual(["One", "Detail", "Two"]);
  });
});

/** The footer of each slide as it is captured: its texts, or null. */
async function capturedFooters(options: ExportOptions) {
  const seen: (string[] | null)[] = [];
  const files = await exportPng(options, {
    save: () => {
      const footer = document.querySelector(".docwalk-export-capture .docwalk-export-footer");
      seen.push(footer && [...footer.children].map((c) => c.textContent ?? ""));
    },
  });
  return { seen, files };
}

async function pixels(blob: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
}

/** How many pixels of a PNG differ from another in its bottom padding (64 px at 2x), and above it. */
async function changed(a: Blob, b: Blob) {
  const [one, other] = [await pixels(a), await pixels(b)];
  const count = { padding: 0, above: 0 };
  for (let i = 0; i < one.data.length; i += 4) {
    if (one.data[i] === other.data[i]) continue;
    const y = Math.floor(i / 4 / one.width);
    count[y >= one.height - 64 ? "padding" : "above"]++;
  }
  return count;
}

/** A cover, a slide and that slide's section's whiteboard. */
function talk(): ExportOptions {
  const cover = slide("talk", "Talk");
  cover.element.dataset["kind"] = "cover";
  const board: SavedStroke[] = [{ tool: "rect", color: "primary", points: [320, 512, 800, 900] }];
  return deck(...withBoardPages([cover, slide("a", "One")], (id) => (id === "a" ? board : [])));
}

describe("slide numbers on PNG images (decision 250)", () => {
  test("asked for, each image carries n / total as the print view writes it, and never the title", async () => {
    // The cover has none and still counts; a whiteboard is no slide (181, 188). "Title in footer"
    // is for paper and the HTML file.
    const { seen, files } = await capturedFooters({ ...talk(), numbers: true, footer: true });
    expect(seen).toEqual([null, ["2 / 2"], null]);
    expect(files).toHaveLength(3);
  });

  test("the number is drawn in the slide's bottom padding, so it covers no content", async () => {
    const options = deck(slide("a", "One"));
    const [plain] = await exportPng(options, { save: () => undefined });
    const [numbered] = await exportPng({ ...options, numbers: true }, { save: () => undefined });
    const { padding, above } = await changed(plain!.blob, numbered!.blob);
    expect(padding).toBeGreaterThan(50);
    expect(above).toBe(0);
  });

  test("it stands where the print view puts it, in the same type and colour", async () => {
    let seen: Record<string, boolean> = {};
    await exportPng(
      { ...deck(slide("a", "One")), numbers: true },
      {
        save: () => {
          const host = document.querySelector(".docwalk-export-capture")!;
          const body = host.querySelector(".docwalk-slide-body")!.getBoundingClientRect();
          const number = host.querySelector(".docwalk-export-number")!;
          const box = number.getBoundingClientRect();
          const probe = document.createElement("span");
          probe.style.color = "var(--dw-color-slide-muted)";
          probe.style.fontSize = "var(--dw-type-caption-size)";
          host.append(probe);
          const style = getComputedStyle(number);
          seen = {
            belowBody: box.top >= body.bottom,
            atItsEnd: box.right === body.right,
            color: style.color === getComputedStyle(probe).color,
            size: style.fontSize === getComputedStyle(probe).fontSize,
          };
        },
      },
    );
    expect(seen).toEqual({ belowBody: true, atItsEnd: true, color: true, size: true });
  });

  test("PowerPoint pictures carry none, since PowerPoint numbers its own slides (207)", async () => {
    const counts: number[] = [];
    for await (const _ of slidePictures({ ...deck(slide("a", "One")), numbers: true }))
      counts.push(document.querySelectorAll(".docwalk-export-capture footer").length);
    expect(counts).toEqual([0]);
  });
});

/** One RGBA pixel of a PNG. */
async function pixel(blob: Blob, x: number, y: number): Promise<number[]> {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  return [...ctx.getImageData(x, y, 1, 1).data];
}

/** A design token's colour as RGBA, the way a canvas paints it. */
function token(name: string): number[] {
  const ctx = new OffscreenCanvas(1, 1).getContext("2d")!;
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  ctx.fillRect(0, 0, 1, 1);
  return [...ctx.getImageData(0, 0, 1, 1).data];
}

const near = (a: number[], b: number[]) => a.every((n, i) => Math.abs(n - (b[i] ?? 0)) <= 8);
