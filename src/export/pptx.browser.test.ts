import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { withBoardPages } from "./boardPages";
import { exportPptx } from "./pptx";
import type { ExportOptions, ExportSlide } from "./types";

/**
 * The PowerPoint export (decision 207). PowerPoint answers a package with one
 * wrong relationship or one bad character with "needs repair" and nothing
 * else, so these tests read the file back as any reader would: unzip it,
 * parse every part and follow every relationship.
 */

const SIZE = { width: 1280, height: 720 };
const MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

function slide(address: string, title: string, notes?: string[], extra = ""): ExportSlide {
  const template = document.createElement("template");
  template.innerHTML = `
    <section data-docwalk-id="${address.split("/")[0]}">
      <div class="docwalk-slide"><div class="docwalk-slide-body"><h2></h2>${extra}</div></div>
    </section>`;
  const element = template.content.firstElementChild as HTMLElement;
  element.querySelector("h2")!.textContent = title;
  return {
    address,
    title,
    element,
    ...(notes ? { notes } : {}),
  };
}

const deck = (...slides: ExportSlide[]): ExportOptions => ({ title: "Ledger", slides, size: SIZE });

/** The package as a reader sees it: every part by its path, the XML ones parsed. */
async function open(blob: Blob) {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const xml = new Map<string, Document>();
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith(".png")) continue;
    const doc = new DOMParser().parseFromString(strFromU8(bytes), "application/xml");
    if (doc.querySelector("parsererror")) throw new Error(`${path} is not well-formed XML`);
    xml.set(path, doc);
  }
  /** A part's relationships by id, each target as a path in the package. */
  const rels = (part: string) => {
    const cut = part.lastIndexOf("/") + 1;
    const doc = xml.get(`${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`);
    return new Map(
      [...(doc?.documentElement.children ?? [])].map((rel) => {
        const target = new URL(rel.getAttribute("Target")!, `pkg://x/${part}`).pathname.slice(1);
        return [rel.getAttribute("Id")!, { type: rel.getAttribute("Type")!, target, rel }];
      }),
    );
  };
  /** The one target of `part`'s relationship of this type. */
  const follow = (part: string, type: string) =>
    [...rels(part).values()].find((r) => r.type === REL_TYPE + type)?.target;
  const slides = [...tags(xml.get("ppt/presentation.xml")!, "sldId")].map(
    (id) => rels("ppt/presentation.xml").get(id.getAttribute("r:id")!)!.target,
  );
  return { files, xml, rels, follow, slides };
}

const tags = (doc: Document, name: string) => [...doc.getElementsByTagNameNS("*", name)];

/** The text of a shape or part, one string per paragraph. */
const paragraphs = (doc: Document) =>
  tags(doc, "p")
    .filter((p) => p.prefix === "a")
    .map((p) => p.textContent);

/** A shape's x, y, width and height in EMU. */
const box = (shape: Element) =>
  ["off", "ext"].flatMap((name) => {
    const at = shape.getElementsByTagNameNS("*", name)[0]!;
    return [...at.attributes].map((a) => Number(a.value));
  });

type Package = Awaited<ReturnType<typeof open>>;

const titleOf = (pkg: Package, part: string) => paragraphs(pkg.xml.get(part)!).join("\n");

const notesOf = (pkg: Package, part: string) => {
  const notes = pkg.follow(part, "notesSlide");
  return notes === undefined ? null : paragraphs(pkg.xml.get(notes)!);
};

/** Every part's elements in order, with no text: what markup in a note would change. */
const elements = (pkg: Package) =>
  [...pkg.xml].map(([path, doc]) => [
    path,
    [...doc.querySelectorAll("*")].map((el) => el.nodeName),
  ]);

describe("the package", () => {
  test("every part is declared, every relationship resolves inside the file, and nothing points outside", async () => {
    const pkg = await open(
      await exportPptx(deck(slide("a/1", "A", ["Say hello"]), slide("b/1", "B"))),
    );
    const paths = Object.keys(pkg.files);
    // Readers that sniff a file by its first entry look for this one.
    expect(paths[0]).toBe("[Content_Types].xml");

    const types = pkg.xml.get("[Content_Types].xml")!;
    const overrides = tags(types, "Override").map((o) => o.getAttribute("PartName")!.slice(1));
    const defaults = tags(types, "Default").map((d) => d.getAttribute("Extension"));
    expect(defaults.toSorted()).toEqual(["png", "rels", "xml"]);
    for (const path of overrides) expect(paths).toContain(path);
    // A part left to the generic "xml" default is one PowerPoint does not know.
    expect(overrides.toSorted()).toEqual(paths.filter((p) => /^(?!\[).*\.xml$/.test(p)).toSorted());

    const targets = new Set<string>();
    for (const path of paths.filter((p) => p.endsWith(".rels"))) {
      const part = path.replace("_rels/", "").replace(/\.rels$/, "");
      expect(["", ...paths]).toContain(part);
      for (const { target, rel } of pkg.rels(part).values()) {
        expect(rel.hasAttribute("TargetMode")).toBe(false);
        expect(paths).toContain(target);
        targets.add(target);
      }
    }
    // Nothing in the file is unreachable either.
    expect([...targets].toSorted()).toEqual(
      overrides.concat(paths.filter((p) => p.endsWith(".png"))).toSorted(),
    );

    // Every r:id a part uses is one of that part's relationships.
    const dangling = [...pkg.xml].flatMap(([path, doc]) =>
      [...doc.querySelectorAll("*")]
        .flatMap((el) => [...el.attributes])
        .filter((a) => a.prefix === "r" && !pkg.rels(path).has(a.value))
        .map((a) => `${path}: ${a.value}`),
    );
    expect(dangling).toEqual([]);
  });

  test("the file is a 16:9 deck titled after the document, and says nothing about who made it or when", async () => {
    const blob = await exportPptx({ ...deck(slide("a/1", "A")), title: "Ledger <b>v2</b> & plan" });
    expect(blob.type).toBe(MIME);
    const pkg = await open(blob);
    const size = tags(pkg.xml.get("ppt/presentation.xml")!, "sldSz")[0]!;
    // 13.333 by 7.5 inches in EMU, PowerPoint's own widescreen size.
    expect([size.getAttribute("cx"), size.getAttribute("cy")]).toEqual(["12192000", "6858000"]);

    const core = pkg.xml.get("docProps/core.xml")!;
    expect([...core.documentElement.children].map((el) => [el.localName, el.textContent])).toEqual([
      ["title", "Ledger <b>v2</b> & plan"],
    ]);
    // Each local header's DOS time and date: 1980-01-01 00:00, never the clock.
    const bytes = new DataView(await blob.arrayBuffer());
    expect(bytes.getUint32(0, true)).toBe(0x04034b50);
    expect(bytes.getUint32(10, true)).toBe(0x00210000);
  });

  test("an entry's flags say the same in its own header and in the directory, or LibreOffice refuses the file (decision 240)", async () => {
    const bytes = new DataView(
      await (await exportPptx(deck(slide("a/1", "A", ["n"])))).arrayBuffer(),
    );
    // The end record, 22 bytes with no comment, holds the entry count and the directory's offset.
    const end = bytes.byteLength - 22;
    expect(bytes.getUint32(end, true)).toBe(0x06054b50);
    let at = bytes.getUint32(end + 16, true);
    const flags = Array.from({ length: bytes.getUint16(end + 10, true) }, () => {
      const pair = [
        bytes.getUint16(bytes.getUint32(at + 42, true) + 6, true),
        bytes.getUint16(at + 8, true),
      ];
      at += 46 + [28, 30, 32].reduce((sum, field) => sum + bytes.getUint16(at + field, true), 0);
      return pair;
    });
    expect(flags.length).toBeGreaterThan(10);
    for (const [own, listed] of flags) {
      // Bit 3: the sizes follow the data, as they do in a streamed zip.
      expect(own! & 8).toBe(8);
      expect(listed).toBe(own);
    }
  });
});

describe("slides", () => {
  test("each slide is one full-bleed 2x picture, and the title is there for the outline without showing twice", async () => {
    const pkg = await open(
      await exportPptx(deck(slide("a/1", "Data model"), slide("b/1", "Rollout"))),
    );
    expect(pkg.slides).toHaveLength(2);
    expect(pkg.slides.map((part) => titleOf(pkg, part))).toEqual(["Data model", "Rollout"]);
    for (const [i, part] of pkg.slides.entries()) {
      const doc = pkg.xml.get(part)!;
      const [pic] = tags(doc, "pic");
      expect(box(pic!)).toEqual([0, 0, 12192000, 6858000]);
      // The picture's name for a screen reader is the slide's title.
      expect(tags(doc, "cNvPr").at(-1)?.getAttribute("descr")).toBe(["Data model", "Rollout"][i]);

      const title = tags(doc, "sp").find(
        (sp) => sp.getElementsByTagNameNS("*", "ph")[0]?.getAttribute("type") === "title",
      )!;
      // Its own position, wholly above the slide: pasted into another template it
      // would otherwise land where that template shows titles, over the picture.
      const [, y, , height] = box(title);
      expect(y! + height!).toBeLessThanOrEqual(0);

      const image = pkg.files[pkg.follow(part, "image")!]!;
      const bitmap = await createImageBitmap(new Blob([image as Uint8Array<ArrayBuffer>]));
      expect([bitmap.width, bitmap.height]).toEqual([2560, 1440]);
    }
  });

  test("a slide's title is the heading it shows, and a slide with none is named by its place", async () => {
    // A split section's pages share the section's title; under it alone, the outline
    // would list one title several times and never name the part a page is about.
    const continued = slide("a/2", "Goals");
    continued.element
      .querySelector("h2")!
      .insertAdjacentHTML("beforeend", '<span class="docwalk-continued"> · continued</span>');
    const part = slide("a/3", "Goals");
    part.element.querySelector("h2")!.outerHTML =
      '<h3>Non-goals<sup><a href="#fn-1" data-footnote-ref>1</a></sup></h3>';
    const bare = slide("b/1", "");
    bare.element.querySelector("h2")!.outerHTML = "<p>Only text</p><h4>Later</h4>";
    const pkg = await open(await exportPptx(deck(slide("a/1", "Goals"), continued, part, bare)));
    expect(pkg.slides.map((path) => titleOf(pkg, path))).toEqual([
      "Goals",
      "Goals · continued",
      "Non-goals",
      "Slide 4 of 4",
    ]);
  });

  test("a section's whiteboard is a slide after the section's last page, named by its title (decision 110)", async () => {
    const slides = withBoardPages(
      [slide("a/1", "A"), slide("a/2", "A", ["A's note"]), slide("b/1", "B")],
      (id) =>
        id === "a" ? [{ tool: "rect", color: "primary", points: [100, 100, 900, 900] }] : [],
    );
    const pkg = await open(await exportPptx(deck(...slides)));
    expect(pkg.slides.map((part) => titleOf(pkg, part))).toEqual(["A", "A", "Whiteboard: A", "B"]);
    // The section's notes are on each of its slides, not on the whiteboard (decision 263).
    expect(pkg.slides.map((part) => notesOf(pkg, part) !== null)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("speaker notes", () => {
  test("a slide's notes keep their lines, one empty line between two comments, and a slide without notes has no notes page", async () => {
    const pkg = await open(
      await exportPptx(
        deck(
          slide("a/1", "A", ["First line\nsecond line", "Another note"]),
          slide("b/1", "B", []),
          slide("c/1", "C"),
        ),
      ),
    );
    expect(notesOf(pkg, pkg.slides[0]!)).toEqual(["First line", "second line", "", "Another note"]);
    expect(notesOf(pkg, pkg.slides[1]!)).toBeNull();
    expect(notesOf(pkg, pkg.slides[2]!)).toBeNull();
    // The notes page and its slide name each other, or PowerPoint drops the notes.
    const notes = pkg.follow(pkg.slides[0]!, "notesSlide")!;
    expect(pkg.follow(notes, "slide")).toBe(pkg.slides[0]);
  });

  test("a split section's notes are on each of its slides, as the presenter window shows them", async () => {
    // Why: PowerPoint's presenter view shows the notes of the slide on screen. With them on the
    // last page alone, the speaker saw none until the section was almost over (decision 263).
    const [first, second] = [slide("a/1", "A"), slide("a/2", "A, continued", ["Tell the story"])];
    const pkg = await open(
      await exportPptx(
        deck(
          ...withBoardPages(
            [first, second, slide("b/1", "B"), slide("c/1", "C", ["C note"])],
            (id) =>
              id === "a" ? [{ tool: "rect", color: "primary", points: [100, 100, 900, 900] }] : [],
          ),
        ),
      ),
    );
    // The whiteboard is no slide of the section, and a section without notes has none.
    expect(pkg.slides.map((part) => notesOf(pkg, part))).toEqual([
      ["Tell the story"],
      ["Tell the story"],
      null,
      null,
      ["C note"],
    ]);
  });

  test("hostile text stays text: no element, field, link or relationship comes from a note or a title", async () => {
    const attack = `</a:t></a:r><a:fld id="{0}" type="slidenum"><a:t>1</a:t></a:fld><a:hlinkClick r:id="rId9"/>]]>&evil;"'`;
    const plain = await open(await exportPptx(deck(slide("a/1", "A", ["n"]))));
    const pkg = await open(
      await exportPptx({ ...deck(slide("a/1", attack, [attack])), title: attack }),
    );
    expect(notesOf(pkg, pkg.slides[0]!)).toEqual([attack]);
    expect(titleOf(pkg, pkg.slides[0]!)).toBe(attack);
    // Part for part, the same elements and relationships as a harmless deck.
    expect(elements(pkg)).toEqual(elements(plain));
  });

  test("characters XML 1.0 forbids are dropped, since one would make the whole file unreadable; every other character stays", async () => {
    // `&#1;` in Markdown and a cut emoji both reach a title or a note.
    const pkg = await open(
      await exportPptx(
        deck(slide("a/1", "A\u0001B\uFFFF", ["x\u0000\u000B\uD800y\tz 🚀 ğüş 設計"])),
      ),
    );
    expect(titleOf(pkg, pkg.slides[0]!)).toBe("AB");
    expect(notesOf(pkg, pkg.slides[0]!)).toEqual(["xy\tz 🚀 ğüş 設計"]);
  });

  test("Turkish letters, joined emoji and a long note arrive whole: a speaker reads them out", async () => {
    const lines = Array.from({ length: 500 }, (_, i) => `${i + 1}. Işık, İğde, ÇĞŞ 👩‍👩‍👧‍👦 🇹🇷 👍🏽`);
    const pkg = await open(await exportPptx(deck(slide("a/1", "A", [lines.join("\n")]))));
    expect(notesOf(pkg, pkg.slides[0]!)).toEqual(lines);
  });
});

describe("a long export", () => {
  test("reports each slide, and a cancel stops before the next one and leaves nothing on the page", async () => {
    const cancel = new AbortController();
    const seen: number[] = [];
    const run = exportPptx(deck(slide("a/1", "A"), slide("b/1", "B"), slide("c/1", "C")), {
      signal: cancel.signal,
      onSlide: (current, total) => {
        seen.push(current);
        expect(total).toBe(3);
        if (current === 2) cancel.abort();
      },
    });
    await expect(run).rejects.toThrow("aborted");
    expect(seen).toEqual([1, 2]);
    expect(document.querySelector(".docwalk-export-capture")).toBeNull();
  });
});
