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

/** How much picture data one file holds, in bytes before base64. */
const FILE_LIMIT_BYTES = 25_000_000;

/** Raster file signatures: the bytes, where they stand, and the type they mean. */
const RASTER: readonly (readonly [string, number, string])[] = [
  ["\u0089PNG", 0, "image/png"],
  ["\u00ff\u00d8\u00ff", 0, "image/jpeg"],
  ["GIF8", 0, "image/gif"],
  ["WEBP", 8, "image/webp"],
  ["ftypavif", 4, "image/avif"],
  ["ftypavis", 4, "image/avif"],
  ["BM", 0, "image/bmp"],
  ["\u0000\u0000\u0001\u0000", 0, "image/x-icon"],
];

/** Why a picture is not there: "late" did not come and may next time (221); "kept-back" will not (243). */
type Lost = "late" | "kept-back";

/**
 * The response as a picture: `null` when it is not one, or is larger than a whole file may hold,
 * in which case the rest of it is not read. The bytes say what a raster picture is. An SVG has no
 * signature; an `<img>` draws one only when it is served as SVG, so the header says that.
 */
async function pictureIn(response: Response): Promise<Blob | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > FILE_LIMIT_BYTES) {
      void reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Blob(chunks);
  const head = String.fromCharCode(...new Uint8Array(await bytes.slice(0, 12).arrayBuffer()));
  const type = /^\s*image\/svg\+xml\s*(?:;|$)/i.test(response.headers.get("content-type") ?? "")
    ? "image/svg+xml"
    : RASTER.find(([signature, at]) => head.startsWith(signature, at))?.[2];
  return type ? new Blob([bytes], { type }) : null;
}

/**
 * Reads a picture the deck shows, within the deck's own time limit (221). Another host gets no
 * cookie and no address of this page, and can be read only when it allows that (CORS). The read
 * skips the cache: the answer kept there was for the deck's `<img>`, which named no origin, so a
 * host may have left its permission out of it.
 */
async function readPicture(address: string): Promise<Blob | Lost> {
  let own = false;
  const signal = AbortSignal.timeout(FONT_TIMEOUT_MS);
  try {
    const url = new URL(address, document.baseURI);
    own = url.origin === location.origin;
    const response = await fetch(url, {
      ...(own ? {} : { credentials: "omit", cache: "reload" }),
      referrerPolicy: "no-referrer",
      signal,
    });
    if (response.ok) return (await pictureIn(response)) ?? "kept-back";
    return own ? "late" : "kept-back";
  } catch {
    // A host that refuses the read looks like a lost connection; only running out of time differs.
    // The signal says so: WebKit's error for it is an abort like any other.
    return own || signal.aborted ? "late" : "kept-back";
  }
}

/**
 * Embeds the shown pictures of one export, page by page in document order. Each address is read
 * once. A picture that would take the file past its limit is left out, and the ones after it are
 * still tried. With `everyUse`, the file holds a copy for each use (HTML), and each one counts.
 */
export function pictureEmbedder(
  options: Pick<ExportOptions, "onMissing" | "onLeftOut">,
  { everyUse = false }: { everyUse?: boolean } = {},
) {
  const reads = new Map<string, Promise<Blob | Lost>>();
  const counted = new Set<string>();
  let held = 0;
  return {
    /** What follows goes into another file, which has the whole limit. */
    newFile(): void {
      counted.clear();
      held = 0;
    },
    /** Changes the `<img>`s under `page`: a `data:` URL, or no source and the alt text. */
    async embed(page: Element): Promise<void> {
      // A `data:` picture is in the file as it is, and the app's CSP lets nothing fetch it.
      const shown = [
        ...page.querySelectorAll<HTMLImageElement>(
          `img[${SHOWN_PICTURE}]:not([${SHOWN_PICTURE}^="data:"])`,
        ),
      ].map((img) => {
        const address = img.getAttribute(SHOWN_PICTURE) || (img.getAttribute("src") ?? "");
        const read = reads.get(address) ?? readPicture(address);
        reads.set(address, read);
        return { img, address, read };
      });
      for (const { img, address, read } of shown) {
        const picture = await read;
        // The deck chose among a <picture>'s sources and a srcset; the file holds that one alone.
        for (const source of img.closest("picture")?.querySelectorAll("source") ?? [])
          source.remove();
        img.removeAttribute("srcset");
        const again = !everyUse && counted.has(address);
        if (typeof picture !== "string" && (again || held + picture.size <= FILE_LIMIT_BYTES)) {
          if (!again) held += picture.size;
          counted.add(address);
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
