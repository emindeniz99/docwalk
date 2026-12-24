import latin from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url";
import latinExt from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-ext-wght-normal.woff2?url";
import "@fontsource-variable/inter";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { FONT_TIMEOUT_MS } from "./measure";
import { renderDiagram } from "./mermaid";

/**
 * Mermaid sizes its boxes from the label text, so the font decides how large a
 * diagram is and with it where a page is cut. Decision 213: every diagram uses
 * the slides' own font, which every device has, and Mermaid measures only once
 * that font is in.
 */

const html = document.documentElement;
const TOKEN = "--dw-type-slide-body-family";

afterEach(() => {
  html.style.removeProperty(TOKEN);
  document.body.replaceChildren();
});

async function draw(source: string, options = {}): Promise<HTMLElement> {
  const host = document.createElement("figure");
  host.className = "docwalk-diagram";
  document.body.append(host);
  expect(await renderDiagram(host, source, { reuse: false, ...options })).toEqual({ ok: true });
  return host;
}

const first = (stack: string) => stack.split(",")[0]!.trim().replaceAll('"', "");
/** The first font of every element that holds text of its own. */
const fontsOf = (host: HTMLElement) => [
  ...new Set(
    [...host.querySelectorAll("text, tspan")]
      .filter((el) => [...el.childNodes].some((n) => n instanceof Text && n.data.trim()))
      .map((el) => first(getComputedStyle(el).fontFamily)),
  ),
];

describe("every diagram type is set in the slides' font", () => {
  // The types whose settings name a font of their own, and the ones a design document uses most.
  test.for<[string, string]>([
    ["flowchart", "flowchart TB\n  A[Ödeme isteği] -->|Evet| B{Yeterli mi?}"],
    ["sequence", "sequenceDiagram\n  actor K as Kullanıcı\n  K->>G: Öde\n  Note over K,G: Bekler"],
    ["state", "stateDiagram-v2\n  [*] --> A\n  A: Onaylandı\n  A --> B: çekildi"],
    ["class", 'classDiagram\n  class Kayıt {\n    +yaz()\n  }\n  note for Kayıt "Değişmez"'],
    ["ER", 'erDiagram\n  HESAP ||--o{ KAYIT : "içerir"\n  HESAP {\n    uuid kimlik PK\n  }'],
    ["Gantt", "gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  Günlük :a1, 2026-01-05, 30d"],
    ["pie", 'pie showData\n  title Dağılım\n  "Aşım" : 4\n  "Tutar" : 2'],
    ["journey", "journey\n  title Yol\n  section Sipariş\n    Ürünü seç: 5: Müşteri"],
    ["timeline", "timeline\n  title Geçmiş\n  2023 : İlk sürüm"],
    ["mindmap", "mindmap\n  root((Ödeme))\n    Güvenlik"],
    ["git", 'gitGraph\n  commit id: "ilk sürüm"\n  branch b\n  commit tag: "v1"'],
    [
      "C4",
      'C4Context\n  Person(m, "Müşteri", "Öder")\n  System_Ext(b, "Banka")\n  Rel(m, b, "Öder")',
    ],
  ])("%s", async ([, source]) => {
    expect(fontsOf(await draw(source))).toEqual(["Inter Variable"]);
  });
});

test.for<[string, string]>([
  ["a directive", '%%{init: {"fontFamily": "monospace"}}%%\nflowchart TB\n  A[Pay] --> B[Done]'],
  [
    "front matter",
    "---\nconfig:\n  fontFamily: monospace\n---\nflowchart TB\n  A[Pay] --> B[Done]",
  ],
  [
    "a class",
    "flowchart TB\n  A[Pay]:::x --> B[Done]\n  classDef x font-family:monospace,font-weight:bold",
  ],
  [
    "a style line",
    "flowchart TB\n  A[Pay] --> B[Done]\n  style A fill:#eee,font-family:Courier New",
  ],
  ["the font shorthand", "flowchart TB\n  A[Pay] --> B[Done]\n  style A font:20px monospace"],
  [
    "a class on a state",
    "stateDiagram-v2\n  A --> B\n  classDef x font-family:monospace\n  class A x",
  ],
])("%s in a document does not choose the font", async ([, source]) => {
  // A name found on one device sizes the box there only, so two people would see other pages.
  expect(fontsOf(await draw(source))).toEqual(["Inter Variable"]);
});

test("words about fonts in a label stay as they are written", async () => {
  const host = await draw('flowchart TB\n  A["font: Arial"] --> B');
  expect(host.textContent).toContain("font: Arial");
});

describe("the font is in before Mermaid measures", () => {
  // A family of its own per test: a face stays loaded for the life of the page.
  let style: HTMLStyleElement;
  let family = "";
  let count = 0;
  beforeEach(() => {
    family = `Diagram Test ${++count}`;
    style = document.createElement("style");
    style.textContent = `
      @font-face { font-family: "${family}"; src: url("${latin}"); unicode-range: U+0-FF; }
      @font-face { font-family: "${family}"; src: url("${latinExt}"); unicode-range: U+100-17F; }`;
    document.head.append(style);
    html.style.setProperty(TOKEN, `"${family}", serif`);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    style.remove();
  });

  const sizeOf = (host: HTMLElement) =>
    `${host.dataset["naturalWidth"]}x${host.dataset["naturalHeight"]}`;
  const statuses = () =>
    [...document.fonts].filter((face) => first(face.family) === family).map((face) => face.status);

  test("a diagram drawn first has the size it has once the font is there", async () => {
    const source = "flowchart LR\n  A[Announce the parcel to the depot] --> B[Notify]";
    const cold = sizeOf(await draw(source));
    expect(statuses()).toEqual(["loaded", "unloaded"]);
    expect(sizeOf(await draw(source))).toBe(cold);
  });

  test.for([
    ["its letters", "flowchart LR\n  A[Değişmez kayıt]"],
    // Mermaid turns `#287;` into ğ itself: the source holds no letter outside Latin.
    ["its entity codes", 'flowchart LR\n  A["De#287;er"]'],
  ])("%s pick the font files", async ([, source]) => {
    await draw(source!);
    expect(statuses()).toEqual(["loaded", "loaded"]);
  });

  test("a font that hangs draws the diagram in the fallback, and in the font once it is there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const load = FontFaceSet.prototype.load;
    let answer = () => undefined as void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    vi.spyOn(document.fonts, "load").mockImplementation(async (font, text) => {
      await held;
      return load.call(document.fonts, font, text);
    });
    const source = "sequenceDiagram\n  Client->>Server: Announce the parcel to the depot";
    const late = vi.fn<() => void>();
    const drawn = draw(source, { reuse: true, onLateFont: late });
    await vi.advanceTimersByTimeAsync(FONT_TIMEOUT_MS);
    vi.useRealTimers();
    const fallback = await drawn;
    // Its text names no font that could still arrive and outgrow the boxes measured without it.
    expect(fontsOf(fallback)).toEqual(["serif"]);
    expect(late).not.toHaveBeenCalled();

    answer();
    await expect.poll(() => late.mock.calls.length).toBe(1);
    // What the deck does then: the same source, and not the drawing kept from before.
    const host = await draw(source, { reuse: true });
    expect(fontsOf(host)).toEqual([family]);
    expect(sizeOf(host)).not.toBe(sizeOf(fallback));
  });
});

/** The box of the text in `el` alone, without its element's own padding. */
function textBox(el: Element): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

describe("text stays inside its box", () => {
  test.for<[string, string, string, string]>([
    [
      "flowchart",
      "flowchart TB\n  A[Müşteriye bildirim gönderildi] --> B{Bakiye yeterli mi?}\n  B --> C[(Reddedilen işlemler)]\n  C --> D([İşlem günlüğe yazıldı])",
      "g.node",
      ".label-container, polygon, path, rect",
    ],
    [
      "state",
      "stateDiagram-v2\n  A: Onaylandı, çekim bekliyor\n  A --> B\n  B: Kısmen iade edildi",
      "g.node",
      "rect, path",
    ],
    [
      "class",
      "classDiagram\n  class Ödeme {\n    +String işlemAnahtarı\n    +iadeEt(tutar, açıklama) Sonuç\n  }",
      "g.node",
      ".label-container path, .label-container, rect",
    ],
    [
      "ER",
      'erDiagram\n  HESAP {\n    uuid kimlik PK "Birincil anahtar"\n    timestamp açılış_zamanı\n  }',
      "g.node",
      "path, rect",
    ],
    [
      "sequence",
      "sequenceDiagram\n  participant İ as İstemci uygulaması\n  participant S as Sunucu\n  İ->>S: Öde\n  Note right of S: Yeniden deneme aynı yanıtı döndürür",
      "g:has(> rect.actor-top), g:has(> rect.note)",
      "rect",
    ],
  ])("%s", async ([, source, boxes, shapes]) => {
    const host = await draw(source);
    const groups = [...host.querySelectorAll(boxes)].filter((g) => g.querySelector("text"));
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      const all = [...group.querySelectorAll(shapes)].map((s) => s.getBoundingClientRect());
      const left = Math.min(...all.map((r) => r.left));
      const right = Math.max(...all.map((r) => r.right));
      for (const text of group.querySelectorAll("text")) {
        if (!text.textContent.trim()) continue;
        const box = textBox(text);
        expect(box.left, `${text.textContent}`).toBeGreaterThanOrEqual(left);
        expect(box.right, `${text.textContent}`).toBeLessThanOrEqual(right);
      }
    }
  });
});
