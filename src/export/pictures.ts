import { SHOWN_PICTURE } from "../deck/controller";
import { FONT_TIMEOUT_MS } from "../deck/measure";
import { blobToDataUrl } from "./css";
import type { ExportOptions } from "./types";

/**
 * The pictures the deck shows, put into an export as `data:` URLs (decision 248): docwalk's own,
 * and remote ones the reader has loaded. Only an `<img>` that `clonePages` marked as shown is
 * read, so a picture the reader has not loaded is never asked for (rules 5 and 8). A picture stays
 * an `<img>`: an SVG is never written into the file as markup.
 */

/** How much picture data an HTML file holds, in bytes before base64. */
const FILE_LIMIT_BYTES = 25_000_000;
/** The largest picture read for a drawing of a slide, which is no larger for it: only memory counts. */
const PICTURE_LIMIT_BYTES = 100_000_000;
/** The longest one read may take, for a host that sends a little for ever. */
const READ_LIMIT_MS = 300_000;

/** Raster file signatures: the bytes, where they stand, and the type they mean. */
const RASTER: readonly (readonly [string, number, string])[] = [
  ["\u0089PNG", 0, "image/png"],
  ["\u00ff\u00d8\u00ff", 0, "image/jpeg"],
  ["GIF8", 0, "image/gif"],
  ["WEBP", 8, "image/webp"],
  ["BM", 0, "image/bmp"],
  ["\u0000\u0000\u0001\u0000", 0, "image/x-icon"],
];

/** An AVIF names itself among the four-letter brands at its start, not always as the first. */
const AVIF = /^.{4}ftyp(?:.{4})*?avi[fs]/s;

/** Why a picture is not there: "late" did not come and may next time (221); "kept-back" will not (243). */
type Lost = "late" | "kept-back";

/**
 * The response as a picture: `null` when it is not one, or is larger than `limit` bytes, in which
 * case the rest of it is not read. The bytes say what a raster picture is, and the header where
 * they do not: the deck shows the picture, so this browser draws its format (HEIC, JPEG XL). An
 * SVG has no signature; an `<img>` draws one only when it is served as SVG. `heard` runs as data
 * arrives.
 */
async function pictureIn(
  response: Response,
  limit: number,
  heard: () => void,
): Promise<Blob | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    heard();
    size += value.length;
    if (size > limit) {
      void reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Blob(chunks);
  const head = String.fromCharCode(...new Uint8Array(await bytes.slice(0, 64).arrayBuffer()));
  const served = /^\s*(image\/[\w.+-]+)\s*(?:;|$)/i
    .exec(response.headers.get("content-type") ?? "")?.[1]
    ?.toLowerCase();
  const raster = AVIF.test(head)
    ? "image/avif"
    : RASTER.find(([signature, at]) => head.startsWith(signature, at))?.[2];
  const type = served === "image/svg+xml" ? served : (raster ?? served);
  return type ? new Blob([bytes], { type }) : null;
}

/**
 * Reads a picture the deck shows. It gives up once the picture's host has sent nothing for the
 * deck's own time limit (221): a large picture on a slow line takes longer than that and still
 * comes, and one that waits its turn behind others from the host is not late. `heard` holds when
 * each host last sent something. Another host gets no cookie and no address of this page, and can
 * be read only when it allows that (CORS). The read skips the cache: the answer kept there was for
 * the deck's `<img>`, which named no origin, so a host may have left its permission out of it.
 */
async function readPicture(
  address: string,
  limit: number,
  heard: Map<string, number>,
  cancel?: AbortSignal,
): Promise<Blob | Lost> {
  let own = false;
  let watch: ReturnType<typeof setInterval> | undefined;
  const stop = new AbortController();
  const cancelled = () => stop.abort();
  cancel?.addEventListener("abort", cancelled);
  try {
    const url = new URL(address, document.baseURI);
    own = url.origin === location.origin;
    const started = performance.now();
    const hear = () => void heard.set(url.origin, performance.now());
    hear();
    watch = setInterval(() => {
      const now = performance.now();
      if (now - heard.get(url.origin)! >= FONT_TIMEOUT_MS || now - started >= READ_LIMIT_MS)
        stop.abort();
    }, 250);
    const response = await fetch(url, {
      ...(own ? {} : { credentials: "omit", cache: "reload" }),
      referrerPolicy: "no-referrer",
      signal: stop.signal,
    });
    hear();
    if (response.ok) return (await pictureIn(response, limit, hear)) ?? "kept-back";
    return own ? "late" : "kept-back";
  } catch {
    // A host that refuses the read looks like a lost connection; only running out of time differs.
    // The signal says so: WebKit's error for it is an abort like any other.
    return own || stop.signal.aborted ? "late" : "kept-back";
  } finally {
    clearInterval(watch);
    cancel?.removeEventListener("abort", cancelled);
  }
}

/**
 * The shown pictures under `page`. A `data:` picture is in the file as it is, and the app's CSP
 * lets nothing fetch it.
 */
const shownIn = (page: Element) =>
  [
    ...page.querySelectorAll<HTMLImageElement>(
      `img[${SHOWN_PICTURE}]:not([${SHOWN_PICTURE}^="data:"])`,
    ),
  ].map((img) => ({
    img,
    address: img.getAttribute(SHOWN_PICTURE) || (img.getAttribute("src") ?? ""),
  }));

/**
 * Embeds the shown pictures of one export, page by page in document order. Each address is read
 * once, and all reads start here, so a host that went away costs one wait and not one for each
 * slide. With `inFile`, the pictures themselves go into the file (HTML), a copy for each use, and
 * each copy counts: one that would take the file past its limit is left out, and the ones after it
 * are still tried. The other exports hold a drawing of each slide, so they have no such limit.
 * `signal` ends the reads that still go on.
 */
export function pictureEmbedder(
  options: Pick<ExportOptions, "slides" | "onMissing" | "onLeftOut">,
  { inFile = false, signal }: { inFile?: boolean; signal?: AbortSignal | undefined } = {},
) {
  const limit = inFile ? FILE_LIMIT_BYTES : PICTURE_LIMIT_BYTES;
  const heard = new Map<string, number>();
  const reads = new Map<string, Promise<Blob | Lost>>();
  for (const { element } of options.slides) {
    for (const { address } of shownIn(element))
      if (!reads.has(address)) reads.set(address, readPicture(address, limit, heard, signal));
  }
  let held = 0;
  return {
    /** Changes the `<img>`s under `page`: a `data:` URL, or no source and the alt text. */
    async embed(page: Element): Promise<void> {
      for (const { img, address } of shownIn(page)) {
        const picture = (await reads.get(address)) ?? "late";
        // The deck chose among a <picture>'s sources and a srcset; the file holds that one alone.
        for (const source of img.closest("picture")?.querySelectorAll("source") ?? [])
          source.remove();
        img.removeAttribute("srcset");
        if (typeof picture !== "string" && (!inFile || held + picture.size <= limit)) {
          held += picture.size;
          img.setAttribute("src", await blobToDataUrl(picture));
          // The mark stays, for the check that the copy draws it; the address stays out of the file.
          img.setAttribute(SHOWN_PICTURE, "");
        } else {
          img.removeAttribute("src");
          img.removeAttribute(SHOWN_PICTURE);
          img.classList.add("docwalk-blocked-image");
          if (picture === "late") options.onMissing?.();
          else options.onLeftOut?.();
        }
      }
    },
  };
}
