import { expect, type Page, test } from "@playwright/test";
import { CORS, docLink, docTitle, outline, ready, replaceSource } from "./helpers";

/**
 * Front matter through the app (decision 217): an ADR's metadata used to be
 * its first slide, and its first section in the outline.
 */

const TEXT = "# Use Postgres\n\n## Context\n\nWe need a database.\n\n## Decision\n\nPostgres.\n";
const ADR = `---\nstatus: superseded\ndate: 2026-01-02\n---\n\n${TEXT}`;

const titles = async (page: Page) => (await outline(page)).map((entry) => entry.split("\n")[0]);

test("an ADR opens on its title, with the addresses it has without the block", async ({ page }) => {
  await ready(page, docLink(ADR));
  await expect(docTitle(page)).toHaveText("Use Postgres");
  expect(await titles(page)).toEqual(["Use Postgres", "Context", "Decision"]);
  const slides = page.locator(".reveal .slides > section[data-docwalk-id]");
  expect(
    await slides.evaluateAll((s) => s.map((e) => (e as HTMLElement).dataset["docwalkId"])),
  ).toEqual(["use-postgres", "context", "decision"]);
  await expect(slides.filter({ hasText: "superseded" })).toHaveCount(0);
});

test("the document view opens on the table, and the map's first frame has it", async ({ page }) => {
  await ready(page, docLink(ADR));
  await page.getByRole("radio", { name: "Document" }).click();
  const pane = page.locator(".docwalk-document-pane");
  const table = pane.getByRole("table", { name: "Document information" });
  await expect(table).toBeInViewport();
  await expect(table.getByRole("row", { name: "status superseded" })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: "date" })).toBeVisible();

  await page.getByRole("radio", { name: "Map" }).click();
  const frames = page.locator(".docwalk-map-frame");
  await expect(frames).toHaveCount(3);
  await expect(frames.first().locator(".docwalk-front-matter")).toBeInViewport();
  await expect(page.locator(".docwalk-map-frame .docwalk-front-matter")).toHaveCount(1);
});

test("a link to the slide the block used to make opens the first slide", async ({ page }) => {
  const src = "https://raw.githubusercontent.com/o/r/main/adr.md";
  await page.route(src, (route) => route.fulfill({ body: ADR, headers: CORS }));
  const first = page.locator(".reveal .slides > section.present");
  await ready(page, `/?src=${encodeURIComponent(src)}#status-superseded-date-2026-01-02/1`);
  await expect(first).toHaveAttribute("data-docwalk-id", "use-postgres");
});

test("closing the block while typing takes its slide away", async ({ page }) => {
  await ready(page, docLink(TEXT));
  await replaceSource(page, `---\nstatus: accepted\n\n${TEXT}`);
  await expect.poll(() => titles(page)).toHaveLength(4);
  await replaceSource(page, `---\nstatus: accepted\n---\n\n${TEXT}`);
  await expect.poll(() => titles(page)).toEqual(["Use Postgres", "Context", "Decision"]);
});
