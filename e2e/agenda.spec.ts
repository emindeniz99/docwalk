import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready, SHORT_DOC } from "./helpers";

/**
 * The agenda slide and the section progress mark (decision 183). Both come
 * from the document's sections, never from new Markdown (rule 1), and both
 * switches are this browser's choice: they persist in `localStorage`, stay
 * out of the link, and leave the Markdown as the author wrote it. The tests
 * run the assembled app, so every surface that reads the deck has to agree.
 */

const LONG_TEXT = Array.from({ length: 30 }, (_, i) => `Point ${i + 1} of the middle part.`).join(
  "\n\n",
);

/** A cover and three sections; the middle one is long enough for more than one page. */
const DOC = [
  "# Team talk",
  "",
  "Why we meet.",
  "",
  "## Opening",
  "",
  "First words.",
  "",
  "## Long middle",
  "",
  LONG_TEXT,
  "",
  "## Closing",
  "",
  "Last words.",
  "",
].join("\n");

const AGENDA_KEY = "docwalk.agendaSlide";
const NO_PROGRESS_KEY = "docwalk.hideSectionProgress";

const app = (page: Page) => page.locator(".docwalk-app");
const mark = (page: Page) => page.locator(".docwalk-preview-head .docwalk-section-mark");
const counter = (page: Page) => page.locator(".docwalk-preview-head strong");
const current = (page: Page) => page.locator(".reveal .slides > section.present");

/** Section ids the deck holds, once each, in order. */
const deckSections = (page: Page) =>
  page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll(".reveal .slides > section[data-docwalk-id]")].map((s) =>
        s.getAttribute("data-docwalk-id"),
      ),
    ),
  ]);

/** The agenda's entries, from every one of its pages, in order. */
const agendaEntries = (page: Page) =>
  page.locator('.reveal .slides > section[data-docwalk-id="Agenda"] ol > li').allTextContents();

/** Opens `DOC` as the draft, once: a reload keeps what the app saved, not this seed. */
async function openDraft(page: Page, query = "") {
  await page.addInitScript((markdown) => {
    if (sessionStorage.getItem("agenda-spec-seeded")) return;
    sessionStorage.setItem("agenda-spec-seeded", "1");
    localStorage.setItem("docwalk.draft", JSON.stringify({ markdown, source: { kind: "paste" } }));
  }, DOC);
  await ready(page, `/${query}`);
}

const draftText = (page: Page) =>
  page.evaluate(() => {
    const raw = localStorage.getItem("docwalk.draft");
    return raw ? (JSON.parse(raw) as { markdown: string }).markdown : null;
  });

async function toggleInMoreMenu(page: Page, name: string) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitemcheckbox", { name }).click();
  await page.keyboard.press("Escape");
}

async function present(page: Page) {
  await page.getByRole("button", { name: "Present" }).click();
  await expect(app(page)).toHaveAttribute("data-view", "present");
}

test("the agenda switch adds a slide after the cover that lists the chosen sections, and the Markdown never changes", async ({
  page,
}) => {
  await openDraft(page, "?sections=team-talk,opening,closing");
  expect(await deckSections(page)).toEqual(["team-talk", "opening", "closing"]);

  await toggleInMoreMenu(page, "Show an agenda slide");
  // The chosen sections only, in document order; the cover is the talk's title, no step of it.
  await expect
    .poll(() => deckSections(page))
    .toEqual(["team-talk", "Agenda", "opening", "closing"]);
  expect(await agendaEntries(page)).toEqual(["Opening", "Closing"]);
  await expect(page.locator(".docwalk-outline-title")).toHaveText([
    "Team talk",
    "Agenda",
    "Opening",
    "Closing",
  ]);

  // The agenda has an address of its own (rule 7), and a reload keeps the switch and the slide.
  await page.getByRole("option", { name: /^Agenda/ }).click();
  await expect.poll(() => new URL(page.url()).hash).toBe("#Agenda/1");
  await page.reload();
  await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slides/, { timeout: 30_000 });
  await expect(current(page)).toHaveAttribute("data-docwalk-id", "Agenda");
  expect(await agendaEntries(page)).toEqual(["Opening", "Closing"]);

  // Viewer state lives in this browser, never in the link or in the document (rule 1).
  expect(await page.evaluate((key) => localStorage.getItem(key), AGENDA_KEY)).toBe("true");
  expect(new URL(page.url()).search).not.toMatch(/agenda/i);
  expect(await draftText(page)).toBe(DOC);
  await expect(page.locator(".cm-content")).not.toContainText("Agenda");

  await toggleInMoreMenu(page, "Show an agenda slide");
  await expect.poll(() => deckSections(page)).toEqual(["team-talk", "opening", "closing"]);
  await page.reload();
  await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slides/, { timeout: 30_000 });
  expect(await deckSections(page)).toEqual(["team-talk", "opening", "closing"]);
  expect(await page.evaluate((key) => localStorage.getItem(key), AGENDA_KEY)).toBeNull();
  expect(await draftText(page)).toBe(DOC);
});

test("an export carries the agenda while it is on: what you present is what you print", async ({
  page,
}) => {
  // Exports read the deck's own pages (decisions 9 and 100), so the agenda reaches the
  // file with the chosen sections on it and the skipped one left off.
  await openDraft(page, "?sections=team-talk,opening,closing");
  await toggleInMoreMenu(page, "Show an agenda slide");
  await expect.poll(() => deckSections(page)).toContain("Agenda");
  const trigger = page.getByRole("button", { name: "Export" });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download HTML" }).click();
  const html = await readFile(await (await download).path(), "utf8");
  const agenda = html.split('class="docwalk-export-page"').find((p) => p.includes(">Agenda</h2>"));
  expect(agenda).toContain("Opening");
  expect(agenda).toContain("Closing");
  expect(agenda).not.toContain("Long middle");
  const slides = Number(/\/\s*(\d+)/.exec((await counter(page).textContent()) ?? "")?.[1]);
  expect((html.match(/class="docwalk-export-page"/g) ?? []).length).toBe(slides);
});

test("the progress mark counts sections, not pages, and follows the slides", async ({ page }) => {
  await ready(page, docLink(DOC));
  await present(page);
  // The cover is the talk's title, no section of it.
  await expect(current(page)).toHaveAttribute("data-docwalk-id", "team-talk");
  await expect(mark(page)).toHaveCount(0);

  await page.keyboard.press("ArrowRight");
  await expect(mark(page)).toHaveText("Section 1 of 3");
  await page.keyboard.press("ArrowRight");
  await expect(current(page)).toHaveAttribute("data-docwalk-id", "long-middle");
  await expect(mark(page)).toHaveText("Section 2 of 3");
  // The middle section's second page is still the second section: pages are the counter's job.
  await page.keyboard.press("ArrowRight");
  await expect(current(page)).toHaveAttribute("data-page", "2");
  await expect(counter(page)).toHaveText(/^4 \/ \d+$/);
  await expect(mark(page)).toHaveText("Section 2 of 3");
  await page.keyboard.press("End");
  await expect(mark(page)).toHaveText("Section 3 of 3");
  await page.keyboard.press("ArrowLeft");
  await expect(mark(page)).toHaveText("Section 2 of 3");

  // reveal.js announces each slide already; the mark is text in the bar, no second live region.
  const live = await mark(page).evaluate(
    (el) => el.closest('[aria-live], [role="status"], [role="alert"], [role="log"]') !== null,
  );
  expect(live).toBe(false);
});

test("the progress mark counts the chosen sections, and its switch persists in this browser", async ({
  page,
}) => {
  await openDraft(page, "?sections=team-talk,opening,closing");
  await present(page);
  await page.keyboard.press("ArrowRight");
  await expect(mark(page)).toHaveText("Section 1 of 2");
  await page.keyboard.press("ArrowRight");
  await expect(current(page)).toHaveAttribute("data-docwalk-id", "closing");
  await expect(mark(page)).toHaveText("Section 2 of 2");
  await page.keyboard.press("Escape");
  await expect(app(page)).not.toHaveAttribute("data-view", "present");

  await toggleInMoreMenu(page, "Show section progress when presenting");
  await present(page);
  await expect(current(page)).toHaveAttribute("data-docwalk-id", "closing");
  await expect(mark(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slides/, { timeout: 30_000 });
  await present(page);
  await page.keyboard.press("End");
  await expect(current(page)).toHaveAttribute("data-docwalk-id", "closing");
  await expect(mark(page)).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), NO_PROGRESS_KEY)).toBe("true");
  expect(new URL(page.url()).search).not.toMatch(/progress/i);
  expect(await draftText(page)).toBe(DOC);
});

/** 140 sections: three-digit numbers, the widest mark and counter the bar holds. */
const WIDE_DOC = [
  "# Wide talk",
  "",
  "Intro.",
  "",
  ...Array.from({ length: 140 }, (_, i) => `## Section title ${i + 1}\n\nText ${i + 1}.\n`),
].join("\n");

/**
 * Presents in the window, as on an iPhone: headless Firefox really enters
 * fullscreen, at 1366 px whatever the viewport, so a width test refuses it.
 */
async function presentWindowed(page: Page, markdown: string) {
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error("refused"));
  });
  await ready(page, docLink(markdown));
  await present(page);
}

/** Shows the hidden bar and returns the vertical middle of each item it shows. */
async function barMiddles(page: Page): Promise<number[]> {
  await page.mouse.move(5, 200);
  await page.mouse.move(8, 202);
  await expect(app(page)).toHaveAttribute("data-chrome", "shown");
  return page.evaluate(() => {
    const head = document.querySelector(".docwalk-preview-head");
    if (!head) throw new Error("no bar");
    return [...head.querySelectorAll("button, strong, .docwalk-section-mark")]
      .filter((el) => el.checkVisibility({ checkVisibilityCSS: true }))
      .map((el) => {
        const b = el.getBoundingClientRect();
        return b.top + b.height / 2;
      });
  });
}

/** One row: every item's middle on one line, give or take rounding. */
const oneRow = (middles: number[]) => Math.max(...middles) - Math.min(...middles) <= 2;

test.describe("on a landscape head of 1120 px", () => {
  test.use({ viewport: { width: 1120, height: 700 } });

  test("the mark shares the bar's one row, three-digit numbers included", async ({ page }) => {
    // The bar lies over the top of the slide when it shows (decision 77); a second
    // row would cover more of it. The mark must fit the row it joins.
    await presentWindowed(page, WIDE_DOC);
    await page.keyboard.press("End");
    await expect(mark(page)).toHaveText("Section 140 of 140");
    await expect(counter(page)).toHaveText("141 / 141");
    const middles = await barMiddles(page);
    await expect(mark(page)).toBeVisible();
    expect(oneRow(middles), JSON.stringify(middles)).toBe(true);
  });
});

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 667, height: 375 },
]) {
  test.describe(`on a ${viewport.width}x${viewport.height} landscape screen`, () => {
    test.use({ viewport, hasTouch: viewport.width < 700 });

    test("the mark leaves the bar, which keeps its one row (decision 133)", async ({ page }) => {
      await presentWindowed(page, WIDE_DOC);
      await page.keyboard.press("End");
      const middles = await barMiddles(page);
      await expect(mark(page)).toHaveCount(1);
      await expect(mark(page)).toBeHidden();
      expect(oneRow(middles), JSON.stringify(middles)).toBe(true);
    });
  });
}

test.describe("on a phone in portrait", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the mark shows in the bar and lies over none of the slide", async ({ page }) => {
    await presentWindowed(page, DOC);
    await page.keyboard.press("ArrowRight");
    await expect(mark(page)).toHaveText("Section 1 of 3");
    await expect(mark(page)).toBeVisible();
    const markBox = await mark(page).boundingBox();
    const slideBox = await current(page).boundingBox();
    if (!markBox || !slideBox) throw new Error("no mark or slide");
    expect(markBox.y + markBox.height).toBeLessThanOrEqual(slideBox.y);
  });
});

/** A presenter with a room open on `SHORT_DOC`, and a follower on its follow link. */
async function room(context: BrowserContext) {
  await fakeRelay(context);
  const presenter = await context.newPage();
  // A short document: its #doc= link fits the relay's frame for followers.
  await ready(presenter, docLink(SHORT_DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  const follower = await context.newPage();
  await ready(follower, followUrl);
  return { presenter, follower };
}

test("a follower adds the agenda when the presenter shows it, so it never stands still", async ({
  context,
}) => {
  test.setTimeout(90_000);
  const { presenter, follower } = await room(context);
  // The room's messages carry no switch: the follower builds the whole document as before.
  await expect(counter(follower)).toHaveText(/^\d+ \/ 3$/);

  await toggleInMoreMenu(presenter, "Show an agenda slide");
  await expect.poll(() => deckSections(presenter)).toContain("Agenda");
  // The follower shares this browser's storage, and still waits for the presenter's address.
  await expect(counter(follower)).toHaveText(/^\d+ \/ 3$/);

  await presenter.getByRole("option", { name: /^Agenda/ }).click();
  await expect(current(follower)).toHaveAttribute("data-docwalk-id", "Agenda", { timeout: 20_000 });
  await expect(counter(follower)).toHaveText("2 / 4");
  expect(await agendaEntries(follower)).toEqual(["First point", "Second point"]);
});

test("the presenter window previews the agenda the audience sees", async ({ page, context }) => {
  test.setTimeout(90_000);
  await openDraft(page, "?sections=team-talk,opening,closing");
  await toggleInMoreMenu(page, "Show an agenda slide");
  await expect.poll(() => deckSections(page)).toContain("Agenda");
  await page.getByRole("option", { name: /^Agenda/ }).click();

  const popup = context.waitForEvent("page");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  const now = presenter.locator(".docwalk-presenter-current");
  await expect(now.locator(".docwalk-presenter-title")).toHaveText("Agenda", { timeout: 30_000 });
  // The bridge sends the chosen addresses only, and the preview lists those sections.
  await expect(now.locator('section[data-docwalk-id="Agenda"] ol > li')).toHaveText([
    "Opening",
    "Closing",
  ]);
});
