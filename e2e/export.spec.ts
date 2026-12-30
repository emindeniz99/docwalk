import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { docLink, ready, SHORT_DOC } from "./helpers";

/**
 * Exports (decision 9) from the real deck. The exporters are unit-tested on
 * hand-made slides; only here do they receive the pages the app actually
 * rendered and paginated, through the menu in the header.
 */

async function exportAs(page: Page, item: string) {
  const trigger = page.getByRole("button", { name: "Export" });
  // The menu loads lazily; until then a disabled stand-in holds its place.
  await expect(trigger).toBeEnabled();
  await trigger.click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** The text of each slide part of a downloaded .pptx, in order, and of its notes parts. */
async function pptxText(path: string) {
  const files = unzipSync(await readFile(path));
  const text = (name: string) =>
    [...strFromU8(files[name]!).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]!).join("|");
  const parts = (folder: string) =>
    Object.keys(files).filter((name) => new RegExp(`^ppt/${folder}/[^/]+\\.xml$`).test(name));
  return {
    slides: parts("slides").map(text),
    notes: parts("notesSlides").map(text),
    pictures: Object.keys(files).filter((name) => name.endsWith(".png")).length,
  };
}

test("HTML export downloads one file with the slides' titles and no script", async ({ page }) => {
  // The file is opened offline by people who never saw docwalk: it must be
  // the document's own slides, and inert (no script survives the sanitizer).
  await ready(page);
  const download = page.waitForEvent("download");
  await exportAs(page, "Download HTML");
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.html$/);
  const html = await readFile(await file.path(), "utf8");
  expect(html).not.toMatch(/<script/i);
  for (const title of ["Ledgerline: payment ledger redesign", "Summary", "Rollout", "Security"]) {
    expect(html).toContain(title);
  }
  // One export page per paginated slide, continuation pages included. The
  // outline counts sections, so an export of the unsplit sections would pass it.
  const counter = await page.locator(".docwalk-preview-head strong").textContent();
  const slides = Number(/\/\s*(\d+)/.exec(counter ?? "")?.[1]);
  expect(slides).toBeGreaterThan(await page.locator(".docwalk-outline-item").count());
  expect((html.match(/class="docwalk-export-page"/g) ?? []).length).toBe(slides);
});

test("PNG export downloads real PNG images of the slides", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);
  const download = page.waitForEvent("download");
  await exportAs(page, "Download PNG images");
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.png$/);
  const bytes = await readFile(await file.path());
  // The PNG signature: a browser that failed to encode would hand over an empty or text blob.
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

/** Pixels that are not white in the bottom padding of a PNG's end corner, where the number goes. */
async function inkAtTheEnd(page: Page, png: Buffer) {
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(bitmap.width - 400, bitmap.height - 64, 272, 64);
    return data.filter((value, i) => i % 4 === 0 && value < 200).length;
  }, png.toString("base64"));
}

test("PNG images carry the slide number only once the reader asks for it (decision 250)", async ({
  page,
}) => {
  await ready(page, docLink("## One\n\nAlpha.\n"));
  const png = async () => {
    const download = page.waitForEvent("download");
    await exportAs(page, "Download PNG images");
    return readFile(await (await download).path());
  };
  expect(await inkAtTheEnd(page, await png())).toBe(0);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Slide numbers on PNG images" }).click();
  await page.keyboard.press("Escape");
  expect(await inkAtTheEnd(page, await png())).toBeGreaterThan(20);
});

test("Cancel stops the PNG export after the slide being drawn and saves no image", async ({
  page,
}) => {
  // The first slide waits for its picture, which holds the export still while Cancel is pressed.
  await page.route("**/chart.png", async (route) => {
    if (route.request().resourceType() !== "image") return new Promise<void>(() => undefined);
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"></svg>',
    });
  });
  let downloads = 0;
  page.on("download", () => downloads++);
  await ready(page, docLink("## One\n\n![Chart](/chart.png)\n\n## Two\n\nB.\n"));
  await exportAs(page, "Download PNG images");
  const status = page.locator(".docwalk-export-status");
  await expect(status).toHaveText("Rendering slide 1 of 2…");
  await page.getByRole("button", { name: "Cancel export" }).click();
  await expect(status).toHaveText("Export cancelled.", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Cancel export" })).toHaveCount(0);
  expect(downloads).toBe(0);
});

test("print fills a hidden print frame with every slide and opens the print dialog once", async ({
  page,
}) => {
  // A real print dialog would block the test; the stub counts calls in every frame.
  await page.addInitScript(() => {
    window.print = () => {
      const top = window.top as Window & { docwalkPrintCalls?: number };
      top.docwalkPrintCalls = (top.docwalkPrintCalls ?? 0) + 1;
    };
  });
  await ready(page, docLink(SHORT_DOC));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);
  await exportAs(page, "Print or save as PDF");

  await expect
    .poll(() =>
      page.evaluate(() => (window as Window & { docwalkPrintCalls?: number }).docwalkPrintCalls),
    )
    .toBe(1);
  const frame = page.locator("iframe[data-docwalk-print]");
  await expect(frame).toHaveCount(1);
  // Hidden from assistive technology and focus while it waits for the dialog.
  await expect(frame).toHaveAttribute("aria-hidden", "true");
  const pages = page.frameLocator("iframe[data-docwalk-print]").locator(".docwalk-export-page");
  await expect(pages).toHaveCount(3);
  await expect(pages.first()).toContainText("Round trip");
});

test("print with speaker notes puts each note in the print frame; plain print and HTML carry none", async ({
  page,
}) => {
  // Notes are the HTML comments GitHub hides (decision 79). They reach paper only
  // through the item that asks for them; the plain print and the file stay clean.
  await page.addInitScript(() => {
    window.print = () => {
      const top = window.top as Window & { docwalkPrintCalls?: number };
      top.docwalkPrintCalls = (top.docwalkPrintCalls ?? 0) + 1;
    };
  });
  await ready(page, docLink("# A\n\n<!-- Say hello -->\n\n# B\n"));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(2);
  const notes = page.frameLocator("iframe[data-docwalk-print]").locator(".docwalk-export-notes");

  await exportAs(page, "Print with speaker notes");
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText("Say hello");

  // A new print replaces the frame; this one asks for no notes.
  await exportAs(page, "Print or save as PDF");
  await expect(page.locator("iframe[data-docwalk-print]")).toHaveCount(1);
  await expect(
    page.frameLocator("iframe[data-docwalk-print]").locator(".docwalk-export-page"),
  ).toHaveCount(2);
  await expect(notes).toHaveCount(0);

  const download = page.waitForEvent("download");
  await exportAs(page, "Download HTML");
  const html = await readFile(await (await download).path(), "utf8");
  expect(html).not.toContain("Say hello");
  expect(html).not.toContain(`class="docwalk-export-notes"`);
});

test("print with speaker notes prints the chosen sections' notes only (decisions 100, 107, 114)", async ({
  page,
}) => {
  // The comment above the first heading belongs to the cover, and `?sections=` drops sections
  // without moving their notes to the next section that stays.
  await page.addInitScript(() => {
    window.print = () => {};
    localStorage.setItem(
      "docwalk.draft",
      JSON.stringify({
        markdown: "<!-- COVER NOTE of A -->\n\n# A\n\nalpha\n\n# B\n\nbeta\n\n<!-- B NOTE -->\n",
        source: { kind: "paste" },
      }),
    );
  });
  await ready(page, "/?sections=b");
  await expect(page.locator(".docwalk-sections-trigger")).toContainText("1 of 2");
  const notes = page.frameLocator("iframe[data-docwalk-print]").locator(".docwalk-export-notes");

  await exportAs(page, "Print with speaker notes");
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText("B NOTE");
  await expect(notes).not.toContainText("COVER NOTE");

  // Only the cover chosen: its own note, and none of B's.
  await page.goto("/?sections=a");
  await expect(page.locator(".docwalk-sections-trigger")).toContainText("1 of 2");
  await exportAs(page, "Print with speaker notes");
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText("COVER NOTE of A");
  await expect(notes).not.toContainText("B NOTE");
});

test("a whiteboard with marks prints as one more page after its section, and not without Include marks (decision 110)", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await ready(page, "/#summary/1");
  await page.locator(".reveal").focus();
  await page.keyboard.press("w");
  await expect(page.locator(".docwalk-annotate[data-board]")).toHaveCount(1);
  const overlay = await page.locator(".docwalk-annotate").boundingBox();
  if (!overlay) throw new Error("annotation overlay missing");
  await page.mouse.move(overlay.x + overlay.width * 0.3, overlay.y + overlay.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(overlay.x + overlay.width * 0.7, overlay.y + overlay.height * 0.7, {
    steps: 10,
  });
  await page.mouse.up();
  await expect(page.locator(".docwalk-annotate-draw[data-active='true'] > *")).toHaveCount(1);

  const frame = page.frameLocator("iframe[data-docwalk-print]");
  const boards = frame.locator(".docwalk-export-board");
  await exportAs(page, "Print or save as PDF");
  await expect(boards).toHaveCount(1);
  await expect(boards).toHaveAttribute("aria-label", "Whiteboard: Summary");
  // Right after the last page of its section, and drawn over, not on, the page.
  const pages = frame.locator("main > .docwalk-export-page");
  const index = await pages.evaluateAll((all) =>
    all.findIndex((p) => p.querySelector(".docwalk-export-board") !== null),
  );
  const before = pages.nth(index - 1);
  await expect(before).toContainText("Summary");
  await expect(before.locator(".docwalk-export-board")).toHaveCount(0);
  await expect(pages.nth(index).locator("svg.docwalk-export-marks > *")).toHaveCount(1);

  // "Include marks" off leaves the board out with the slide marks.
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Include marks" }).click();
  await page.getByRole("menuitem", { name: "Print or save as PDF" }).click();
  await expect(page.locator("iframe[data-docwalk-print]")).toHaveCount(1);
  await expect(boards).toHaveCount(0);
});

test("PowerPoint export downloads one .pptx with a picture and a title per slide; only its own item adds the notes (decision 207)", async ({
  page,
}) => {
  // Teams paste these slides into their company's deck. The Markdown is the real path to a
  // hostile character: `&#1;` in a note would make PowerPoint refuse the file.
  await ready(page, docLink("# A\n\n<!-- Say \u0001<hello> & go -->\n\n# B <i>x</i>\n"));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(2);

  let download = page.waitForEvent("download");
  await exportAs(page, "Download PowerPoint");
  let file = await download;
  expect(file.suggestedFilename()).toBe("a.pptx");
  expect(await pptxText(await file.path())).toEqual({
    slides: ["A", "B x"],
    notes: [],
    pictures: 2,
  });

  download = page.waitForEvent("download");
  await exportAs(page, "Download PowerPoint with speaker notes");
  file = await download;
  expect(await pptxText(await file.path())).toEqual({
    slides: ["A", "B x"],
    notes: ["Say &lt;hello&gt; &amp; go"],
    pictures: 2,
  });
});

test("the palette downloads the PowerPoint file too, with the chosen sections only (decisions 100, 207)", async ({
  page,
}) => {
  await ready(page, withQuery("sections=b", "# A\n\n<!-- note -->\n\n# B\n\nbeta\n"));
  await expect(page.locator(".docwalk-sections-trigger")).toContainText("1 of 2");
  await expect(page.getByRole("button", { name: "Export" })).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("searchbox").fill("powerpoint");
  // The chosen section has no notes, so there is no second command to choose from.
  await expect(page.getByRole("menuitem", { name: /PowerPoint/ })).toHaveCount(1);
  const download = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  expect(await pptxText(await (await download).path())).toEqual({
    slides: ["B"],
    notes: [],
    pictures: 1,
  });
});

/** A section long enough to split over several pages on every engine. */
const LONG = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the long section.`).join(
  "\n\n",
);

/** `docLink(markdown)` with a query in front of its `#doc=` fragment. */
const withQuery = (query: string, markdown: string) => `/?${query}${docLink(markdown).slice(1)}`;

test("printed pages are numbered as the deck counts its slides: the chosen sections only, every page of a split one (decisions 100, 181)", async ({
  page,
}) => {
  // "Slide 7" on paper must be slide 7 in the room: the numbers follow the deck's counter.
  await page.addInitScript(() => {
    window.print = () => {};
  });
  const markdown = `# Deck\n\nIntro.\n\n## Alpha\n\nA.\n\n## Bravo\n\n${LONG}\n\n## Charlie\n\nC.\n`;
  await ready(page, withQuery("sections=bravo,charlie", markdown));
  const counter = await page.locator(".docwalk-preview-head strong").textContent();
  const total = Number(/\/\s*(\d+)/.exec(counter ?? "")?.[1]);
  // Bravo needs two pages at least, and Charlie one.
  expect(total).toBeGreaterThanOrEqual(3);

  await exportAs(page, "Print or save as PDF");
  const pages = page
    .frameLocator("iframe[data-docwalk-print]")
    .locator("main > .docwalk-export-page");
  await expect(pages).toHaveCount(total);
  await expect(pages.locator(".docwalk-export-number")).toHaveText(
    Array.from({ length: total }, (_, i) => `${i + 1} / ${total}`),
  );
  // Number 1 is Bravo's first page, not the cover, and a continuation page has a number of its own.
  await expect(pages.first()).toContainText("Bravo");
  await expect(pages.first()).not.toContainText("Intro.");
  await expect(pages.nth(1)).toContainText("continued");
  await expect(pages.last()).toContainText("Charlie");
});

test("Title in footer prints the document title on each slide page but the cover, as text even when it reads like markup (decisions 181, 188)", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  // The backslash makes the tag text in Markdown, so the title holds it literally.
  const markdown =
    '# Ledger \\<img src=x onerror="window.pwned=1"> & co\n\n## A\n\nA.\n\n## B\n\nB.\n';
  await ready(page, docLink(markdown));
  const title = 'Ledger <img src=x onerror="window.pwned=1"> & co';
  const frame = page.frameLocator("iframe[data-docwalk-print]");
  const pages = frame.locator("main > .docwalk-export-page");

  // Off by default: the number alone. The cover shows the title whole and carries no
  // footer, yet it is slide 1, as in the room, so the next page is 2.
  await exportAs(page, "Print or save as PDF");
  await expect(pages).toHaveCount(3);
  await expect(pages.first()).toContainText("Ledger");
  await expect(pages.first().locator(".docwalk-export-footer")).toHaveCount(0);
  await expect(frame.locator(".docwalk-export-number")).toHaveText(["2 / 3", "3 / 3"]);
  await expect(frame.locator(".docwalk-export-title")).toHaveCount(0);

  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Title in footer" }).click();
  await page.getByRole("menuitem", { name: "Print or save as PDF" }).click();
  await expect(frame.locator(".docwalk-export-title")).toHaveText([title, title]);
  await expect(pages.first().locator(".docwalk-export-footer")).toHaveCount(0);
  await expect(frame.locator(".docwalk-export-footer img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { pwned?: number }).pwned)).toBeUndefined();

  // The choice is this browser's (rule 1): a reload keeps it, and neither the link
  // nor the document carries it.
  await page.reload();
  await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slides/, { timeout: 30_000 });
  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /^Title in footer/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByRole("menuitem", { name: "Print or save as PDF" }).click();
  await expect(frame.locator(".docwalk-export-title")).toHaveText([title, title]);
  expect(await page.evaluate(() => localStorage.getItem("docwalk.exportTitleFooter"))).toBe("true");
  expect(page.url()).toBe(new URL(docLink(markdown), page.url()).href);
});

interface Bookmark {
  title: string;
  children: Bookmark[];
}

/** The object number a PDF dictionary names under `key` (`/Key N 0 R`). */
const pdfRef = (body: string, key: string) => new RegExp(`/${key} (\\d+) 0 R`).exec(body)?.[1];

/** A bookmark's `/Title`: a literal `(…)` string, or UTF-16 in hex for anything beyond ASCII. */
function pdfTitle(body: string): string {
  const hex = /\/Title <FEFF([0-9A-F]*)>/i.exec(body)?.[1];
  if (hex !== undefined) return Buffer.from(hex, "hex").swap16().toString("utf16le");
  return (/\/Title \(((?:\\.|[^\\)])*)\)/.exec(body)?.[1] ?? "").replace(/\\([\\()])/g, "$1");
}

/**
 * The outline (bookmarks) of a PDF that Chromium's Skia writer made: PDF 1.4,
 * no object streams, so every dictionary reads as plain text between
 * `N 0 obj` and `endobj`.
 */
function pdfOutline(pdf: Buffer): Bookmark[] {
  const objects = new Map<string, string>();
  for (const match of pdf
    .toString("latin1")
    .matchAll(/(\d+) 0 obj\s*<<((?:(?!endobj)[\s\S])*?)>>\s*endobj/g)) {
    objects.set(match[1] ?? "", match[2] ?? "");
  }
  const list = (first: string | undefined): Bookmark[] => {
    const items: Bookmark[] = [];
    for (let id = first; id; id = pdfRef(objects.get(id) ?? "", "Next")) {
      const body = objects.get(id) ?? "";
      items.push({ title: pdfTitle(body), children: list(pdfRef(body, "First")) });
    }
    return items;
  };
  const catalog = [...objects.values()].find((body) => body.includes("/Type /Catalog")) ?? "";
  const root = pdfRef(catalog, "Outlines");
  return root ? list(pdfRef(objects.get(root) ?? "", "First")) : [];
}

test("the HTML file printed with an outline gives one bookmark per chosen section, its sub-headings under it (decision 181)", async ({
  page,
  context,
  browserName,
}) => {
  // Chrome's print dialog writes no outline; headless Chromium does from the headings, and
  // Playwright's page.pdf is that path. A split section, a part after a thematic break and a
  // footnote must not add "Bravo · continued", "Charlie · continued" or "Footnotes".
  test.skip(
    browserName !== "chromium",
    "page.pdf, Chromium's headless printing, is Chromium's only",
  );
  const markdown = [
    "# Deck\n\nIntro.",
    "## Alpha\n\nLeft out.",
    "## Bravo\n\nBravo has a footnote.[^1]\n\n### Detail",
    LONG,
    "## Charlie\n\nC.\n\n---\n\nAfter the break.",
    "[^1]: The footnote.\n",
  ].join("\n\n");
  // The part after the thematic break is a section of its own (`charlie-part-2`: the heading counts as part 1).
  await ready(page, withQuery("sections=deck,bravo,charlie,charlie-part-2", markdown));
  await expect(page.locator(".docwalk-sections-trigger")).toContainText("4 of 5");
  const download = page.waitForEvent("download");
  await exportAs(page, "Download HTML");
  // Saved under its own name: a download's temporary file has no extension, and Chromium
  // opens a file:// URL without one as text.
  const file = test.info().outputPath("deck.html");
  await (await download).saveAs(file);

  const printer = await context.newPage();
  await printer.goto(pathToFileURL(file).href);
  const pdf = await printer.pdf({ outline: true, tagged: true, preferCSSPageSize: true });
  expect(pdfOutline(pdf)).toEqual([
    {
      title: "Deck",
      children: [
        { title: "Bravo", children: [{ title: "Detail", children: [] }] },
        { title: "Charlie", children: [] },
      ],
    },
  ]);
});
