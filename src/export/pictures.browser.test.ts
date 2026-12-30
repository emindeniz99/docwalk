import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import "./export.css";
import { SHOWN_PICTURE } from "../deck/controller";
import { exportHtml } from "./html";
import { pictureEmbedder } from "./pictures";
import { exportPng } from "./png";
import type { ExportOptions, ExportSlide } from "./types";

/**
 * Pictures inside the exported files (decision 248). A file goes to people who never saw the deck,
 * so it holds what the deck showed. It reads only a picture the deck shows: asking for one the
 * reader has blocked would tell its host about them (rules 5 and 8).
 */

const SIZE = { width: 1280, height: 720 };
const REMOTE = "https://pictures.example";

/** A slide whose `<img>`s are marked as `clonePages` marks the ones the deck shows. */
function slide(id: string, body: string): ExportSlide {
  const template = document.createElement("template");
  template.innerHTML = `
    <section data-docwalk-id="${id}" data-page="1">
      <div class="docwalk-slide"><div class="docwalk-slide-body">${body}</div></div>
    </section>`;
  return {
    address: `${id}/1`,
    title: id,
    element: template.content.firstElementChild as HTMLElement,
  };
}

const shown = (address: string, alt: string) =>
  `<img src="${address}" alt="${alt}" ${SHOWN_PICTURE}="${new URL(address, location.href).href}">`;

/** What the export said the file lacks, one entry per call. */
function deck(...slides: ExportSlide[]) {
  const said: string[] = [];
  const options: ExportOptions = {
    title: "T",
    slides,
    size: SIZE,
    onMissing: () => said.push("missing"),
    onLeftOut: () => said.push("left out"),
  };
  return { options, said };
}

type Answer = (init?: RequestInit) => Response | Promise<Response>;

/** Answers the picture addresses in `pictures`; every other request is the browser's. */
function serve(pictures: Record<string, Answer>) {
  const real = window.fetch.bind(window);
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  vi.spyOn(window, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href).href;
    const answer = pictures[url] ?? pictures[url.replace(location.origin, "")];
    if (!answer) return real(input, init);
    asked.push({ url, init });
    return answer(init);
  });
  return asked;
}

/** A red square, or one padded to `bytes`: a decoder ignores what follows a PNG's end. */
async function red(bytes = 0): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(64, 64);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "rgb(255, 0, 0)";
  context.fillRect(0, 0, 64, 64);
  const png = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
  const padded = new Uint8Array(Math.max(bytes, png.length));
  padded.set(png);
  return padded;
}

const file =
  (body: BodyInit, type = "image/png"): Answer =>
  () =>
    new Response(body, { headers: { "content-type": type } });

async function htmlOf(options: ExportOptions) {
  const text = await (await exportHtml(options)).text();
  const doc = new DOMParser().parseFromString(text, "text/html");
  return { text, images: [...doc.querySelectorAll("img")] };
}

/** Each picture of an export as the start of its source, or "" where the file lacks it. */
const kinds = (images: HTMLImageElement[]) =>
  images.map((img) => (img.getAttribute("src") ?? "").split(";", 1).join(""));

afterEach(() => vi.restoreAllMocks());

describe("pictures in the HTML file (decision 248)", () => {
  test("docwalk's own picture and a remote one the reader loaded are in the file as data: URLs", async () => {
    const png = await red();
    const asked = serve({ "/chart.png": file(png), [`${REMOTE}/q.png`]: file(png) });
    const { options, said } = deck(
      slide("a", shown("/chart.png", "Own") + shown(`${REMOTE}/q.png`, "Theirs")),
    );
    const { text, images } = await htmlOf(options);
    expect(kinds(images)).toEqual(["data:image/png", "data:image/png"]);
    expect(images.map((i) => i.alt)).toEqual(["Own", "Theirs"]);
    // The file must not say where the picture came from: opening it must tell its host nothing.
    expect(text).not.toContain("pictures.example");
    expect(said).toEqual([]);
    // The host gets no cookies and no address of the page.
    const remote = asked.find((a) => a.url.startsWith(REMOTE))!;
    expect(remote.init?.credentials).toBe("omit");
    expect(remote.init?.referrerPolicy).toBe("no-referrer");
  });

  test("a picture the deck does not show is never asked for", async () => {
    const asked = serve({ [`${REMOTE}/blocked.png`]: file(await red()) });
    const { options, said } = deck(
      slide(
        "a",
        `<img class="docwalk-blocked-image" alt="Blocked" data-docwalk-src="${REMOTE}/blocked.png">
         <img alt="Not marked" src="${REMOTE}/blocked.png">`,
      ),
    );
    const { images } = await htmlOf(options);
    expect(kinds(images)).toEqual(["", ""]);
    expect(asked).toEqual([]);
    expect(said).toEqual([]);
  });

  test("a host that does not let its picture be read leaves the alt text, and the export says it is left out", async () => {
    serve({
      [`${REMOTE}/q.png`]: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const { options, said } = deck(slide("a", shown(`${REMOTE}/q.png`, "Queue")));
    const { images } = await htmlOf(options);
    expect(images.map((i) => [i.alt, i.getAttribute("src"), i.className])).toEqual([
      ["Queue", null, "docwalk-blocked-image"],
    ]);
    // Exporting again would be refused again (243), so it does not ask for that.
    expect(said).toEqual(["left out"]);
  });

  test("docwalk's own picture that cannot be read this time is one that did not arrive (221)", async () => {
    serve({ "/chart.png": () => Promise.reject(new TypeError("Failed to fetch")) });
    const { options, said } = deck(slide("a", shown("/chart.png", "Own")));
    expect(kinds((await htmlOf(options)).images)).toEqual([""]);
    expect(said).toEqual(["missing"]);
  });

  describe("a host that is slow or silent", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
    });
    afterEach(() => vi.useRealTimers());

    /** A host that never answers; `name` is what the browser calls the read it gave up. */
    const silent =
      (name: string): Answer =>
      (init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener("abort", () => reject(new DOMException("late", name))),
        );

    test.each(["TimeoutError", "AbortError"])(
      "a remote picture that ran out of time is one that did not arrive, reported as %s",
      async (name) => {
        // WebKit reports a timed-out read as aborted, and a reader there was told that exporting
        // again changes nothing.
        serve({ [`${REMOTE}/slow.png`]: silent(name) });
        const { options, said } = deck(slide("a", shown(`${REMOTE}/slow.png`, "Slow")));
        const pictures = pictureEmbedder(options);
        vi.advanceTimersByTime(5250);
        await pictures.embed(options.slides[0]!.element);
        expect(said).toEqual(["missing"]);
      },
    );

    test("a large picture that keeps arriving is waited for, however long it takes", async () => {
      // It took a slow line more than 5 s, so it was cut off, on every try the note asked for.
      let body!: ReadableStreamDefaultController<Uint8Array>;
      serve({
        [`${REMOTE}/big.png`]: () =>
          new Response(new ReadableStream({ start: (controller) => void (body = controller) })),
      });
      const { options, said } = deck(slide("a", shown(`${REMOTE}/big.png`, "Big")));
      const pictures = pictureEmbedder(options);
      const png = await red();
      for (const part of [png.slice(0, 20), png.slice(20, 40), png.slice(40)]) {
        vi.advanceTimersByTime(4000);
        body.enqueue(part);
        // Lets the reader take the part before the clock moves on.
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      body.close();
      const { element } = options.slides[0]!;
      await pictures.embed(element);
      expect(kinds([...element.querySelectorAll("img")])).toEqual(["data:image/png"]);
      expect(said).toEqual([]);
    });

    test("a host that went away costs one wait, not one for each slide", async () => {
      const names = ["a", "b", "c"];
      const asked = serve(
        Object.fromEntries(names.map((n) => [`${REMOTE}/${n}.png`, silent("TimeoutError")])),
      );
      const { options, said } = deck(...names.map((n) => slide(n, shown(`${REMOTE}/${n}.png`, n))));
      const pictures = pictureEmbedder(options);
      expect(asked).toHaveLength(3);
      vi.advanceTimersByTime(5250);
      for (const { element } of options.slides) await pictures.embed(element);
      expect(said).toEqual(["missing", "missing", "missing"]);
    });
  });

  test("only raster types and SVG go in, and an SVG stays a picture, never markup", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>`;
    serve({
      "/a.svg": file(svg, "image/svg+xml; charset=utf-8"),
      // A static host answers a missing file with its HTML page and a 200.
      "/b.png": file("<!doctype html><title>Not found</title>", "text/html"),
      // What the bytes are decides, not what the host calls them.
      "/c.bin": file(await red(), "application/octet-stream"),
    });
    const { options, said } = deck(
      slide("a", shown("/a.svg", "Drawing") + shown("/b.png", "Page") + shown("/c.bin", "Raster")),
    );
    const { text, images } = await htmlOf(options);
    expect(kinds(images)).toEqual(["data:image/svg+xml", "", "data:image/png"]);
    expect(text).not.toMatch(/<svg|<script/i);
    expect(said).toEqual(["left out"]);
  });

  test("a picture the deck shows goes in whatever its format: by its brands, else as its host calls it", async () => {
    // Safari draws HEIC and JPEG XL, and some tools write AVIF under the general brand `mif1`.
    const brands = (...names: string[]) => `\0\0\0\u0020ftyp${names[0]}\0\0\0\0${names.join("")}`;
    serve({
      "/a.avif": file(brands("mif1", "miaf", "avif"), "application/octet-stream"),
      "/b.heic": file(brands("heic", "mif1"), "image/heic"),
      "/c.jxl": file("\u0001\u0002", "Image/JXL; q=1"),
    });
    const { options, said } = deck(
      slide("a", shown("/a.avif", "A") + shown("/b.heic", "B") + shown("/c.jxl", "C")),
    );
    const { images } = await htmlOf(options);
    expect(kinds(images)).toEqual(["data:image/avif", "data:image/heic", "data:image/jxl"]);
    expect(said).toEqual([]);
  });

  test("a file holds 25 MB of pictures: one that would pass it is left out and the next still tried", async () => {
    const big = await red(10_000_000);
    const small = await red();
    const asked = serve({
      "/one.png": file(big),
      "/two.png": file(big),
      "/small.png": file(small),
    });
    const { options, said } = deck(
      slide("a", shown("/one.png", "1") + shown("/one.png", "1 again")),
      slide("b", shown("/two.png", "2") + shown("/small.png", "small")),
    );
    const { images } = await htmlOf(options);
    // The file holds both copies of "one", so both count; "two" would make 30 MB.
    expect(kinds(images)).toEqual(["data:image/png", "data:image/png", "", "data:image/png"]);
    expect(said).toEqual(["left out"]);
    // Read once, however often it is used.
    expect(asked.filter((a) => a.url.endsWith("/one.png"))).toHaveLength(1);
  });

  test("a picture larger than the file may hold is not read to its end", async () => {
    let sent = 0;
    let stopped = false;
    const endless = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            sent += 1_000_000;
            controller.enqueue(new Uint8Array(1_000_000));
          },
          cancel() {
            stopped = true;
          },
        }),
        { headers: { "content-type": "image/png" } },
      );
    serve({ "/huge.png": endless });
    const { options, said } = deck(slide("a", shown("/huge.png", "Huge")));
    expect(kinds((await htmlOf(options)).images)).toEqual([""]);
    expect(said).toEqual(["left out"]);
    expect(stopped).toBe(true);
    expect(sent).toBeLessThan(30_000_000);
  });
});

/** The colour in the middle of each picture on the slide being captured, and each PNG's say. */
async function captured(options: ExportOptions) {
  const sources: string[][] = [];
  await exportPng(options, {
    save: () =>
      void sources.push(
        kinds([...document.querySelectorAll<HTMLImageElement>(".docwalk-export-capture img")]),
      ),
  });
  return sources;
}

/** Whether a PNG has a patch of pure red, which nothing on a slide but the picture is. */
async function hasRed(blob: Blob): Promise<boolean> {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  let count = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i]! > 250 && data[i + 1]! < 5 && data[i + 2]! < 5) count++;
  return count > 1000;
}

describe("pictures in the PNG images (decision 248)", () => {
  test("a remote picture the reader loaded is drawn in the image", async () => {
    serve({ [`${REMOTE}/q.png`]: file(await red()) });
    const { options, said } = deck(slide("a", shown(`${REMOTE}/q.png`, "Theirs")));
    const [png] = await exportPng(options, { save: () => undefined });
    expect(await hasRed(png!.blob)).toBe(true);
    expect(said).toEqual([]);
  });

  test("a cancel ends the reads too, since a large one can go on for minutes", async () => {
    const asked = serve({
      [`${REMOTE}/big.png`]: (init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener("abort", () => reject(new DOMException("", "AbortError"))),
        ),
    });
    const { options } = deck(slide("a", shown(`${REMOTE}/big.png`, "Big")));
    const stop = new AbortController();
    let ended: boolean | undefined;
    const onSlide = () => {
      stop.abort();
      ended = asked[0]!.init?.signal?.aborted;
    };
    await expect(exportPng(options, { onSlide, signal: stop.signal })).rejects.toThrow(/abort/i);
    expect(ended).toBe(true);
  });

  test("the file limit is not theirs: each holds a drawing of the slide, not the pictures", async () => {
    // Pictures of docwalk's own went missing from a PowerPoint file once they passed 25 MB.
    const big = await red(15_000_000);
    const asked = serve({ "/one.png": file(big), "/two.png": file(big) });
    const { options, said } = deck(
      slide("a", shown("/one.png", "1") + shown("/two.png", "2")),
      slide("b", shown("/one.png", "1 again")),
    );
    const data = "data:image/png";
    expect(await captured(options)).toEqual([[data, data], [data]]);
    expect(said).toEqual([]);
    expect(asked).toHaveLength(2);
  });
});
