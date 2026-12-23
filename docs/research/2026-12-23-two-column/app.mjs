// The prototype inside the real app: links, marks, exports, presenter window,
// overview, focus view and reading order. See ../2026-12-23-two-column.md.
//
//   node docs/research/2026-12-23-two-column/app.mjs
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { port, serve } from "./server.mjs";

const RAW = "https://raw.githubusercontent.com/acme/docs/main/overview.md";
const text = readFileSync(new URL("./fixtures/architecture-overview.md", import.meta.url), "utf8");
const PART = "https://raw.githubusercontent.com/acme/docs/main/part.md";
const partText = `# Doc\n\n## Notes\n\nFirst part.\n\n---\n\n${text.slice(text.indexOf("Events arrive late"), text.indexOf("## Deployment"))}`;
const url = (hash, extra = "", src = RAW) =>
  `http://localhost:${port}/?src=${encodeURIComponent(src)}${extra}#${hash}`;

const server = await serve({ app: true });
const browser = await chromium.launch({ channel: "chromium" });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  serviceWorkers: "block",
});
for (const [src, body] of [
  [RAW, text],
  [PART, partText],
])
  await context.route(src, (route) =>
    route.fulfill({
      contentType: "text/plain; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body,
    }),
  );
const say = (name, value) => console.log(`${name}: ${JSON.stringify(value)}`);

/** Opens `hash` in a new tab and waits until the deck has reported its slides. */
async function open(hash, extra, src) {
  const page = await context.newPage();
  page.on("pageerror", (e) => console.error("page error:", e.message));
  await page.goto(url(hash, extra, src));
  await page.waitForFunction(
    () => /\d+ slides?/.test(document.querySelector(".docwalk-statusbar")?.textContent ?? ""),
    null,
    { timeout: 90_000 },
  );
  return page;
}
const address = (page) => page.evaluate(() => location.hash);
/** The body, title, first text and diagram boxes of a page, relative to the slide, unscaled. */
const boxes = (scope) =>
  scope.evaluate((slide) => {
    const o = slide.getBoundingClientRect();
    const k = 1280 / o.width;
    const b = (el) => {
      const r = el.getBoundingClientRect();
      return [r.left - o.left, r.top - o.top, r.width, r.height].map((n) => Math.round(n * k));
    };
    return {
      columns: slide.querySelector(".docwalk-slide-body").dataset.columns ?? null,
      text: b(slide.querySelector("p:not(.docwalk-overflow)")),
      svg: b(slide.querySelector("figure svg")),
    };
  });
const slideOf = (page, id) =>
  page.locator(`.reveal section[data-docwalk-id="${id}"] .docwalk-slide`).first();

async function draw(page) {
  await page.getByRole("radio", { name: "Pen" }).click();
  const r = await page.locator(".docwalk-annotate").boundingBox();
  await page.mouse.move(r.x + r.width * 0.05, r.y + r.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.6, { steps: 12 });
  await page.mouse.up();
  await page.getByRole("radio", { name: "Pen" }).click();
}
const marks = (page) =>
  page.locator(".docwalk-annotate-draw > *").filter({ visible: true }).count();

try {
  // Links. Status rules has two pages in one column and one side by side.
  const one = await open("status-rules/2", "&onecolumn");
  say("one column, link to status-rules/2 shows", await address(one));
  await one.close();
  const page = await open("status-rules/2");
  say("two columns, link to status-rules/2 shows", await address(page));
  const deck = await boxes(slideOf(page, "status-rules"));
  say("deck", deck);

  // A part after a thematic break has no heading, so no anchor to fall back on.
  const part = await open("notes-part-2/2", "", PART);
  say("two columns, link to the part notes-part-2/2 shows", await address(part));
  await part.close();
  const partOne = await open("notes-part-2/2", "&onecolumn", PART);
  say("one column, the same link shows", await address(partOne));
  await partOne.close();

  // Reading order: what a screen reader walks.
  say(
    "order",
    await slideOf(page, "status-rules").evaluate((el) =>
      [...el.querySelector(".docwalk-slide-body").children].map((c) => c.tagName),
    ),
  );

  // HTML export.
  const trigger = page.getByRole("button", { name: "Export" });
  const download = page.waitForEvent("download");
  await trigger.click();
  await page.getByRole("menuitem", { name: "Download HTML" }).click();
  const html = await readFile(await (await download).path(), "utf8");
  const file = await context.newPage();
  await file.setContent(html);
  const exported = file.locator(".docwalk-slide", { hasText: "Status rules" }).last();
  say("HTML export", await boxes(exported));
  await file.close();

  // PNG export: one file a page. PNG_DIR keeps them for a look.
  const files = [];
  page.on("download", (d) => files.push(d));
  await trigger.click();
  await page.getByRole("menuitem", { name: "Download PNG images" }).click();
  for (let i = 0; i < 600 && files.length < 8; i++) await page.waitForTimeout(100);
  say("PNG export, files", files.length);
  if (process.env.PNG_DIR)
    for (const f of files) await f.saveAs(`${process.env.PNG_DIR}/${f.suggestedFilename()}`);

  // Overview and focus view.
  await page.locator(".reveal").focus();
  await page.keyboard.press("o");
  const thumb = page
    .locator(".docwalk-overview-canvas .docwalk-slide", { hasText: "Status rules" })
    .last();
  await thumb.waitFor();
  say("overview", await boxes(thumb));
  await page.keyboard.press("Escape");
  await slideOf(page, "status-rules").locator("figure").press("Enter");
  say("focus view opens", await page.locator(".docwalk-focus svg").first().isVisible());
  await page.keyboard.press("Escape");

  // Presenter window.
  const popup = context.waitForEvent("page");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  const now = presenter.locator(".docwalk-slide", { hasText: "Status rules" }).first();
  await now.locator("figure svg").waitFor({ timeout: 60_000 });
  say("presenter window", await boxes(now));
  await presenter.close();
  await page.close();

  // Saved marks: one drawn in one column, then the same document side by side.
  const drawn = await open("data-model/1", "&onecolumn");
  await draw(drawn);
  await drawn.waitForTimeout(500);
  say("marks in one column", await marks(drawn));
  await drawn.close();
  const reopened = await open("data-model/1");
  await reopened.waitForTimeout(500);
  say("the same marks after the layout changed", await marks(reopened));
  await reopened.close();
} finally {
  await browser.close();
  await server.close();
}
