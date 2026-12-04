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

/**
 * Presents and waits until the deck has focus: reveal.js reads keys only
 * while it has focus. The deck once took focus only after full screen
 * answered, and an arrow pressed in between was lost (CI run 47270092860);
 * `usePresenting.ts` now focuses it as the view switches.
 */
async function present(page: Page, name = "Present") {
  await page.getByRole("button", { name }).click();
  await expect(app(page)).toHaveAttribute("data-view", "present");
  await expect(page.locator(".docwalk-deck-pane .reveal")).toBeFocused();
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

/**
 * Shows the hidden bar and returns the vertical middle of each item it shows.
 * Where the counter and the short mark stack (decision 194) their box is one
 * item. A 1 px box is text kept for screen readers only, not an item.
 */
async function barMiddles(page: Page): Promise<number[]> {
  await page.mouse.move(5, 200);
  await page.mouse.move(8, 202);
  await expect(app(page)).toHaveAttribute("data-chrome", "shown");
  return page.evaluate(() => {
    const head = document.querySelector(".docwalk-preview-head");
    if (!head) throw new Error("no bar");
    const count = head.querySelector(".docwalk-preview-count");
    const stacked = count !== null && getComputedStyle(count).display !== "contents";
    return [
      ...head.querySelectorAll(
        stacked
          ? "button, .docwalk-preview-count"
          : "button, strong, .docwalk-section-mark, .docwalk-section-mark-short",
      ),
    ]
      .filter((el) => el.checkVisibility({ checkVisibilityCSS: true }))
      .map((el) => el.getBoundingClientRect())
      .filter((b) => b.width > 1)
      .map((b) => b.top + b.height / 2);
  });
}

/** Whether `inner` lies within the top and bottom of the bar's Overview button, a 44 px control. */
async function withinRow(page: Page, inner: string): Promise<boolean> {
  const box = await page.locator(inner).boundingBox();
  const row = await page.locator(".docwalk-overview-trigger").boundingBox();
  if (!box || !row) throw new Error("no box");
  return box.y >= row.y - 0.5 && box.y + box.height <= row.y + row.height + 0.5;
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
    expect((await mark(page).boundingBox())?.width ?? 0).toBeGreaterThan(1);
    await expect(page.locator(".docwalk-preview-head .docwalk-section-mark-short")).toBeHidden();
    expect(oneRow(middles), JSON.stringify(middles)).toBe(true);
  });
});

const shortMark = (page: Page) => page.locator(".docwalk-preview-head .docwalk-section-mark-short");

/** What a screen reader finds in the bar: Playwright's accessibility tree of it. */
const barTree = (page: Page) => page.locator(".docwalk-preview-head").ariaSnapshot();

/**
 * A 1024x768 projector and phones on their side (decision 188): the full mark
 * does not fit the one row there, so the bar shows "3/8" in its place.
 */
for (const viewport of [
  { width: 1024, height: 768 },
  { width: 844, height: 390 },
  { width: 734, height: 343 },
  { width: 667, height: 375 },
]) {
  test.describe(`on a ${viewport.width}x${viewport.height} landscape screen`, () => {
    test.use({ viewport, hasTouch: viewport.width < 900 });

    test("the bar shows the short mark, names the full one, and keeps its one row (decisions 133, 188)", async ({
      page,
    }) => {
      await presentWindowed(page, WIDE_DOC);
      await page.keyboard.press("End");
      await expect(counter(page)).toHaveText("141 / 141");
      const middles = await barMiddles(page);
      // The room sees where the talk is; the widest numbers the bar holds still fit one row.
      await expect(shortMark(page)).toHaveText("140/140");
      await expect(shortMark(page)).toBeVisible();
      expect(oneRow(middles), JSON.stringify(middles)).toBe(true);
      // Under the counter, both lines inside the row's 44 px: the bar grows no taller.
      expect(await withinRow(page, ".docwalk-preview-head strong")).toBe(true);
      expect(await withinRow(page, ".docwalk-preview-head .docwalk-section-mark-short")).toBe(true);
      // A screen reader reads the words, not a fraction: the full text stays, out of sight.
      await expect(mark(page)).toHaveText("Section 140 of 140");
      expect((await mark(page).boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);
      const tree = await barTree(page);
      expect(tree).toContain("Section 140 of 140");
      expect(tree).not.toContain("140/140");
    });
  });
}

test.describe("on a phone on its side in Turkish", () => {
  test.use({ viewport: { width: 734, height: 343 }, hasTouch: true, locale: "tr-TR" });

  test("the short mark is the same fraction, and the full Turkish text stays the name", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error("refused"));
    });
    await page.goto(docLink(DOC));
    await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slayt/, {
      timeout: 30_000,
    });
    await present(page, "Sunum yap");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(current(page)).toHaveAttribute("data-docwalk-id", "long-middle");
    await barMiddles(page);
    await expect(shortMark(page)).toHaveText("2/3");
    await expect(shortMark(page)).toBeVisible();
    await expect(mark(page)).toHaveText("Bölüm 2 / 3");
    const tree = await barTree(page);
    expect(tree).toContain("Bölüm 2 / 3");
    expect(tree).not.toContain("2/3");
  });
});

test.describe("on a phone in portrait", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the mark shows in the bar and lies over none of the slide", async ({ page }) => {
    await presentWindowed(page, DOC);
    await page.keyboard.press("ArrowRight");
    await expect(mark(page)).toHaveText("Section 1 of 3");
    await expect(mark(page)).toBeVisible();
    // Portrait has room for the words (decision 183), so the short form stays out.
    await expect(page.locator(".docwalk-preview-head .docwalk-section-mark-short")).toBeHidden();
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
