/**
 * A picture wider than the slide is scaled to the width it has where it stands,
 * with its shape kept, as GitHub does (decision 246). Before, a screenshot of
 * 2880 px made the slide say "1728 px too wide", and a PDF showed its left part.
 */
import { afterEach, describe, expect, test } from "vitest";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { buildPage, sameOrigin } from "../export/pages";
import { documentHtml } from "../render/toHtml";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { openBlockFocus } from "./focus";
import { markFocusTarget } from "./focusTargets";
import { releaseImageSizes, settled } from "./measure";
import { paginateSlide } from "./paginate";
import { flagPages } from "./pages";
import { purifyHtml } from "./purify";
import { buildSlide } from "./slides";

const SIZE = { width: 1280, height: 720 };
const urls: string[] = [];

afterEach(() => {
  for (const el of document.body.querySelectorAll("[data-test], .docwalk-focus")) el.remove();
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
});

/** A picture of `w` by `h`, which the address `WxH.svg` in a test's Markdown names. */
function picture(w: number, h: number): string {
  const url = URL.createObjectURL(
    new Blob(
      [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="teal"/></svg>`,
      ],
      { type: "image/svg+xml" },
    ),
  );
  urls.push(url);
  return url;
}

/** The sanitizers keep no `blob:` address, so each picture gets its own after them. */
function load(root: ParentNode): void {
  for (const img of root.querySelectorAll("img")) {
    const size = /(\d+)x(\d+)\.svg/.exec(img.getAttribute("src") ?? "");
    if (size) img.src = picture(Number(size[1]), Number(size[2]));
  }
}

function frame(child: Node): void {
  const el = document.createElement("div");
  el.dataset["test"] = "";
  Object.assign(el.style, { width: `${SIZE.width}px`, height: `${SIZE.height}px` });
  el.append(child);
  document.body.append(el);
}

/** The slide's pages as the deck makes them, laid out at the slide's size. */
async function pagesOf(markdown: string): Promise<HTMLElement[]> {
  const section = buildSlide(sectionize(parseMarkdown(markdown)).sections[0]!);
  load(section);
  frame(section);
  await settled(section);
  const pages = paginateSlide(section, { size: SIZE });
  section.parentElement!.remove();
  for (const page of pages) frame(page);
  flagPages(pages, SIZE);
  releaseImageSizes(pages);
  await Promise.all(pages.flatMap((p) => [...p.querySelectorAll("img")].map((i) => i.decode())));
  return pages;
}

const bodyOf = (page: HTMLElement) => page.querySelector<HTMLElement>(".docwalk-slide-body")!;
const note = (page: HTMLElement) => {
  const el = page.querySelector<HTMLElement>(".docwalk-overflow")!;
  return el.hidden ? "" : el.textContent;
};
const sizes = (root: ParentNode) =>
  [...root.querySelectorAll("img")].map((img) => [
    Math.round(img.getBoundingClientRect().width),
    Math.round(img.getBoundingClientRect().height),
  ]);
const slide = async (markdown: string) => {
  const [page, ...rest] = await pagesOf(`## P\n\n${markdown}\n`);
  expect(rest).toEqual([]);
  return { page: page!, body: bodyOf(page!), note: note(page!), sizes: sizes(page!) };
};

describe("a picture on a slide", () => {
  test("wider than the slide is scaled to its width, with no note", async () => {
    const shown = await slide("![s](2880x300.svg)");
    const width = shown.body.clientWidth;
    expect(shown.sizes).toEqual([[width, Math.round((width * 300) / 2880)]]);
    expect(shown.note).toBe("");
    expect(shown.body.scrollWidth).toBe(width);
  });

  test("that fits keeps its size", async () => {
    expect((await slide("![s](200x100.svg)")).sizes).toEqual([[200, 100]]);
  });

  test("still taller than the slide at its width keeps the note, and is not shrunk by height", async () => {
    const [page] = (await pagesOf("## P\n\n![s](2880x2000.svg)\n")).slice(-1);
    const [[width, height]] = sizes(page!) as [[number, number]];
    expect(width).toBe(bodyOf(page!).clientWidth);
    expect(height).toBe(Math.round((width * 2000) / 2880));
    expect(note(page!)).toMatch(/too tall/);
    expect(note(page!)).not.toMatch(/too wide/);
  });

  test.each([
    ["width and height", '<img src="2880x600.svg" width="2880" height="600">', 1152, 240],
    ["a shape of its own", '<img src="200x100.svg" width="2000" height="2000">', 1152, 1152],
    ["width and height that fit", '<img src="200x100.svg" width="300" height="300">', 300, 300],
    ["only a height", '<img src="2880x600.svg" height="300">', 1152, 240],
    ["only a height that fits", '<img src="200x100.svg" height="50">', 100, 50],
    ["only a height, enlarged", '<img src="200x100.svg" height="200">', 400, 200],
    ["only a width", '<img src="2880x300.svg" width="3000">', 1152, 120],
    ["only a width that fits", '<img src="200x100.svg" width="100">', 100, 50],
    ["a height of nothing", '<img src="200x100.svg" width="100" height="0">', 100, 0],
  ])("with %s in raw HTML keeps that shape", async (_, html, width, height) => {
    const pages = await pagesOf(`## P\n\n${html}\n`);
    expect(bodyOf(pages[0]!).clientWidth).toBe(1152);
    expect(sizes(pages.at(-1)!)).toEqual([[width, height]]);
  });

  test.each([
    ["a list", "- item ![s](2880x300.svg)"],
    ["a quote", "> ![s](2880x300.svg)"],
    ["a link", "[![s](2880x300.svg)](https://example.invalid/)"],
    ["a centred paragraph", '<p align="center"><img src="2880x300.svg"></p>'],
    ["a picture element", '<picture><img src="2880x300.svg"></picture>'],
  ])("in %s takes the width it has there", async (_, markdown) => {
    const shown = await slide(markdown);
    const img = shown.page.querySelector("img")!;
    const box = img.closest("li, blockquote, p")!.getBoundingClientRect();
    const [[width, height]] = shown.sizes as [[number, number]];
    expect(width).toBeLessThanOrEqual(Math.round(box.width));
    expect(width).toBeGreaterThan(box.width - 100);
    expect(height).toBe(Math.round((width * 300) / 2880));
    expect(shown.note).toBe("");
  });

  test.each([
    ["one column", "| A |\n| - |\n| ![s](2880x300.svg) |"],
    ["two pictures", "| A | B |\n| - | - |\n| ![s](2880x300.svg) | ![t](2880x300.svg) |"],
    ["a column of words", `| A | B |\n| - | - |\n| ![s](2880x300.svg) | ${"word ".repeat(30)} |`],
  ])("in a table with %s shrinks with its cell", async (_, markdown) => {
    const shown = await slide(markdown);
    const table = shown.page.querySelector("table")!;
    expect(table.getBoundingClientRect().width).toBeLessThanOrEqual(shown.body.clientWidth);
    for (const [width, height] of shown.sizes) {
      expect(width).toBeGreaterThan(150);
      expect(height).toBe(Math.round((width! * 300) / 2880));
    }
    expect(shown.note).toBe("");
  });

  test.each([
    ["from Markdown", "![i](64x64.svg)", [64, 64]],
    ["with a width", '<img src="256x256.svg" width="64">', [64, 64]],
    ["with a height", '<img src="256x256.svg" height="64">', [64, 64]],
    ["as wide as a badge", "![i](120x20.svg)", [120, 20]],
  ])("in a table cell, a small one %s keeps its size", async (_, image, size) => {
    const words = "word ".repeat(80);
    const shown = await slide(`| A | B |\n| - | - |\n| ${image} | ${words} |`);
    expect(shown.sizes).toEqual([size]);
  });

  // Copies for pagination are measured before they load the picture again (Firefox).
  test("is measured at its shown size in copies that load it again", async () => {
    const png = await new Promise<Blob>((resolve) => {
      const canvas = document.createElement("canvas");
      canvas.width = 2880;
      canvas.height = 600;
      canvas.toBlob((blob) => resolve(blob!), "image/png");
    });
    const section = buildSlide(
      sectionize(parseMarkdown("## P\n\n![s](2880x600.svg)\n\nOne.\n\nTwo.\n\nThree.\n"))
        .sections[0]!,
    );
    const img = section.querySelector("img")!;
    img.src = URL.createObjectURL(png);
    urls.push(img.src);
    frame(section);
    await settled(section);
    const cloneNode = Node.prototype.cloneNode;
    Node.prototype.cloneNode = function (this: Node, deep?: boolean) {
      const copy = cloneNode.call(this, deep);
      if (copy instanceof Element) {
        for (const each of copy.querySelectorAll("img")) {
          each.src = URL.createObjectURL(png);
          urls.push(each.src);
        }
      }
      return copy;
    };
    let pages: HTMLElement[];
    try {
      pages = paginateSlide(section, { size: SIZE });
    } finally {
      Node.prototype.cloneNode = cloneNode;
    }
    // 1152 by 240 leaves room for the three lines under it; at 600 px high it would not.
    expect(pages).toHaveLength(1);
    section.parentElement!.remove();
    for (const page of pages) frame(page);
    flagPages(pages, SIZE);
    releaseImageSizes(pages);
    expect(pages.map(note)).toEqual([""]);
    expect([...pages[0]!.querySelectorAll("img")].map((i) => i.getAttribute("width"))).toEqual([
      null,
    ]);
  });

  test("shows its original in the full-screen view", async () => {
    const shown = await slide("![s](2880x300.svg)");
    const img = shown.page.querySelector("img")!;
    markFocusTarget(img);
    openBlockFocus(img);
    const copy = document.querySelector<HTMLImageElement>(".docwalk-focus img")!;
    await copy.decode();
    expect(copy.style.maxWidth).toBe("");
    expect(copy.offsetWidth).toBe(2880);
  });

  test("is inside its page in the print view and the slide images, which copy the CSS", async () => {
    const [page] = await pagesOf('## P\n\n<img src="2880x600.svg" width="2880" height="600">\n');
    // An export keeps a `data:` picture; the sanitizer takes a `blob:` one out.
    const img = page!.querySelector("img")!;
    img.src = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="2880" height="600"/>',
    )}`;
    await img.decode();
    const built = buildPage(
      document,
      { element: page!.cloneNode(true) as HTMLElement, title: "P", address: "p/1" },
      { current: 1, total: 1 },
      { title: "T", slides: [], size: SIZE },
      sameOrigin,
    );
    built.dataset["test"] = "";
    document.body.append(built);
    await built.querySelector("img")!.decode();
    expect(built.querySelector("img")!.getAttribute("src")).toMatch(/^data:/);
    expect(sizes(built)).toEqual([[1152, 240]]);
  });
});

async function view(markdown: string): Promise<HTMLElement> {
  const article = document.createElement("article");
  article.className = "docwalk-document";
  article.dataset["test"] = "";
  Object.assign(article.style, { width: "600px", padding: "0" });
  article.append(purifyHtml(documentHtml(parseMarkdown(markdown))));
  document.body.append(article);
  load(article);
  await Promise.all([...article.querySelectorAll("img")].map((img) => img.decode()));
  return article;
}

describe("a picture in the document view", () => {
  test.each([
    ["on its own", "![s](2880x300.svg)", 600, 63],
    ["with width and height", '<img src="200x100.svg" width="1200" height="1200">', 600, 600],
    ["with only a height", '<img src="2880x600.svg" height="300">', 600, 125],
  ])("%s is scaled to the column and keeps its shape", async (_, markdown, width, height) => {
    const article = await view(markdown);
    await expect.poll(() => sizes(article)).toEqual([[width, height]]);
  });

  test("in a table is scaled to its cell, and a small one there keeps its size", async () => {
    const article = await view(
      `| A | B | C |\n| - | - | - |\n| ![s](2880x300.svg) | ![i](64x64.svg) | ${"word ".repeat(40)} |`,
    );
    await expect.poll(() => sizes(article)[1]).toEqual([64, 64]);
    const [width] = sizes(article)[0]!;
    expect(width).toBeLessThan(600);
  });
});
