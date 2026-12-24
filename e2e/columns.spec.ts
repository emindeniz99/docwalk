import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { CORS, docLink, fakeRelay, ready } from "./helpers";

/**
 * Text beside a diagram (decision 203) in the built app. The rule itself is
 * tested in src/deck/columns.browser.test.ts; here real Mermaid diagrams go
 * through every place that shows a slide. Nothing sends the layout from one
 * to the other: each works it out from the document, so each must arrive at
 * the same picture, or a presenter's mark lands on other words. A diagram that
 * fills its page (decision 214) is worked out the same way.
 */

/** One column needs two pages for "Status rules": the diagram moves to a second one. */
const DOC = `# Parcel tracker

## Status rules

Events arrive late and out of order, so the projector sorts by scan time and applies these rules:

- _Delivered_ wins over everything except _returned_.
- A scan older than the current status changes nothing on the page, but it is kept.
- Two scans of one kind within a minute count as one.

\`\`\`mermaid
flowchart TB
  A[Announced] --> T[In transit] --> O[Out for delivery] --> D[Delivered] --> R[Returned] --> E[Closed]
\`\`\`

## Start here

1. The rules above, as a table.
`;
/** Its one diagram ends the page. */
const GROWN = `## Parcel life

\`\`\`mermaid
flowchart TB
  P[Parcel] --> Q[Depot] --> S[Van] --> U[Door] --> V[Signature] --> W[Archive]
\`\`\`

## After

Text.
`;
const RAW = "https://raw.githubusercontent.com/acme/docs/main/parcels.md";
const link = (hash: string, query = "") => `/?src=${encodeURIComponent(RAW)}${query}#${hash}`;

test.beforeEach(({ context }) =>
  context.route(RAW, (route) =>
    route.fulfill({ contentType: "text/plain; charset=utf-8", headers: CORS, body: DOC }),
  ),
);

const deckSlide = (page: Page, id = "status-rules") =>
  page.locator(`.reveal .slides > section[data-docwalk-id="${id}"] > .docwalk-slide`);

interface Placed {
  columns: string | undefined;
  /** Left, top, width and height of each block of the body and of the diagram's SVG, in slide units. */
  boxes: Record<string, number[]>;
}

/** Where a copy of the slide places its blocks, whatever size the copy is shown at. */
function placed(slide: Locator): Promise<Placed> {
  return slide.evaluate((el) => {
    const o = el.getBoundingClientRect();
    const k = 1280 / o.width;
    const body = el.querySelector<HTMLElement>(".docwalk-slide-body")!;
    const boxes: Record<string, number[]> = {};
    for (const block of [...body.children, body.querySelector("figure svg")!]) {
      const r = block.getBoundingClientRect();
      boxes[block.localName] = [r.left - o.left, r.top - o.top, r.width, r.height].map(
        (n) => n * k,
      );
    }
    return { columns: body.dataset["columns"], boxes };
  });
}

/** The same blocks at the same places, to one slide pixel: a thumbnail's boxes are rounded at its own scale. */
async function expectSamePlaces(copy: Locator, deck: Placed) {
  const there = await placed(copy);
  expect(there.columns).toBe(deck.columns);
  expect(Object.keys(there.boxes)).toEqual(Object.keys(deck.boxes));
  for (const [block, box] of Object.entries(deck.boxes)) {
    for (const [i, n] of box.entries())
      expect(Math.abs(there.boxes[block]![i]! - n), `${block} ${i}`).toBeLessThanOrEqual(1);
  }
}

async function openColumns(page: Page): Promise<Placed> {
  await ready(page, link("status-rules/1"));
  await expect(page.locator(".docwalk-statusbar")).toContainText(/(?<!\d)3 slides/);
  const deck = await placed(deckSlide(page));
  expect(deck.columns).toBe("end");
  const [textLeft, , textWidth] = deck.boxes["ul"]!;
  expect(deck.boxes["svg"]![0]).toBeGreaterThan(textLeft! + textWidth!);
  return deck;
}

test("a link to the page a section no longer has opens its last page", async ({ page }) => {
  await ready(page, link("status-rules/2"));
  await expect(page).toHaveURL(/#status-rules\/1$/);
  await expect(page.locator(".reveal .slides > section.present")).toHaveAttribute(
    "data-docwalk-id",
    "status-rules",
  );
});

test("the overview, the HTML file and the print view place the blocks where the deck does", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const deck = await openColumns(page);

  await page.locator(".reveal").focus();
  await page.keyboard.press("o");
  const thumbnail = page.locator(".docwalk-overview-canvas .docwalk-slide", {
    hasText: "Status rules",
  });
  await expect(thumbnail).toBeVisible();
  await expectSamePlaces(thumbnail, deck);
  await page.keyboard.press("Escape");

  const exportAs = async (item: string) => {
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await exportAs("Print or save as PDF");
  const printed = page
    .frameLocator("iframe[data-docwalk-print]")
    .locator(".docwalk-export-page .docwalk-slide", { hasText: "Status rules" });
  await expect(printed).toHaveCount(1);
  await expectSamePlaces(printed, deck);

  const download = page.waitForEvent("download");
  await exportAs("Download HTML");
  const html = await readFile(await (await download).path(), "utf8");
  const file = await page.context().newPage();
  await file.setContent(html);
  const exported = file.locator(".docwalk-slide", { hasText: "Status rules" });
  await expectSamePlaces(exported, deck);
  // As the browser lays it out for paper.
  await file.emulateMedia({ media: "print" });
  await expectSamePlaces(exported, deck);
});

test("the presenter window places the blocks where the deck does", async ({ page, context }) => {
  const deck = await openColumns(page);
  const popup = context.waitForEvent("page");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  const now = presenter.locator(".docwalk-slide", { hasText: "Status rules" }).first();
  await expect(now.locator("figure svg")).toBeVisible({ timeout: 30_000 });
  await expectSamePlaces(now, deck);
});

test("a diagram that fills its page fills it in the overview, the HTML file and the presenter window too", async ({
  page,
  context,
}) => {
  await ready(page, docLink(GROWN));
  const slide = deckSlide(page, "parcel-life");
  await expect(slide.locator(".docwalk-slide-body")).toHaveAttribute("data-grown", "");
  const deck = await placed(slide);
  // More than the 60% of the body a diagram stops at when anything may follow it.
  expect(deck.boxes["svg"]![3]).toBeGreaterThan(450);

  await page.locator(".reveal").focus();
  await page.keyboard.press("o");
  const copies = page.locator(".docwalk-overview-canvas .docwalk-slide");
  await expectSamePlaces(copies.filter({ hasText: "Parcel life" }), deck);
  await page.keyboard.press("Escape");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Download HTML" }).click();
  const html = await readFile(await (await download).path(), "utf8");
  const file = await context.newPage();
  await file.setContent(html);
  await expectSamePlaces(file.locator(".docwalk-slide", { hasText: "Parcel life" }), deck);

  const popup = context.waitForEvent("page");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  const now = presenter.locator(".docwalk-slide", { hasText: "Parcel life" }).first();
  await expect(now.locator("figure svg")).toBeVisible({ timeout: 30_000 });
  await expectSamePlaces(now, deck);
});

async function followUrl(presenter: Page): Promise<string> {
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  return dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
}

test("a follower on a portrait phone shows the same slide, columns included", async ({
  page,
  context,
}) => {
  await fakeRelay(context);
  const deck = await openColumns(page);
  const url = await followUrl(page);
  const follower = await context.newPage();
  await follower.setViewportSize({ width: 390, height: 844 });
  await ready(follower, url);
  const slide = follower.locator(".reveal .slides > section.present > .docwalk-slide");
  await expect(slide).toContainText("Status rules");
  await expectSamePlaces(slide, deck);
  // The whole slide is on the phone's screen, scaled down, not laid out again for its width.
  const box = (await slide.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(391);
  expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
});

/** The marks a viewer can see: every visited slide keeps its own surface. */
const marks = (page: Page) => page.locator(".docwalk-annotate-draw > *").filter({ visible: true });

/** Rewrites the one saved record's fingerprint and returns the one it had. */
const refingerprint = (page: Page, print: string) =>
  page.evaluate(async (text) => {
    // Runs in the page, so it cannot use a helper from this file.
    // oxlint-disable-next-line unicorn/consistent-function-scoping
    const done = <T>(req: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        req.addEventListener("success", () => resolve(req.result));
        req.addEventListener("error", () => reject(req.error!));
      });
    const db = await done(indexedDB.open("docwalk-marks"));
    const store = db
      .transaction(db.objectStoreNames[0]!, "readwrite")
      .objectStore(db.objectStoreNames[0]!);
    const records = (await done(store.getAll())) as { text: string }[];
    if (records.length !== 1) throw new Error(`${records.length} saved records`);
    const before = records[0]!.text;
    await done(store.put({ ...records[0], text }));
    db.close();
    return before;
  }, print);

/** 32-bit FNV-1a over the slide's text alone: a one-column slide's fingerprint, before and since decision 203. */
const oneColumnFingerprint = (page: Page) =>
  deckSlide(page)
    .locator(".docwalk-slide-body")
    .evaluate((body) => {
      const copy = body.cloneNode(true) as Element;
      for (const style of copy.querySelectorAll("style")) style.remove();
      let h = 0x811c9dc5;
      for (const c of copy.textContent ?? "") h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
      return (h >>> 0).toString(16);
    });

test("a mark saved on the slide with columns comes back; one saved on it in one column does not", async ({
  page,
}) => {
  await openColumns(page);
  await page.getByRole("radio", { name: "Pen" }).click();
  const layer = (await page.locator(".docwalk-annotate").boundingBox())!;
  await page.mouse.move(layer.x + layer.width * 0.1, layer.y + layer.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(layer.x + layer.width * 0.3, layer.y + layer.height * 0.4, { steps: 12 });
  await page.mouse.up();
  await page.getByRole("radio", { name: "Pen" }).click();
  await expect(marks(page)).toHaveCount(1);

  const reload = async () => {
    await page.reload();
    await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slides?/, {
      timeout: 30_000,
    });
    await expect(page.locator(".docwalk-annotate")).toBeAttached();
  };
  await reload();
  await expect(marks(page)).toHaveCount(1);

  // The same words, but the mark was drawn where one column had them.
  const old = await oneColumnFingerprint(page);
  const saved = await refingerprint(page, old);
  expect(saved).not.toBe(old);
  await reload();
  // The document still has its record: the menu offers to delete it.
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete saved marks…" })).toBeVisible();
  await expect(marks(page)).toHaveCount(0);
});

const diagramIsBelowList = (scope: Locator) =>
  scope.evaluate((el) => {
    const list = el.querySelector("ul")!.getBoundingClientRect();
    return el.querySelector("figure svg")!.getBoundingClientRect().top >= list.bottom;
  });

test("the map and the document view keep one column", async ({ page }) => {
  await ready(page, link("status-rules/1", "&view=map"));
  const frame = page
    .getByRole("region", { name: "Map", exact: true })
    .locator('[data-map-frame="status-rules"]');
  await expect(frame.locator("figure svg")).toBeVisible();
  expect(await diagramIsBelowList(frame)).toBe(true);
  await expect(frame.locator("[data-columns]")).toHaveCount(0);

  await page.getByRole("radio", { name: "Document" }).click();
  const doc = page.locator(".docwalk-document");
  await expect(doc.locator("figure svg")).toBeVisible();
  expect(await diagramIsBelowList(doc)).toBe(true);
});

test("the diagram beside the text opens the focus view, and its tour follows the edges", async ({
  page,
}) => {
  await openColumns(page);
  const figure = deckSlide(page).locator("figure");
  await figure.click();
  const view = page.locator(".docwalk-focus");
  await expect(view.locator("svg g.node")).toHaveCount(6);
  await page.keyboard.press("t");
  const status = view.locator(".docwalk-tour-status");
  await expect(status).toContainText("Node 1 of 6.");
  await page.keyboard.press("ArrowRight");
  await expect(status).toContainText("Linked to: Announced, Out for delivery.");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  // Closing gives the diagram its focus back, on the page with columns.
  await expect(figure).toBeFocused();
});

test("a comment marker stands at the end of the title above the columns", async ({ page }) => {
  await openColumns(page);
  await page.getByRole("button", { name: /^Comments/ }).click();
  const panel = page.getByRole("complementary", { name: "Comments" });
  // A new comment is about the slide's own heading.
  await expect(panel.getByRole("button", { name: /About$/ })).toContainText("Status rules");
  await panel.getByRole("textbox", { name: "New comment" }).fill("Which rule wins?");
  await panel.getByRole("button", { name: "Add comment" }).click();
  await panel.getByRole("button", { name: "Close comments" }).click();

  const marker = page
    .locator(".docwalk-deck-pane")
    .getByRole("button", { name: "1 comment on “Status rules”" });
  await expect(marker).toBeVisible();
  /** The gap after the title's last letter and the distance from its middle line. */
  const offset = async () => {
    const box = (await marker.boundingBox())!;
    const line = await deckSlide(page)
      .locator("h2")
      .evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return { right: r.right, middle: r.top + r.height / 2 };
      });
    return { x: box.x - line.right, y: Math.abs(box.y + box.height / 2 - line.middle) };
  };
  await expect
    .poll(async () => {
      const { x, y } = await offset();
      return x > 0 && x <= 9 && y < 1;
    })
    .toBe(true);
});
