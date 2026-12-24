import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * Diagram labels are set in the slides' own font (decision 213), in every
 * place that shows a diagram. Mermaid sized the boxes for that font, so a copy
 * that falls back to another one runs its words over the edges.
 */
const DOC = `# Ödeme

## Akış

\`\`\`mermaid
flowchart LR
  A[Ödeme isteği alındı] --> B{Bakiye yeterli mi?} -->|Evet| C[(İşlem günlüğü)]
\`\`\`

## Son

Bitti.
`;

interface Drawing {
  viewBox: string;
  /** Each label's text, first font and length in the diagram's own units, whatever size the copy is shown at. */
  labels: [string, string, number][];
}

const drawing = (svg: Locator): Promise<Drawing> =>
  svg.evaluate((el) => ({
    viewBox: el.getAttribute("viewBox") ?? "",
    labels: [...el.querySelectorAll<SVGTextElement>("text")]
      .filter((t) => t.textContent.trim())
      .map((t) => [
        t.textContent.trim(),
        getComputedStyle(t).fontFamily.split(",")[0]!.replaceAll('"', ""),
        Math.round(t.getComputedTextLength()),
      ]),
  }));

const deckSvg = (page: Page) => page.locator(".reveal .slides figure.docwalk-diagram svg");

/** The same diagram, label for label, to two units: an engine rounds text at the size it shows it. */
async function expectSameDrawing(copy: Locator, deck: Drawing) {
  await expect(copy).toBeAttached({ timeout: 30_000 });
  const there = await drawing(copy);
  expect(there.viewBox).toBe(deck.viewBox);
  expect(there.labels.map((l) => l.slice(0, 2))).toEqual(deck.labels.map((l) => l.slice(0, 2)));
  for (const [i, [text, , length]] of deck.labels.entries())
    expect(Math.abs(there.labels[i]![2] - length), `${text}`).toBeLessThanOrEqual(2);
}

test("every copy of a diagram shows its labels in the slides' font, at the measured width", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await ready(page, docLink(DOC));
  const deck = await drawing(deckSvg(page));
  expect(deck.labels.map((l) => l[1])).toEqual(deck.labels.map(() => "Inter Variable"));

  const popup = context.waitForEvent("page");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  await expectSameDrawing(presenter.locator("figure.docwalk-diagram svg").first(), deck);
  await presenter.close();

  const exportAs = async (item: string) => {
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await exportAs("Print or save as PDF");
  await expectSameDrawing(
    page.frameLocator("iframe[data-docwalk-print]").locator("figure.docwalk-diagram svg"),
    deck,
  );
  const download = page.waitForEvent("download");
  await exportAs("Download HTML");
  const html = await readFile(await (await download).path(), "utf8");
  const file = await context.newPage();
  await file.setContent(html);
  await file.evaluate(() => document.fonts.ready);
  await expectSameDrawing(file.locator("figure.docwalk-diagram svg"), deck);
  await file.close();

  await page.getByRole("radio", { name: "Map" }).click();
  await expectSameDrawing(page.locator("[data-map-frame] figure.docwalk-diagram svg"), deck);
  await page.getByRole("radio", { name: "Document" }).click();
  const figure = page.locator(".docwalk-document figure.docwalk-diagram");
  await expectSameDrawing(figure.locator("svg"), deck);
  await figure.click();
  await expectSameDrawing(page.locator(".docwalk-focus svg:has(g.node)"), deck);
});

test("a device whose own fonts are wider draws the same diagram", async ({ page, context }) => {
  await ready(page, docLink(DOC));
  const here = await drawing(deckSvg(page));

  // Stands in for a phone or a Linux machine: the names Mermaid asks for by itself hold another font.
  const other = await context.newPage();
  await other.addInitScript(() =>
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = ["trebuchet ms", "verdana", "arial", "Open Sans"]
        .map(
          (name) =>
            `@font-face { font-family: "${name}"; src: local("Courier New"), local("Liberation Mono"), local("DejaVu Sans Mono"); }`,
        )
        .join("\n");
      document.head.append(style);
    }),
  );
  await ready(other, docLink(DOC));
  expect(await drawing(deckSvg(other))).toEqual(here);
});

test("a diagram drawn before its font came is drawn again in it", async ({ page, context }) => {
  await ready(page, docLink(DOC));
  const here = await drawing(deckSvg(page));
  expect(here.labels.map((l) => l[1])).toContain("Inter Variable");

  const slow = await context.newPage();
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await slow.route(/\.woff2$/, async (route) => {
    await held;
    await route.continue();
  });
  await ready(slow, docLink(DOC));
  const early = await drawing(deckSvg(slow));
  // Boxes sized for the fallback hold text that stays in the fallback.
  expect(early.labels.map((l) => l[1])).not.toContain("Inter Variable");

  release();
  await expect.poll(() => drawing(deckSvg(slow)), { timeout: 15_000 }).toEqual(here);
});
