import { afterEach, describe, expect, test } from "vitest";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { measureOffscreen } from "./measure";
import { paginateSlide } from "./paginate";
import { buildSlide } from "./slides";

/**
 * A URL or an identifier has no place to break. It ran past the edge of the
 * slide, where nobody in the room can scroll, under a note that said the slide
 * was too wide (rule 3).
 */

const SIZE = { width: 1280, height: 720 };
const WORD = "https://docs.example.com/".concat("payment_ledger_service_".repeat(12));

afterEach(() => document.body.replaceChildren());

function pagesOf(markdown: string) {
  const plan = sectionize(parseMarkdown(markdown));
  return paginateSlide(buildSlide(plan.sections[0] as never), { size: SIZE });
}
const bodyOf = (page: HTMLElement) => page.querySelector<HTMLElement>(".docwalk-slide-body")!;
const widths = (page: HTMLElement, selector: string) => {
  document.body.append(page);
  Object.assign(page.style, { width: `${SIZE.width}px`, height: `${SIZE.height}px` });
  const found = [...page.querySelectorAll<HTMLElement>(selector)].map((el) => el.offsetWidth);
  page.remove();
  return found;
};

describe("words wider than the slide", () => {
  test("break at the edge in a heading, a paragraph, a list, a quote and inline code", () => {
    for (const markdown of [
      `## ${WORD}\n\nText.`,
      `## A\n\nSee ${WORD} for more.`,
      `## A\n\n- ${WORD}`,
      `## A\n\n> ${WORD}`,
      `## A\n\nSet \`${WORD}\`.`,
    ]) {
      const pages = pagesOf(markdown);
      expect(measureOffscreen(pages.map(bodyOf), SIZE).map((m) => m.overflows)).toEqual([false]);
      expect(pages.map((p) => p.textContent).join("")).toContain(WORD);
    }
  });

  test("the lines they break into count when the section is cut into pages", () => {
    const items = Array.from({ length: 14 }, (_, i) => `${i}-${WORD}`);
    const pages = pagesOf(`## Links\n\n${items.map((item) => `- ${item}`).join("\n")}`);
    expect(pages.length).toBeGreaterThan(1);
    expect(measureOffscreen(pages.map(bodyOf), SIZE).some((m) => m.overflows)).toBe(false);
    expect(
      pages.flatMap((p) => [...p.querySelectorAll("li")].map((li) => li.textContent?.trim())),
    ).toEqual(items);
  });

  test("a table keeps its columns as wide as their longest word, and code its lines", () => {
    const word = WORD.slice(0, 120);
    const table = pagesOf(`## T\n\n| Key | Value |\n|---|---|\n| ${word} | ${word} |`);
    const [key] = widths(table[0]!, "td");
    expect(key).toBeGreaterThan(SIZE.width / 2);
    // Too wide for a slide is said, not hidden.
    expect(measureOffscreen(table.map(bodyOf), SIZE).map((m) => m.overflows)).toEqual([true]);
    const code = pagesOf(`## C\n\n\`\`\`\n${WORD}\n\`\`\``)[0]!;
    document.body.append(code);
    const pre = code.querySelector("pre")!;
    expect(pre.scrollWidth).toBeGreaterThan(pre.clientWidth);
  });
});
