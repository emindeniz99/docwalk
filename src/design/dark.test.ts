import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { tokens } from "./tokens";

/**
 * Dark slides (decision 273) draw the white slide through a CSS filter, so a
 * viewer reads none of the token colours: they read what the filter makes of
 * them. This test takes the filter from the stylesheet and runs the matrices
 * of the Filter Effects specification over the tokens, channel by channel and
 * clipped after each function, as a browser does.
 */

const root = fileURLToPath(new URL("../../", import.meta.url));
const css = readFileSync(join(root, "src/styles.css"), "utf8");

type Rgb = readonly [number, number, number];
const clip = (c: number) => Math.min(1, Math.max(0, c));

const FUNCTIONS: Record<string, (amount: number) => (c: Rgb) => Rgb> = {
  invert: (a) => (c) => c.map((x) => clip(a + x * (1 - 2 * a))) as unknown as Rgb,
  "hue-rotate": (degrees) => {
    const cos = Math.cos((degrees * Math.PI) / 180);
    const sin = Math.sin((degrees * Math.PI) / 180);
    const matrix = [
      [
        0.213 + cos * 0.787 - sin * 0.213,
        0.715 - cos * 0.715 - sin * 0.715,
        0.072 - cos * 0.072 + sin * 0.928,
      ],
      [
        0.213 - cos * 0.213 + sin * 0.143,
        0.715 + cos * 0.285 + sin * 0.14,
        0.072 - cos * 0.072 - sin * 0.283,
      ],
      [
        0.213 - cos * 0.213 - sin * 0.787,
        0.715 - cos * 0.715 + sin * 0.715,
        0.072 + cos * 0.928 + sin * 0.072,
      ],
    ];
    return (c) =>
      matrix.map(([r, g, b]) => clip(r! * c[0] + g! * c[1] + b! * c[2])) as unknown as Rgb;
  },
};

/** Every filter the stylesheet names, `filter` and `backdrop-filter` alike. */
const declared = [...css.matchAll(/(?<![\w-])(?:-webkit-)?(?:backdrop-)?filter:\s*([^;]+);/g)].map(
  (match) => match[1]!.replace(/\s+/g, " ").trim(),
);

function apply(filter: string, colour: Rgb): Rgb {
  let out = colour;
  for (const [, name = "", amount = ""] of filter.matchAll(/([\w-]+)\(([\d.]+)(?:deg)?\)/g)) {
    const fn = FUNCTIONS[name];
    if (!fn) throw new Error(`This test has no matrix for ${name}().`);
    out = fn(Number(amount))(out);
  }
  return out;
}

const rgb = (name: keyof typeof tokens.colors): Rgb =>
  [1, 3, 5].map(
    (i) => Number.parseInt(tokens.colors[name].slice(i, i + 2), 16) / 255,
  ) as unknown as Rgb;

/** WCAG 2.2 relative luminance. */
function luminance(colour: Rgb): number {
  const [r, g, b] = colour.map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** What text on a slide is drawn in, and on what. */
const PAIRS: [keyof typeof tokens.colors, keyof typeof tokens.colors][] = [
  ["slide-ink", "slide"],
  ["slide-muted", "slide"],
  ["primary-ink", "slide"],
  ["ink", "canvas"],
  ["slide-muted", "canvas"],
  ["code-keyword", "canvas"],
  ["code-string", "canvas"],
  ["code-comment", "canvas"],
  ["code-constant", "canvas"],
  ["code-function", "canvas"],
  ["code-parameter", "canvas"],
  ["code-inserted", "code-inserted-surface"],
  ["code-deleted", "code-deleted-surface"],
  ["note-ink", "note-surface"],
  ["slide-muted", "note-surface"],
  ["alert-note", "slide"],
  ["alert-tip", "slide"],
  ["alert-important", "slide"],
  ["alert-warning", "slide"],
  ["alert-caution", "slide"],
];

describe("the filter of dark slides", () => {
  const [filter = ""] = declared;

  test("the stylesheet names one filter, everywhere the same", () => {
    expect(declared.length).toBeGreaterThan(0);
    expect(new Set(declared)).toEqual(new Set([filter]));
  });

  test("it turns the white slide dark, and `slide-dark` is what it turns it into", () => {
    const ground = apply(filter, rgb("slide"));
    expect(luminance(ground)).toBeLessThan(0.02);
    // The ground around a filled slide is painted, not filtered: a difference would show as bars.
    const painted = rgb("slide-dark");
    for (const [i, channel] of ground.entries()) expect(channel).toBeCloseTo(painted[i]!, 2);
  });

  test.each(PAIRS)("%s on %s keeps 4.5:1 through it", (text, ground) => {
    expect(contrast(apply(filter, rgb(text)), apply(filter, rgb(ground)))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  test("a hue stays a hue: red code stays red and blue code blue", () => {
    const [r, g, b] = apply(filter, rgb("code-keyword"));
    expect(r).toBeGreaterThan(Math.max(g, b));
    const blue = apply(filter, rgb("code-constant"));
    expect(blue[2]).toBeGreaterThan(Math.max(blue[0], blue[1]));
  });

  test("pen marks stay visible on the dark slide, ink included", () => {
    const ground = apply(filter, rgb("slide"));
    for (const mark of ["primary", "focus", "ink"] as const)
      expect(contrast(apply(filter, rgb(mark)), ground), `the ${mark} pen`).toBeGreaterThanOrEqual(
        3,
      );
  });
});
