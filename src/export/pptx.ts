import { strToU8, Zip, ZipDeflate } from "fflate";
import { isBoardAddress, sectionOf } from "../annotate/board";
import { m } from "../paraglide/messages.js";
import { slidePlaces } from "./pages";
import { slidePictures } from "./png";
import { PPTX_TYPE, picturePath, pptxParts } from "./pptxParts";
import type { ExportOptions, ExportSlide } from "./types";

interface PptxHooks {
  /** Called before each slide is rendered, with its 1-based number. */
  onSlide?: (current: number, total: number) => void;
  /** Stops the export before the next slide; the promise rejects with its reason. */
  signal?: AbortSignal;
}

/** The zip format's first date. The clock's would say when, and in which time zone, the file was made. */
const NO_DATE = new Date(1980, 0, 1);

/**
 * The heading the slide opens with, "· continued" included. A split section's
 * pages share the section's title, and a page can open with a sub-heading.
 */
function shownTitle({ title, element }: ExportSlide): string {
  const heading = element
    .querySelector(".docwalk-slide-body > :is(h1, h2, h3, h4, h5, h6):first-child")
    ?.cloneNode(true) as Element | undefined;
  for (const ref of heading?.querySelectorAll("[data-footnote-ref]") ?? []) ref.remove();
  return heading?.textContent.replace(/\s+/g, " ").trim() || title;
}

/**
 * The deck as one PowerPoint file (decision 207): a full-bleed picture per
 * slide, its title for the outline and screen readers, and its speaker notes
 * when the options carry them. Pictures go into the zip one at a time, so a
 * long deck holds one of them in memory and the rest as compressed blobs.
 */
export async function exportPptx(
  options: ExportOptions,
  { onSlide, signal }: PptxHooks = {},
): Promise<Blob> {
  const chunks: Blob[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else chunks.push(new Blob([chunk as Uint8Array<ArrayBuffer>]));
  });
  // Deflated, pictures too: a streamed entry has its size after its data, and
  // some readers can only find the end of one that is deflated.
  const add = (path: string, bytes: Uint8Array, level: 1 | 6) => {
    const entry = new ZipDeflate(path, { level });
    entry.mtime = NO_DATE;
    // fflate puts the "sizes follow the data" bit in the entry's own header and not in the zip's
    // directory; LibreOffice compares the two and refuses the file. 4 is that bit here: fflate
    // shifts `flag` by one (decision 240).
    Object.assign(entry, { flag: entry.flag | 4 });
    zip.add(entry);
    entry.push(bytes, true);
  };

  const places = slidePlaces(options.slides);
  // A split section's notes come on its last page (decision 114), and each of its slides shows
  // them, as the presenter window does on every page (79, 263). A whiteboard page is none of them.
  const notes = new Map(
    options.slides.flatMap((slide) =>
      slide.notes ? [[sectionOf(slide.address), slide.notes] as const] : [],
    ),
  );
  const slides = options.slides.map((slide, i) => ({
    title: shownTitle(slide) || (places[i] ? m.export_page_label(places[i]) : ""),
    notes: isBoardAddress(slide.address) ? [] : (notes.get(sectionOf(slide.address)) ?? []),
  }));
  for (const [path, xml] of pptxParts(options.title, slides)) add(path, strToU8(xml), 6);
  let index = 0;
  for await (const { blob } of slidePictures(options, onSlide, false, signal)) {
    add(picturePath(index++), new Uint8Array(await blob.arrayBuffer()), 1);
    signal?.throwIfAborted();
  }
  zip.end();
  if (failure) throw failure as Error;
  return new Blob(chunks, { type: PPTX_TYPE });
}
