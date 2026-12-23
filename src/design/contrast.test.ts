import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { HIGHLIGHT_OPACITY, MARK_COLORS } from "../annotate/mirrorTypes";
import { TOUR_DIM_OPACITY } from "../deck/tourModel";
import { tokens } from "./tokens";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontMatter = parse(
  readFileSync(join(root, "DESIGN.md"), "utf8").split(/^---$/m)[1] ?? "",
) as { components: Record<string, Record<string, string>> };

/** WCAG 2.2 relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const tokenName = (ref: string) => /^\{colors\.([\w-]+)\}$/.exec(ref)?.[1] ?? "";
const colour = (ref: string) => (tokens.colors as Record<string, string>)[tokenName(ref)] ?? "";

describe("text colours stay readable on the surface they are drawn on", () => {
  // design.md lint only warns on a low pair; text a viewer cannot read is a
  // defect (WCAG 2.2 AA, decision 41), so a pair below 4.5:1 fails here.
  const pairs = Object.entries(frontMatter.components).filter(
    ([, c]) => c["backgroundColor"] && c["textColor"],
  );

  test.each(pairs)("%s passes 4.5:1", (_name, component) => {
    const bg = colour(component["backgroundColor"] ?? "");
    const fg = colour(component["textColor"] ?? "");
    expect(bg, "background is a hex token").toMatch(/^#[0-9a-f]{6}$/);
    expect(fg, "text is a hex token").toMatch(/^#[0-9a-f]{6}$/);
    expect(contrast(bg, fg)).toBeGreaterThanOrEqual(4.5);
  });

  test("every code colour is checked on its block, in both themes", () => {
    // A code token added to tokens.ts without a component here would never
    // be checked by the test above.
    const checked = new Set(pairs.map(([, c]) => tokenName(c["textColor"] ?? "")));
    const code = Object.keys(tokens.colors).filter(
      (name) => name.startsWith("code-") && !name.includes("surface"),
    );
    expect(code.length).toBeGreaterThan(0);
    expect(code.filter((name) => !checked.has(name))).toEqual([]);
  });
});

describe("a marked code line in the focus view (decision 87)", () => {
  // The focus view's ground is the slide white and a marked line takes the note
  // fill, so every colour a token can have must still read on it.
  const colors = tokens.colors as Record<string, string>;
  const onMark = ["keyword", "string", "comment", "constant", "function", "parameter"];

  test.each(onMark)("code-%s passes 4.5:1 on the note fill", (kind) => {
    expect(
      contrast(colors[`code-${kind}`] ?? "", colors["note-surface"] ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
  });

  test("plain code text passes 4.5:1 on the note fill", () => {
    expect(
      contrast(colors["slide-ink"] ?? "", colors["note-surface"] ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
  });

  test("the bar beside a marked line passes 3:1 on the slide white", () => {
    expect(contrast(colors["note-ink"] ?? "", colors["slide"] ?? "")).toBeGreaterThanOrEqual(3);
  });

  // Line numbers (decision 204): text like any other, read from the back of a room.
  test.each([
    ["slide-muted", "canvas"],
    ["note-ink", "note-surface"],
  ])("a line number in %s passes 4.5:1 on %s", (ink, fill) => {
    expect(contrast(colors[ink] ?? "", colors[fill] ?? "")).toBeGreaterThanOrEqual(4.5);
  });
});

/** sRGB mix of `fg` at `alpha` over `bg`, the way a browser composites `opacity`. */
function mix(fg: string, bg: string, alpha: number): string {
  const channels = [1, 3, 5].map((i) => {
    const f = Number.parseInt(fg.slice(i, i + 2), 16);
    const b = Number.parseInt(bg.slice(i, i + 2), 16);
    return Math.round(f * alpha + b * (1 - alpha))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

describe("diagram tour marks stay visible (decision 109)", () => {
  // The tour fades edges that are off the path instead of the nodes, because a
  // faded fill would change the contrast of the words on it. A faded edge, a
  // ring and a path line still have to stand out from the slide white
  // (WCAG 1.4.11, 3:1 for graphics).
  const colors = tokens.colors as Record<string, string>;

  test("Mermaid's default line colour at the dimmed opacity has 3:1 on the slide", () => {
    const faded = mix("#333333", colors["slide"] ?? "", TOUR_DIM_OPACITY);
    expect(contrast(faded, colors["slide"] ?? "")).toBeGreaterThanOrEqual(3);
  });

  test.each(["primary", "primary-ink"])(
    "%s has 3:1 on the slide, so a ring reads against it",
    (name) => {
      expect(contrast(colors[name] ?? "", colors["slide"] ?? "")).toBeGreaterThanOrEqual(3);
    },
  );
});

describe("text under a highlighter stroke stays readable (decision 205)", () => {
  // The stroke lies over the text, so it tints the letters as well as the
  // slide behind them. Slides are white in both themes.
  const colors = tokens.colors as Record<string, string>;
  const under = (pen: string, text: string, ground: string) =>
    contrast(
      mix(colors[pen] ?? "", colors[text] ?? "", HIGHLIGHT_OPACITY),
      mix(colors[pen] ?? "", colors[ground] ?? "", HIGHLIGHT_OPACITY),
    );

  test.each(MARK_COLORS)("%s keeps body and muted text at 4.5:1", (pen) => {
    expect(under(pen, "slide-ink", "slide")).toBeGreaterThanOrEqual(4.5);
    expect(under(pen, "slide-muted", "slide")).toBeGreaterThanOrEqual(4.5);
  });

  test.each(MARK_COLORS)("%s keeps links, alert titles and code at 3:1", (pen) => {
    // Links and titles are large text at 26 px. Code is smaller, and under a
    // stroke it goes below 4.5:1; row 205 accepts that and holds it at 3:1.
    const pairs: [text: string, ground: string][] = [
      ["primary-ink", "slide"],
      ["note-ink", "note-surface"],
      ["code-inserted", "code-inserted-surface"],
      ["code-deleted", "code-deleted-surface"],
      ...["note", "tip", "important", "warning", "caution"].map((kind): [string, string] => [
        `alert-${kind}`,
        "slide",
      ]),
      ...["keyword", "string", "comment", "constant", "function", "parameter"].map(
        (kind): [string, string] => [`code-${kind}`, "canvas"],
      ),
    ];
    const unreadable = pairs.filter(([text, ground]) => under(pen, text, ground) < 3);
    expect(unreadable).toEqual([]);
  });

  test.each(MARK_COLORS)("%s still tints the slide enough to see", (pen) => {
    // No contrast rule fits a tint behind text; this holds it above a
    // marked code line's note fill, which is known to read as marked.
    const white = colors["slide"] ?? "";
    const tint = contrast(mix(colors[pen] ?? "", white, HIGHLIGHT_OPACITY), white);
    expect(tint).toBeGreaterThan(contrast(colors["note-surface"] ?? "", white));
  });
});
