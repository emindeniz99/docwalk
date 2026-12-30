import { domToBlob } from "modern-screenshot";
import { slideFonts } from "../deck/measure";
import { inlineFonts, sameOriginRules } from "./css";
import { downloadBlob } from "./download";
import "./export.css";
import { slideFileName } from "./filename";
import { buildPage, imagesReady, isCoverPage, sameOrigin, slidePlaces } from "./pages";
import { pictureEmbedder } from "./pictures";
import type { ExportOptions, ExportSlide } from "./types";

/** A 1x1 transparent GIF: what a refused image renders as. */
const REFUSED_IMAGE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export interface PngFile {
  name: string;
  blob: Blob;
}

interface PngHooks {
  /** Called before each slide is rendered, with its 1-based number. */
  onSlide?: (current: number, total: number) => void;
  /**
   * Takes each file as it is drawn. Without it the files are downloaded, once all of them are
   * drawn: a cancelled or failed export saves none.
   */
  save?: (file: PngFile) => void | Promise<void>;
  /** Stops after the slide being drawn; the promise rejects with its reason. */
  signal?: AbortSignal;
  /** Called when every slide is drawn and the downloads start, too late to stop them. */
  onSaving?: () => void;
}

/**
 * Only an image from the app's own origin may be fetched while capturing.
 * Anything else, including the empty source of a blocked image (which would
 * resolve to the page itself), renders as a transparent pixel: an export
 * must not do what the viewer has not allowed the page to do.
 */
export async function refuseForeignImages(url: string): Promise<string | false> {
  if (url.trim() === "") return REFUSED_IMAGE;
  try {
    return sameOrigin(new URL(url, document.baseURI)) ? false : REFUSED_IMAGE;
  } catch {
    return REFUSED_IMAGE;
  }
}

/** An SVG `<use>` pointing outside the document would be fetched as text, past the image filter. */
function keepNode(node: Node): boolean {
  if (!(node instanceof SVGUseElement)) return true;
  const href = node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? "";
  return href.startsWith("#");
}

/**
 * An image that is not shown (blocked, broken, too late) gives way to its alt text in the same
 * dashed box. The browser draws that text itself, and the capture has no way to copy it.
 */
function spellOutMissing(page: HTMLElement): void {
  for (const img of page.querySelectorAll("img")) {
    if (img.hasAttribute("src") && img.naturalWidth > 0) continue;
    const words = document.createElement("span");
    words.className = "docwalk-blocked-image";
    words.textContent = img.alt;
    img.replaceWith(words);
  }
}

/**
 * Each slide as a PNG at 2x (decision 9), drawn when the caller asks for the
 * next one. Each slide is mounted off-screen at deck size, so it renders
 * exactly as on the stage, then drawn with modern-screenshot. Fonts are
 * passed in as `data:` URLs from the app's own origin, so the library never
 * reads stylesheets or fetches on its own, and the pictures the deck shows go
 * in the same way (decision 248). With `asFiles`, each image is a file of its
 * own (PNG images), with its own picture limit and, when asked, its number.
 */
export async function* slidePictures(
  options: ExportOptions,
  onSlide?: PngHooks["onSlide"],
  asFiles = false,
): AsyncGenerator<{ slide: ExportSlide; blob: Blob }> {
  const total = options.slides.length;
  const text = options.slides.map((s) => s.element.textContent ?? "").join("\n");
  const fonts = await inlineFonts(sameOriginRules(document), text, Number.POSITIVE_INFINITY);
  if (fonts.missing) options.onMissing?.();

  const host = document.createElement("div");
  host.className = "docwalk-export-capture";
  host.setAttribute("aria-hidden", "true");
  // Links in the slide stay focusable under aria-hidden; inert keeps Tab out of the hidden copy.
  host.inert = true;
  document.body.append(host);
  // An image goes into other decks and its file name keeps its place (decision 181), so it has a
  // number only when asked for (250), and never the title.
  const places = slidePlaces(options.slides);
  const pictures = pictureEmbedder(options);
  try {
    for (const [i, slide] of options.slides.entries()) {
      onSlide?.(i + 1, total);
      if (asFiles) pictures.newFile();
      await pictures.embed(slide.element);
      const footer = asFiles && options.numbers === true && !isCoverPage(slide);
      const place = places[i] ?? null;
      const page = buildPage(document, slide, place, { ...options, footer: false }, sameOrigin, {
        footer,
      });
      host.replaceChildren(page);
      await slideFonts(page);
      if (!(await imagesReady(page))) options.onMissing?.();
      spellOutMissing(page);
      const blob = await domToBlob(page, {
        type: "image/png",
        scale: 2,
        width: options.size.width,
        height: options.size.height,
        backgroundColor: null,
        font: fonts.css ? { cssText: fonts.css } : false,
        fetchFn: refuseForeignImages,
        // The library fetches each picture's bytes, and draws a blank where that fails.
        fetch: {
          placeholderImage: () => {
            options.onMissing?.();
            return REFUSED_IMAGE;
          },
        },
        filter: keepNode,
        timeout: 10_000,
      });
      yield { slide, blob };
    }
  } finally {
    host.remove();
  }
}

/** One PNG per slide, downloaded one after another as `<index>-<address-slug>.png`. */
export async function exportPng(
  options: ExportOptions,
  { onSlide, save, signal, onSaving }: PngHooks = {},
): Promise<PngFile[]> {
  const total = options.slides.length;
  const files: PngFile[] = [];
  for await (const { slide, blob } of slidePictures(options, onSlide, true)) {
    const file = { name: slideFileName(files.length + 1, total, slide.address), blob };
    files.push(file);
    await save?.(file);
    signal?.throwIfAborted();
  }
  if (save) return files;
  onSaving?.();
  for (const file of files) await downloadSequentially(file);
  return files;
}

/** Browsers drop or block downloads fired in a burst; leave a short gap between files. */
async function downloadSequentially(file: PngFile): Promise<void> {
  downloadBlob(file.blob, file.name);
  await new Promise((resolve) => setTimeout(resolve, 250));
}
