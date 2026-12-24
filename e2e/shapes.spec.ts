import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * Rectangle and ellipse (decision 110), highlighter and straight line
 * (decision 205) across real pages. The shapes travel as two corners in slide units, so a follower of another size must
 * draw the same box; the eraser has to reach them through drauu's index
 * (`getTotalLength` on <rect> and <ellipse>, which Chromium implements and
 * Firefox and WebKit must be checked for in CI).
 */

const DOC = ["# Shapes talk", "", "## One", "", "Alpha.", "", "## Two", "", "Beta.", ""].join("\n");

const DRAW = ".docwalk-annotate-draw[data-active='true']";

/** One drag across the presenter's overlay, corner to corner, as fractions of it. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const r = await page.locator(".docwalk-annotate").boundingBox();
  if (!r) throw new Error("annotation overlay missing");
  await page.mouse.move(r.x + r.width * from[0], r.y + r.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * to[0], r.y + r.height * to[1], { steps: 14 });
  await page.mouse.up();
}

/** Attributes of an element as numbers. */
async function numbers(el: Locator, names: string[]) {
  return el.evaluate((node, list) => list.map((name) => Number(node.getAttribute(name))), names);
}

/** The box of a shape as fractions of the slide: on the presenter in overlay pixels, on a follower in 1280 by 720 units. */
async function box(el: Locator, kind: "rect" | "ellipse", frame: { w: number; h: number }) {
  if (kind === "rect") {
    const [x, y, w, h] = await numbers(el, ["x", "y", "width", "height"]);
    return [x! / frame.w, y! / frame.h, w! / frame.w, h! / frame.h];
  }
  const [cx, cy, rx, ry] = await numbers(el, ["cx", "cy", "rx", "ry"]);
  return [cx! / frame.w, cy! / frame.h, rx! / frame.w, ry! / frame.h];
}

/** The overlay's own size in px. The deck scales the stage, so this is not its bounding box. */
async function overlaySize(page: Page) {
  return page.locator(".docwalk-annotate").evaluate((el) => ({
    w: (el as HTMLElement).offsetWidth,
    h: (el as HTMLElement).offsetHeight,
  }));
}

async function openPresenterRoom(context: BrowserContext) {
  const presenter = await context.newPage();
  await ready(presenter, docLink(DOC));
  await expect(presenter.locator(".docwalk-outline-item")).toHaveCount(3);
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  await presenter.locator(".docwalk-outline-item").first().click();
  await expect(presenter.locator(".docwalk-preview-head strong")).toHaveText("1 / 3");
  return { presenter, followUrl };
}

test("a follower draws the presenter's rectangle and ellipse in the same box, and the eraser removes them on both", async ({
  context,
}) => {
  await fakeRelay(context);
  const { presenter, followUrl } = await openPresenterRoom(context);
  const follower = await context.newPage();
  await follower.setViewportSize({ width: 900, height: 600 });
  await ready(follower, followUrl);
  await expect(follower.locator(".docwalk-preview-head strong")).toHaveText("1 / 3");

  // Dragged bottom-right to top-left on purpose: the box is the same either way.
  await presenter.getByRole("radio", { name: "Rectangle" }).click();
  await drag(presenter, [0.6, 0.6], [0.2, 0.3]);
  await presenter.getByRole("radio", { name: "Ellipse" }).click();
  await drag(presenter, [0.65, 0.3], [0.9, 0.7]);

  const mine = {
    rect: presenter.locator(`${DRAW} rect`),
    ellipse: presenter.locator(`${DRAW} ellipse`),
  };
  const theirs = {
    rect: follower.locator(".docwalk-mirror rect[data-mark]"),
    ellipse: follower.locator(".docwalk-mirror ellipse[data-mark]"),
  };
  await expect(mine.rect).toHaveCount(1);
  await expect(theirs.rect).toHaveCount(1);
  await expect(theirs.ellipse).toHaveCount(1);

  const size = await overlaySize(presenter);
  const slide = { w: 1280, h: 720 };
  for (const kind of ["rect", "ellipse"] as const) {
    const expected = await box(mine[kind], kind, size);
    await expect
      .poll(async () => {
        const actual = await box(theirs[kind], kind, slide);
        return Math.max(...actual.map((n, i) => Math.abs(n - expected[i]!)));
      })
      .toBeLessThan(0.01);
  }

  // The eraser crosses the rectangle's top edge, clear of the ellipse.
  await presenter.getByRole("radio", { name: "Eraser" }).click();
  await drag(presenter, [0.4, 0.2], [0.4, 0.4]);
  await expect(mine.rect).toHaveCount(0);
  await expect(theirs.rect).toHaveCount(0);
  await expect(theirs.ellipse).toHaveCount(1);
  await expect(mine.ellipse).toHaveCount(1);
});

test("a drawn ellipse is saved and comes back after a reload", async ({ page }) => {
  await ready(page, "/#summary/1");
  await page.getByRole("radio", { name: "Ellipse" }).click();
  await drag(page, [0.2, 0.3], [0.6, 0.7]);
  await expect(page.locator(`${DRAW} ellipse`)).toHaveCount(1);
  const before = await box(page.locator(`${DRAW} ellipse`), "ellipse", await overlaySize(page));

  await page.reload();
  await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slides?/, {
    timeout: 30_000,
  });
  const ellipse = page.locator(`${DRAW} ellipse`);
  await expect(ellipse).toHaveCount(1);
  const after = await box(ellipse, "ellipse", await overlaySize(page));
  after.forEach((n, i) => expect(Math.abs(n - before[i]!)).toBeLessThan(0.01));

  // The eraser reaches a restored shape, so a reload does not freeze marks in place.
  await page.getByRole("radio", { name: "Eraser" }).click();
  await drag(page, [0.4, 0.2], [0.4, 0.4]);
  await expect(ellipse).toHaveCount(0);
});

/**
 * The colours of a box of the page as the screen shows them: rows of
 * `[r, g, b]`, one per CSS px, whatever drew them.
 */
async function pixels(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const png = (await page.screenshot({ clip, scale: "css" })).toString("base64");
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, image.width, image.height);
    return Array.from({ length: image.width * image.height }, (_, i) =>
      [0, 1, 2].map((channel) => bytes[4 * i + channel]!),
    );
  }, png);
}

/** The colour of one spot of `frame`, as fractions of its box. */
async function colourAt(page: Page, frame: Locator, [x, y]: [number, number]) {
  const box = await frame.boundingBox();
  if (!box) throw new Error("no frame");
  const at = { x: Math.round(box.x + box.width * x), y: Math.round(box.y + box.height * y) };
  const [colour] = await pixels(page, { ...at, width: 1, height: 1 });
  return colour!;
}

/** WCAG 2 contrast between the lightest and the darkest of these colours. */
function contrast(colours: number[][]): number {
  const luminance = colours.map((colour) => {
    const [r, g, b] = colour.map((n) => {
      const s = n / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  });
  return (Math.max(...luminance) + 0.05) / (Math.min(...luminance) + 0.05);
}

/** A path's box as [x, y, width, height] in its own units, without the stroke's width. */
const bbox = (el: Locator) =>
  el.evaluate((node) => {
    const { x, y, width, height } = (node as SVGPathElement).getBBox();
    return [x, y, width, height];
  });

/** One highlighter stroke that runs right, turns up and comes back down across its own first leg. */
async function crossingStroke(page: Page) {
  const r = await page.locator(".docwalk-annotate").boundingBox();
  if (!r) throw new Error("annotation overlay missing");
  const to = (x: number, y: number) =>
    page.mouse.move(r.x + r.width * x, r.y + r.height * y, { steps: 10 });
  await to(0.2, 0.8);
  await page.mouse.down();
  await to(0.8, 0.8);
  await to(0.8, 0.6);
  await to(0.5, 0.6);
  await to(0.5, 0.95);
  await page.mouse.up();
}
/** On the first leg, clear of the crossing, and where the stroke crosses it. */
const LEG: [number, number] = [0.35, 0.8];
const CROSSING: [number, number] = [0.5, 0.8];
/** The accent (--dw-color-primary) at 20% on the white slide. */
const TINT = [250, 221, 213];
const isTint = (colour: number[]) => colour.every((n, i) => Math.abs(n - TINT[i]!) <= 3);

test("a highlighter stroke tints once, also where it crosses itself, on the presenter, a follower and in the exported file (decision 205)", async ({
  context,
}) => {
  await fakeRelay(context);
  const { presenter, followUrl } = await openPresenterRoom(context);
  const follower = await context.newPage();
  await follower.setViewportSize({ width: 900, height: 600 });
  await ready(follower, followUrl);
  await expect(follower.locator(".docwalk-preview-head strong")).toHaveText("1 / 3");

  await presenter.getByRole("radio", { name: "Highlighter" }).click();
  await crossingStroke(presenter);
  await expect(presenter.locator(`${DRAW} > path`)).toHaveCount(1);
  const theirs = follower.locator('.docwalk-mirror path[data-tool="highlighter"]');
  await expect(theirs).toHaveCount(1);
  // The stroke reaches a follower in chunks; the last one ends near the bottom.
  await expect
    .poll(async () => {
      const [, y, , height] = await bbox(theirs);
      return y! + height!;
    })
    .toBeGreaterThan(0.94 * 720);

  for (const [page, frame] of [
    [presenter, presenter.locator(".docwalk-annotate")],
    [follower, follower.locator(".docwalk-mirror")],
  ] as const) {
    for (const spot of [LEG, CROSSING]) {
      const colour = await colourAt(page, frame, spot);
      expect(isTint(colour), `${colour} at ${spot}`).toBe(true);
    }
  }

  // The file, as a browser prints it: the same tint from the same numbers.
  await presenter.getByRole("button", { name: "Export" }).click();
  const download = presenter.waitForEvent("download");
  await presenter.getByRole("menuitem", { name: "Download HTML" }).click();
  const html = await readFile(await (await download).path(), "utf8");
  const file = await context.newPage();
  await file.emulateMedia({ media: "print" });
  await file.setViewportSize({ width: 1400, height: 800 });
  await file.setContent(html);
  const overlay = file.locator("svg.docwalk-export-marks");
  await expect(overlay).toHaveCount(1);
  await overlay.scrollIntoViewIfNeeded();
  for (const spot of [LEG, CROSSING]) {
    const colour = await colourAt(file, overlay, spot);
    expect(isTint(colour), `${colour} at ${spot} in the file`).toBe(true);
  }
  await file.close();

  // The eraser across the first leg takes the stroke from both screens.
  await presenter.getByRole("radio", { name: "Eraser" }).click();
  await drag(presenter, [0.3, 0.7], [0.3, 0.9]);
  await expect(presenter.locator(`${DRAW} > path`)).toHaveCount(0);
  await expect(theirs).toHaveCount(0);
});

test("text under each colour of the highlighter reads at 4.5:1 or better, and the stroke is back after a reload (decision 205)", async ({
  page,
}) => {
  // One slide: a shared link opens at its first after a reload.
  await ready(page, docLink("## One\n\nHHHHHHHH HHHHHHHH\n"));
  const line = page.locator(".reveal .slides > section.present p", { hasText: "HHH" });
  await expect(line).toBeVisible();
  const box = (await line.boundingBox())!;
  const overlay = (await page.locator(".docwalk-annotate").boundingBox())!;
  const middle = (box.y + box.height / 2 - overlay.y) / overlay.height;
  const start = (box.x - overlay.x) / overlay.width;
  const highlights = page.locator(`${DRAW} > path`);
  // The first letters: all under the stroke, clear of its round ends.
  const letters = { x: box.x + 10, y: box.y + box.height / 2 - 4, width: 40, height: 8 };
  const bare = contrast(await pixels(page, letters));

  await page.getByRole("radio", { name: "Highlighter" }).click();
  for (const colour of ["Vermilion", "Blue", "Ink"]) {
    await page.getByRole("radio", { name: colour }).click({ force: true });
    await drag(page, [start - 0.02, middle], [start + 0.3, middle]);
    await expect(highlights).toHaveCount(1);
    await page.mouse.move(overlay.x + 4, overlay.y + overlay.height - 4);
    const covered = contrast(await pixels(page, letters));
    expect(covered, colour).toBeGreaterThanOrEqual(4.5);
    // Lower than without the stroke, so the letters read here do lie under it.
    expect(covered, colour).toBeLessThan(bare);
    if (colour !== "Ink") await page.keyboard.press("ControlOrMeta+z");
    if (colour !== "Ink") await expect(highlights).toHaveCount(0);
  }

  const before = await bbox(highlights);
  await page.reload();
  await expect(highlights).toHaveCount(1, { timeout: 30_000 });
  await expect(highlights).toHaveAttribute("opacity", "0.2");
  const after = await bbox(highlights);
  after.forEach((n, i) => expect(Math.abs(n - before[i]!)).toBeLessThanOrEqual(2));
});

test("S and Shift draw a level line that a follower sees, and the eraser takes it from both (decision 205)", async ({
  context,
}) => {
  await fakeRelay(context);
  const { presenter, followUrl } = await openPresenterRoom(context);
  const follower = await context.newPage();
  await ready(follower, followUrl);
  await expect(follower.locator(".docwalk-preview-head strong")).toHaveText("1 / 3");

  await presenter.locator(".reveal").focus();
  await presenter.keyboard.press("s");
  await expect(presenter.getByRole("radio", { name: "Line" })).toBeChecked();
  await presenter.keyboard.down("Shift");
  await drag(presenter, [0.2, 0.7], [0.8, 0.75]);
  await presenter.keyboard.up("Shift");

  const mine = presenter.locator(`${DRAW} > line`);
  const theirs = follower.locator(".docwalk-mirror line[data-mark]");
  await expect(mine).toHaveCount(1);
  await expect(mine).not.toHaveAttribute("marker-end");
  await expect(theirs).toHaveCount(1);
  const [x1, y1, x2, y2] = await numbers(theirs, ["x1", "y1", "x2", "y2"]);
  expect(y2).toBe(y1);
  expect(Math.abs(x1! / 1280 - 0.2)).toBeLessThan(0.01);
  expect(Math.abs(x2! / 1280 - 0.8)).toBeLessThan(0.01);
  expect(await theirs.evaluate((el) => getComputedStyle(el).stroke)).toBe("rgb(229, 83, 45)");

  await presenter.keyboard.press("e");
  await drag(presenter, [0.4, 0.6], [0.41, 0.85]);
  await expect(mine).toHaveCount(0);
  await expect(theirs).toHaveCount(0);
});

test("H and S do nothing inside a diagram's focus view, which has no pen (decision 205)", async ({
  page,
}) => {
  await ready(page, docLink("# Talk\n\n```mermaid\nflowchart LR\n  A --> B\n```\n"));
  await page.locator(".reveal .slides > section.present .docwalk-diagram").click();
  const view = page.locator(".docwalk-focus");
  await expect(view).toBeVisible();
  await page.keyboard.press("h");
  await page.keyboard.press("s");
  await expect(view).toBeVisible();
  await expect(page.locator(".docwalk-annotate")).toHaveAttribute("data-mode", "off");
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  // Back on the slide the same key picks the tool.
  await page.locator(".reveal").focus();
  await page.keyboard.press("h");
  await expect(page.locator(".docwalk-annotate")).toHaveAttribute("data-mode", "highlighter");
});

test("forced colours choose the highlighter's tint, so Ink does not vanish on a black canvas (decision 205)", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await ready(page, "/#summary/1");
  await page.getByRole("radio", { name: "Ink" }).click({ force: true });
  await page.getByRole("radio", { name: "Highlighter" }).click();
  await drag(page, [0.2, 0.8], [0.6, 0.8]);
  const { stroke, highlight, forced } = await page.locator(`${DRAW} > path`).evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "Highlight";
    document.body.append(probe);
    return {
      stroke: getComputedStyle(el).stroke,
      highlight: getComputedStyle(probe).color,
      forced: matchMedia("(forced-colors: active)").matches,
    };
  });
  // Playwright's WebKit has no forced colours to turn on; there the stroke keeps its own.
  expect(stroke).toBe(forced ? highlight : "rgb(23, 24, 28)");
});

test("forced colours still show which pen colour is which", async ({ page }) => {
  // The dot's fill is its whole meaning, and forced colours painted all three like their chips:
  // three blank squares.
  await page.emulateMedia({ forcedColors: "active" });
  await ready(page, "/#summary/1");
  const dots = page.locator(".docwalk-annotate-swatch-dot");
  await expect(dots).toHaveCount(3);
  const painted: number[][] = [];
  for (const dot of await dots.all()) {
    // What is on the screen, not the computed style, which each engine reports its own way.
    const picture = (await dot.screenshot()).toString("base64");
    painted.push(
      await page.evaluate(async (data) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
        context.drawImage(image, 0, 0);
        return [...context.getImageData(image.width / 2, image.height / 2, 1, 1).data].slice(0, 3);
      }, picture),
    );
  }
  // Vermilion, blue and ink, as on any screen.
  const [vermilion, blue, ink] = painted as [number[], number[], number[]];
  expect(vermilion[0]).toBeGreaterThan(vermilion[2]! + 60);
  expect(blue[2]).toBeGreaterThan(blue[0]! + 60);
  expect(Math.max(...ink)).toBeLessThan(60);
});

test("the toolbar fits a 390 px wide phone, with the shapes, the highlighter and the line in More tools", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "/#summary/1");
  // On a phone the deck is behind the Preview switch.
  await page.getByRole("radio", { name: "Preview" }).click();
  await page.getByRole("button", { name: "More tools" }).click();
  const menu = page.getByRole("menu", { name: "More tools" });
  for (const name of [/^Rectangle/, /^Ellipse/, /^Line/])
    await expect(menu.getByRole("menuitemradio", { name })).toBeVisible();
  await menu.getByRole("menuitemradio", { name: /^Highlighter/ }).click();
  await expect(page.getByRole("button", { name: "More tools: Highlighter" })).toBeVisible();
  const toolbar = await page.getByRole("toolbar", { name: "Annotate" }).boundingBox();
  expect(toolbar).not.toBeNull();
  expect(toolbar!.x + toolbar!.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
