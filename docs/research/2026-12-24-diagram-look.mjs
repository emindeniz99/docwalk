// Measurements behind decisions 213 and 214. See 2026-12-24-diagram-look.md.
//
//   node docs/research/2026-12-24-diagram-look.mjs devices <url>
//   node docs/research/2026-12-24-diagram-look.mjs moves <url before> <url after>
//
// Each URL is a built docwalk (`vite preview --outDir <build> --port <port>`).
// ENGINE=firefox or webkit runs another engine. `devices` needs fontconfig
// (Linux) and the fonts named in FONTS.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { chromium, firefox, webkit } from "@playwright/test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const engine = { chromium, firefox, webkit }[process.env.ENGINE ?? "chromium"];

/** What stands in for a device: the font it has where Mermaid asks for Trebuchet MS. */
const FONTS = ["DejaVu Sans", "Liberation Sans", "Carlito"];
const confs = mkdtempSync(join(tmpdir(), "docwalk-fonts-"));
function device(font) {
  const conf = join(confs, `${font}.conf`);
  writeFileSync(
    conf,
    `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include>/etc/fonts/fonts.conf</include><match target="pattern"><test name="family" qual="any"><string>trebuchet ms</string></test><edit name="family" mode="assign" binding="same"><string>${font}</string></edit></match></fontconfig>`,
  );
  return engine.launch({ env: { ...process.env, FONTCONFIG_FILE: conf } });
}

async function open(browser, base, markdown) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${base}/#doc=${deflateRawSync(Buffer.from(markdown)).toString("base64url")}`);
  await page
    .locator(".docwalk-statusbar")
    .filter({ hasText: /\d+ slides?/ })
    .waitFor({ timeout: 120_000 });
  return page;
}

/** Every page: address, how its blocks are cut and laid out, and its diagram's size, scale and label places. */
const pagesOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".reveal .slides > section[data-docwalk-id]")].map((s) => {
      s.hidden = false;
      s.style.display = "block";
      const body = s.querySelector(".docwalk-slide-body");
      const note = s.querySelector(".docwalk-overflow");
      const figure = body.querySelector("figure.docwalk-diagram");
      const slide = s.querySelector(".docwalk-slide").getBoundingClientRect();
      const k = 1280 / slide.width;
      const blocks = [...body.children].map((b) =>
        b.localName === "figure" ? "figure" : `${b.localName}${b.textContent.length}`,
      );
      return {
        address: `${s.dataset.docwalkId}/${s.dataset.page ?? 1}`,
        cut: `${body.dataset.columns ?? "one"} ${blocks.join(" ")}`,
        size: figure ? `${figure.dataset.naturalWidth}x${figure.dataset.naturalHeight}` : "",
        scale: figure?.dataset.scale ?? "",
        tooSmall: note !== null && !note.hidden && (note.dataset.kinds ?? "").includes("too-small"),
        labels: figure
          ? [...figure.querySelectorAll("text")].map((t) => {
              const r = t.getBoundingClientRect();
              return [(r.left + r.width / 2 - slide.left) * k, (r.top - slide.top) * k];
            })
          : [],
      };
    }),
  );

/** 320 sections of one text and one diagram, seeded: many near a page's limit. From the review of 203. */
let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const int = (a, b) => a + Math.floor(random() * (b - a + 1));
const pick = (list) => list[int(0, list.length - 1)];
const LABELS =
  "Open list|Tap Share|Send link|Ingest|Projector|Store the event|Notify the shopper|Validate input|Retry later|Write to disk|Return 429|Parse the header|Wait for the lock|Announce the parcel to the depot|Done".split(
    "|",
  );
const TEXT = [
  "The projector sorts events by scan time before it applies the rules.",
  "Each edit is an operation with the phone's id and a counter.",
  "Nothing is written before the lock is held.",
  "Support staff look parcels up by number and can correct a wrong status by hand.",
];
const lines = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
const ID = "ABCDEFGHIJ";
const KINDS = {
  flow() {
    const n = int(3, 9);
    const nodes = lines(n, (i) => `  ${ID[i]}[${pick(LABELS)}]`);
    const edge = (i) => `  ${ID[int(Math.max(0, i - 1), i)]} --> ${ID[i + 1]}`;
    return `flowchart TB\n${nodes}\n${lines(n - 1, edge)}`;
  },
  seq() {
    const n = int(2, 3);
    const actors = lines(n, (i) => `  participant ${ID[i]} as ${pick(LABELS)}`);
    const message = () => `  ${ID[int(0, n - 1)]}->>${ID[int(0, n - 1)]}: ${pick(LABELS)}`;
    return `sequenceDiagram\n${actors}\n${lines(int(4, 10), message)}`;
  },
  state: () =>
    `stateDiagram-v2\n  [*] --> S0\n${lines(int(2, 6), (i) => `  S${i} --> S${i + 1}: ${pick(LABELS)}`)}`,
  class() {
    const n = int(2, 4);
    const part = (i) =>
      `  class Part${i} {\n    +items\n    +apply(op)\n${"    +more(x)\n".repeat(int(0, 3))}  }`;
    return `classDiagram\n${lines(n, part)}\n${lines(n - 1, (i) => `  Part${i} --> Part${i + 1}`)}`;
  },
  er() {
    const n = int(2, 4);
    const table = (i) =>
      `  T${i} {\n    string id PK\n${"    string another_column\n".repeat(int(1, 4))}  }`;
    return `erDiagram\n${lines(n - 1, (i) => `  T${i} ||--o{ T${i + 1} : has`)}\n${lines(n, table)}`;
  },
};
function corpus(sections) {
  const order = ["flow", "flow", "flow", "seq", "seq", "state", "class", "er"];
  const section = (i) => {
    const kind = order[i % order.length];
    const parts = [Array.from({ length: int(1, 6) }, () => pick(TEXT)).join(" ")];
    if (random() < 0.5) parts.push(lines(int(2, 6), () => `- ${pick(TEXT)}`));
    const figure = `\`\`\`mermaid\n${KINDS[kind]()}\n\`\`\``;
    parts.splice(random() < 0.25 ? 0 : parts.length, 0, figure);
    return `\n## ${kind} ${i}\n\n${parts.join("\n\n")}\n`;
  };
  return `# Corpus\n${lines(sections, section)}`;
}

/** Sections that two devices cut or lay out differently, and diagrams of another size. */
async function devices(base) {
  const documents = Array.from({ length: 4 }, () => corpus(80));
  const seen = [];
  for (const font of FONTS) {
    const browser = await device(font);
    const cuts = new Map();
    const sizes = new Map();
    for (const [d, markdown] of documents.entries()) {
      const page = await open(browser, base, markdown);
      for (const p of await pagesOf(page)) {
        const section = `${d}:${p.address.slice(0, p.address.lastIndexOf("/"))}`;
        cuts.set(section, `${cuts.get(section) ?? ""}|${p.cut}`);
        sizes.set(section, `${sizes.get(section) ?? ""}|${p.size}`);
      }
      await page.close();
    }
    seen.push({ font, cuts, sizes });
    await browser.close();
  }
  const [first, ...others] = seen;
  const differ = (a, b) => [...a.keys()].filter((k) => a.get(k) !== b.get(k)).length;
  for (const other of others) {
    console.log(
      `${first.font} against ${other.font}: ${differ(first.cuts, other.cuts)} of ${first.cuts.size} sections cut differently, ${differ(first.sizes, other.sizes)} diagrams of another size`,
    );
  }
}

/** What changes for a reader of the sample and the documents of the two-column note. */
async function moves(before, after) {
  const fixtures = `${root}docs/research/2026-12-23-two-column/fixtures/`;
  const files = [`${root}fixtures/ledger-redesign.md`];
  for (const name of readdirSync(fixtures)) files.push(fixtures + name);
  const browser = await device("Liberation Sans");
  for (const file of files) {
    const markdown = readFileSync(file, "utf8");
    const read = async (base) => {
      const page = await open(browser, base, markdown);
      const pages = await pagesOf(page);
      await page.close();
      return pages;
    };
    const old = await read(before);
    const now = await read(after);
    const cuts = new Set(old.map((p) => `${p.address} ${p.cut}`));
    const other = now.filter((p) => !cuts.has(`${p.address} ${p.cut}`)).length;
    const small = (pages) => pages.filter((p) => p.tooSmall).length;
    console.log(
      `\n${file.split("/").at(-1)}: ${old.length} -> ${now.length} pages, ${other} cut differently, too small ${small(old)} -> ${small(now)}`,
    );
    const drawn = now.filter((p) => p.size);
    for (const [i, p] of old.filter((q) => q.size).entries()) {
      const q = drawn[i];
      const far = p.labels
        .map(([x, y], n) => Math.hypot(x - q.labels[n][0], y - q.labels[n][1]))
        .toSorted((m, n) => m - n);
      const moved = far.length
        ? `labels move ${far[far.length >> 1].toFixed(0)} px, ${far.at(-1).toFixed(0)} at most`
        : "";
      console.log(`  ${p.address.slice(-40)}: ${p.scale} -> ${q.scale} ${moved}`);
    }
  }
  await browser.close();
}

const [command, ...urls] = process.argv.slice(2);
if (command === "devices") await devices(urls[0]);
else if (command === "moves") await moves(urls[0], urls[1]);
else throw new Error("Usage: devices <url>, or moves <url before> <url after>");
