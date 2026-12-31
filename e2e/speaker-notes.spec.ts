import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, ready, replaceSource } from "./helpers";

/**
 * Speaker notes (decision 79): the HTML comments of a section, shown in the
 * presenter window beside the slide they belong to and nowhere else. These
 * tests run the assembled app: the audience window, a real presenter popup
 * and the document view.
 */

const OPENING = "Start with the outage story, then slow down.";
const CLOSING = "Thank the on-call team by name.";
const COVER = "Welcome the room before anything else.";
const DIRECTIVE = "markdownlint-disable MD033";
const HOSTILE =
  '<img src=x onerror="window.noteOwned = 1"> </section><script>window.noteOwned = 2</script>';
// A long note, to make the panel scroll.
const LONG = Array.from({ length: 40 }, (_, i) => `Talking point ${i + 1}.`).join("\n");

const DOC = [
  `<!-- ${DIRECTIVE} -->`,
  "",
  `<!-- ${COVER} -->`,
  "",
  "# Notes talk",
  "",
  "Welcome.",
  "",
  "## Opening",
  "",
  `<!-- ${OPENING} -->`,
  "",
  "Visible opening text.",
  "",
  "## Middle",
  "",
  "Visible middle text, no note.",
  "",
  "## Hostile",
  "",
  `<!-- ${HOSTILE} -->`,
  "",
  "Visible hostile text.",
  "",
  "## Long",
  "",
  `<!--\n${LONG}\n-->`,
  "",
  "Visible long text.",
  "",
  "## Closing",
  "",
  `<!-- ${CLOSING} -->`,
  "",
  "Visible closing text.",
  "",
].join("\n");

const NOTE_TEXTS = [OPENING, CLOSING, COVER, DIRECTIVE, "Talking point 1."];

async function openPresenter(page: Page, context: BrowserContext): Promise<Page> {
  const popup = context.waitForEvent("page");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  await expect(presenter.getByText("Now", { exact: true })).toBeVisible({ timeout: 30_000 });
  return presenter;
}

/** Opens the document and waits for its deck: 6 sections; the comments above the cover open no slide. */
async function loadDoc(page: Page) {
  await ready(page, docLink(DOC));
  await expect(page.getByRole("option", { name: /Closing/ })).toBeVisible({ timeout: 30_000 });
}

const notes = (presenter: Page) => presenter.locator(".docwalk-presenter-note");
const nowTitle = (presenter: Page) =>
  presenter.locator(".docwalk-presenter-current .docwalk-presenter-title");

test("the presenter window shows the current slide's note and changes it with the slide", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await loadDoc(page);
  await page.getByRole("option", { name: /Opening/ }).click();
  const presenter = await openPresenter(page, context);
  await expect(nowTitle(presenter)).toHaveText("Opening", { timeout: 30_000 });
  await expect(notes(presenter)).toHaveText([OPENING]);

  // A slide without a note says so, and the panel stays.
  await presenter.getByRole("button", { name: "Next slide" }).click();
  await expect(nowTitle(presenter)).toHaveText("Middle");
  await expect(notes(presenter)).toHaveCount(0);
  await expect(presenter.locator(".docwalk-presenter-notes")).toContainText(
    "No notes for this slide.",
  );

  // The note is text: the markup in it came out as characters and did nothing.
  await presenter.getByRole("button", { name: "Next slide" }).click();
  await expect(nowTitle(presenter)).toHaveText("Hostile");
  await expect(notes(presenter)).toHaveText([HOSTILE]);
  await expect(
    presenter.locator(".docwalk-presenter-notes img, .docwalk-presenter-notes script"),
  ).toHaveCount(0);
  expect(
    await presenter.evaluate(() => (window as { noteOwned?: number }).noteOwned),
  ).toBeUndefined();

  // Going back brings the first note back, and the cover shows the comment above it.
  await presenter.getByRole("option", { name: /Opening/ }).click();
  await expect(notes(presenter)).toHaveText([OPENING]);
  await presenter.getByRole("option", { name: /Notes talk/ }).click();
  await expect(nowTitle(presenter)).toHaveText("Notes talk");
  await expect(notes(presenter)).toHaveText([COVER]);
});

test("the comments above the title open no slide: the deck and the presenter list start at the cover", async ({
  page,
  context,
}) => {
  // Decision 107: a markdownlint line above `# Title` used to open a blank
  // first slide, which the presenter list titled by its address.
  test.setTimeout(90_000);
  await loadDoc(page);
  await expect(page.locator(".docwalk-statusbar")).toContainText(/(^|\D)6 slides/);
  await expect(page.locator(".reveal .slides > section").first()).toHaveAttribute(
    "data-docwalk-id",
    "notes-talk",
  );
  const presenter = await openPresenter(page, context);
  const list = presenter.locator(".docwalk-presenter-item");
  await expect(list).toHaveCount(6);
  await expect(list.first()).toContainText("Notes talk", { timeout: 30_000 });
  await expect(presenter.getByRole("option", { name: /intro/ })).toHaveCount(0);
});

test("a comment between two thematic breaks opens no slide, and its note shows on the next one", async ({
  page,
  context,
}) => {
  // Decision 202: GitHub shows nothing between the two rules, and the deck
  // showed "Opening · continued" over nothing. Row 79 gives the note to the next slide.
  test.setTimeout(90_000);
  const between = "Pause here for questions.";
  const md = [
    "## Opening",
    "Visible opening text.",
    "---",
    `<!-- ${between} -->`,
    "---",
    "More opening text.",
    "## Closing",
    "Visible closing text.",
  ].join("\n\n");
  await ready(page, docLink(md));
  await expect(page.locator(".docwalk-statusbar")).toContainText(/(^|\D)3 slides/, {
    timeout: 30_000,
  });
  const ids = page.locator(".reveal .slides > section");
  await expect(ids).toHaveCount(3);
  expect(await ids.evaluateAll((all) => all.map((s) => s.getAttribute("data-docwalk-id")))).toEqual(
    ["opening", "opening-part-3", "closing"],
  );

  const presenter = await openPresenter(page, context);
  await expect(presenter.locator(".docwalk-presenter-item")).toHaveCount(3, { timeout: 30_000 });
  await expect(nowTitle(presenter)).toHaveText("Opening", { timeout: 30_000 });
  await expect(presenter.locator(".docwalk-presenter-notes")).toContainText(
    "No notes for this slide.",
  );
  await expect(notes(presenter)).toHaveCount(0);
  await presenter.getByRole("button", { name: "Next slide" }).click();
  await expect(notes(presenter)).toHaveText([between]);
});

test("print and PowerPoint take the notes of the slides on screen, not of text the deck has yet to show", async ({
  page,
}) => {
  // The deck waits for a pause in the typing before it rebuilds. A print in that
  // wait put the new text's notes on the old slides, and lost a renamed section's.
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.clock.install();
  const doc = (first: string, second: string, heading: string) =>
    `## Kept\n\n<!-- ${first} -->\n\nAlpha.\n\n## ${heading}\n\n<!-- ${second} -->\n\nBeta.\n`;
  await ready(page, docLink(doc("Old first.", "Old second.", "Before")));
  await expect(page.getByRole("button", { name: "Export" })).toBeEnabled();

  // With the clock stopped the deck cannot rebuild: the slides stay the old ones.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  await replaceSource(page, doc("New first.", "New second.", "After"));
  await expect(page.locator(".cm-content")).toContainText("New second.");
  await expect(page.locator(".reveal .slides")).not.toContainText("After");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Print with speaker notes" }).click();
  // The slides are collected on the click; the print itself waits on frames and timers.
  await page.clock.resume();

  const notes = page.frameLocator("iframe[data-docwalk-print]").locator(".docwalk-export-notes");
  await expect(notes).toHaveCount(2);
  await expect(notes.first()).toContainText("Old first.");
  await expect(notes.last()).toContainText("Old second.");
});

test("the presenter window takes the note of the slide on screen, not of text the deck has yet to show", async ({
  page,
  context,
}) => {
  // The window repeats its hello every 2 s. An answer inside the deck's rebuild wait carried
  // the new text, so a new note stood beside the slide the room still saw.
  test.setTimeout(90_000);
  await page.clock.install();
  const doc = (note: string, body: string) => `## Kept\n\n<!-- ${note} -->\n\n${body}\n`;
  const before = doc("Old note.", "Old body.");
  await ready(page, docLink(before));
  const presenter = await openPresenter(page, context);
  const preview = presenter.locator(".docwalk-presenter-current .docwalk-presenter-canvas");
  await expect(preview).toContainText("Old body.", { timeout: 30_000 });
  await expect(notes(presenter)).toHaveText(["Old note."]);

  // With the clock stopped the deck cannot rebuild: the slide stays the old one.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  await replaceSource(page, doc("New note.", "New body."));
  await expect(page.locator(".cm-content")).toContainText("New body.");
  await expect(page.locator(".reveal .slides")).toContainText("Old body.");
  // A listener of the window's own, made after the app's: it hears each state after the app.
  await presenter.evaluate(() => {
    const channel = new BroadcastChannel("docwalk-presenter");
    channel.addEventListener("message", (event) => {
      const data = (event as MessageEvent<{ type: string; markdown: string }>).data;
      if (data.type === "state") (window as { heard?: string }).heard = data.markdown;
    });
  });
  // The hello of the next heartbeat, sent by hand since the clock is stopped.
  await page.evaluate(() => {
    // BroadcastChannel is same-origin by construction and takes no target origin.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    new BroadcastChannel("docwalk-presenter").postMessage({ type: "hello" });
  });
  await expect
    .poll(() => presenter.evaluate(() => (window as { heard?: string }).heard))
    .toBe(before);
  await expect(notes(presenter)).toHaveText(["Old note."]);
  await expect(preview).toContainText("Old body.");

  // Once the deck shows the new text, the note and its slide change.
  await page.clock.resume();
  await expect(preview).toContainText("New body.", { timeout: 30_000 });
  await expect(notes(presenter)).toHaveText(["New note."]);
});

test("the audience deck and the document view never show a note, a directive or a comment", async ({
  page,
}) => {
  await loadDoc(page);
  const deck = await page.locator(".reveal").evaluate((el) => ({
    text: el.textContent ?? "",
    html: el.innerHTML,
  }));
  expect(deck.text).toContain("Visible opening text.");
  for (const hidden of NOTE_TEXTS) expect(deck.text).not.toContain(hidden);
  expect(deck.html).not.toContain("<!--");

  await page.getByRole("radio", { name: "Document" }).click();
  const pane = page.locator(".docwalk-document-pane");
  await expect(pane).toContainText("Visible opening text.");
  const doc = await pane.evaluate((el) => ({ text: el.textContent ?? "", html: el.innerHTML }));
  for (const hidden of NOTE_TEXTS) expect(doc.text).not.toContain(hidden);
  expect(doc.html).not.toContain("<!--");
  expect(await page.evaluate(() => (window as { noteOwned?: number }).noteOwned)).toBeUndefined();
});

test("a long note scrolls inside its panel and the slide keeps its size from slide to slide", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await loadDoc(page);
  await page.getByRole("option", { name: /Opening/ }).click();
  const presenter = await openPresenter(page, context);
  await expect(notes(presenter)).toHaveText([OPENING]);
  // The "Rendering previews" line above the stage takes room until the build is done.
  await expect(presenter.getByRole("status")).toBeEmpty({ timeout: 60_000 });
  const sizes = () =>
    presenter.evaluate(() => {
      // Runs in the page, so it cannot be moved out of this function.
      // oxlint-disable-next-line unicorn/consistent-function-scoping
      const box = (selector: string) => {
        const r = document.querySelector(selector)!.getBoundingClientRect();
        return [Math.round(r.width), Math.round(r.height)];
      };
      return {
        panel: box(".docwalk-presenter-notes"),
        frame: box(".docwalk-presenter-current .docwalk-presenter-frame"),
      };
    });
  const short = await sizes();

  await presenter.getByRole("option", { name: /Long/ }).click();
  await expect(notes(presenter)).toContainText(["Talking point 40."]);
  const long = await sizes();
  expect(long).toEqual(short);
  const panel = presenter.locator(".docwalk-presenter-notes");
  expect(await panel.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  // The page itself does not grow or scroll sideways.
  expect(
    await presenter.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.documentElement.scrollHeight <= innerHeight,
    ),
  ).toBe(true);
});

for (const scheme of ["light", "dark"] as const) {
  test(`on a narrow window in ${scheme} mode the notes stay readable and inside the page`, async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    await loadDoc(page);
    await page.getByRole("option", { name: /Opening/ }).click();
    const presenter = await openPresenter(page, context);
    await presenter.emulateMedia({ colorScheme: scheme });
    await presenter.setViewportSize({ width: 360, height: 700 });
    await expect(notes(presenter)).toHaveText([OPENING]);
    const note = notes(presenter);
    await note.scrollIntoViewIfNeeded();
    await expect(note).toBeInViewport();
    const fit = await presenter.evaluate(() => {
      const panel = document.querySelector<HTMLElement>(".docwalk-presenter-notes")!;
      const r = panel.getBoundingClientRect();
      const text = getComputedStyle(document.querySelector(".docwalk-presenter-note")!);
      // Runs in the page, so it cannot be moved out of this function.
      // oxlint-disable-next-line unicorn/consistent-function-scoping
      const luminance = (css: string) => {
        const [red = 0, green = 0, blue = 0] = (css.match(/[\d.]+/g) ?? []).map(Number).map((v) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      const [a, b] = [luminance(text.color), luminance(getComputedStyle(panel).backgroundColor)];
      return {
        right: r.right,
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
      };
    });
    expect(fit.right).toBeLessThanOrEqual(fit.width);
    expect(fit.scrollWidth).toBeLessThanOrEqual(fit.width);
    expect(fit.contrast).toBeGreaterThanOrEqual(4.5);
  });
}
