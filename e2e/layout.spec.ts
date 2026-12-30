import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, SHORT_DOC } from "./helpers";

/**
 * The header and the stage at the two widths the app is designed for
 * (DESIGN.md, Layout): a laptop and a phone. Overflowing headers and
 * unscaled decks look fine in every unit test and only show in a real page.
 */

const VIEWS = ["edit", "document", "map"] as const;

async function headerFits(page: Page) {
  const header = page.locator(".docwalk-toolbar");
  const { scrollWidth, clientWidth } = await header.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

test("at 1440 px every header action sits on one row", async ({ page }) => {
  await ready(page);
  await headerFits(page);
  const box = await page.locator(".docwalk-toolbar").boundingBox();
  expect(box?.height ?? 0).toBeLessThan(80);
});

test("at 1280 px the header holds Edit, Document and Map without widening the page", async ({
  page,
}) => {
  // Decision 142 adds a third view choice; a laptop's header is already two rows wide here.
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);
  await headerFits(page);
  for (const name of ["Edit", "Document", "Map"])
    await expect(page.getByRole("radio", { name, exact: true })).toBeInViewport({ ratio: 1 });
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

// Between a phone and a laptop the actions did not fit their row: "Map" ("Harita") was cut off, and
// under 720 px, and at 320 px, the last buttons stood past the edge of the window.
test("on a narrow window every header action is whole, in both languages", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  for (const locale of ["en", "tr"]) {
    await page.evaluate((l) => localStorage.setItem("docwalk.locale", l), locale);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator(".docwalk-export-trigger")).toBeEnabled();
    for (const width of [320, 641, 720, 768]) {
      await page.setViewportSize({ width, height: 800 });
      // Read in one go, and again until it holds: the search button leaves as the header narrows.
      const cutOff = () =>
        page.locator(".docwalk-toolbar").evaluate((bar) => {
          const group = bar.querySelector(".docwalk-segmented")!;
          const names = group.scrollWidth > group.clientWidth ? ["the views"] : [];
          for (const button of bar.querySelectorAll("button")) {
            const { left, right, width } = button.getBoundingClientRect();
            if (width > 0 && (left < 0 || right > innerWidth))
              names.push(button.getAttribute("aria-label") ?? button.innerText);
          }
          return names;
        });
      await expect.poll(cutOff, { message: `${locale} ${width}` }).toEqual([]);
    }
  }
});

// Between about 1290 and 1470 px Present stood alone on a second row.
test("Present shares its row with the other buttons, in both languages", async ({ page }) => {
  await ready(page, docLink(SHORT_DOC));
  for (const locale of ["en", "tr"]) {
    await page.evaluate((l) => localStorage.setItem("docwalk.locale", l), locale);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    for (const width of [1280, 1366, 1440, 1536]) {
      await page.setViewportSize({ width, height: 800 });
      const tops = () =>
        page
          .locator(".docwalk-toolbar :is(.docwalk-export-trigger, .docwalk-present)")
          .evaluateAll((all) => new Set(all.map((b) => b.getBoundingClientRect().top)).size);
      await expect.poll(tops, { message: `${locale} ${width}` }).toBe(1);
    }
    // A common laptop has room for one row.
    await page.setViewportSize({ width: 1440, height: 800 });
    const height = () => page.locator(".docwalk-toolbar").evaluate((bar) => bar.clientHeight);
    await expect.poll(height).toBeLessThan(80);
  }
});

// At 1440 px the label did not give way, and "Ctrl K" stood on the button's border and past it.
test("the search button keeps its key hint inside, in both languages", async ({ page }) => {
  await ready(page);
  for (const locale of ["en", "tr"]) {
    await page.evaluate((l) => localStorage.setItem("docwalk.locale", l), locale);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    for (const width of [1100, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const gap = await page.locator(".docwalk-palette-trigger").evaluate((button) => {
        const hint = button.querySelector("kbd")!.getBoundingClientRect();
        return button.getBoundingClientRect().right - hint.right;
      });
      expect(gap, `${locale} at ${width} px`).toBeGreaterThanOrEqual(8);
    }
  }
});

test("on a 390 px phone the header fits, actions keep their names, and targets are 44 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  await headerFits(page);
  // Icon-only on a phone, but still named for screen readers and voice control.
  for (const name of ["Open file", "Share", "Export", "More actions", "Present"]) {
    const control = page.getByRole("button", { name, exact: true });
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    // Firefox reports a 44 px box at a fractional offset as 43.999998 px;
    // allow that float error, not a smaller target.
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44 - 0.01);
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(44 - 0.01);
  }
  // The palette trigger and theme move into the overflow menu instead of disappearing.
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Jump to slide or command" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /^Theme/ })).toBeVisible();
});

// The header keeps its title on one line and cuts it with an ellipsis, but the app's own column
// grew to the whole title, 770 px on a phone, and clipped Share, Export and Present away.
for (const [locale, title, present] of [
  ["en", "A long title: payment platform redesign and the move to the new data centre", "Present"],
  [
    "tr",
    "Uzun bir başlık: Ödeme altyapısının yeniden tasarımı ve veri merkezine taşınması",
    "Sunum yap",
  ],
] as const) {
  for (const width of [390, 360]) {
    test(`a long title leaves the header within a ${width} px phone, in ${locale}`, async ({
      page,
    }) => {
      await page.addInitScript((l) => localStorage.setItem("docwalk.locale", l), locale);
      await page.setViewportSize({ width, height: 844 });
      await page.goto(docLink(`# ${title}\n\nIntro.\n\n## One\n\nText.\n`));
      await expect(page.locator(".docwalk-statusbar")).toContainText(/2 (slides|slayt)/);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      for (const [i, view] of VIEWS.entries()) {
        // The three views, by order: their names are translated.
        await page.locator(".docwalk-toolbar-actions [role=radio]").nth(i).click();
        await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", view);
        await headerFits(page);
        for (const control of await page
          .locator(".docwalk-toolbar :is(button, [role=radio])")
          .all())
          await expect(control).toBeInViewport({ ratio: 1 });
        const right = await page
          .locator(":is(.docwalk-toolbar, .docwalk-main, .docwalk-statusbar)")
          .evaluateAll((parts) => Math.max(...parts.map((el) => el.getBoundingClientRect().right)));
        expect(right, view).toBeLessThanOrEqual(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
      await expect(page.getByRole("button", { name: present, exact: true })).toBeInViewport({
        ratio: 1,
      });
      // The whole title is still there to be read, cut by the eye only.
      await expect(page.locator(".docwalk-doc-title > strong")).toHaveText(title);
    });
  }
}

test("presenting on a phone scales the slide to the screen instead of reveal's scroll view", async ({
  page,
}) => {
  // reveal.js switches to a stacked scroll view below 435 px, which showed
  // every slide at full size: pages measured for 1280x720 spilled off-screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  await page.getByRole("button", { name: "Present" }).click();
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
  await expect(page.locator(".reveal-viewport.reveal-scroll, .reveal.reveal-scroll")).toHaveCount(
    0,
  );
  // The slide must fit the window it is presented in. That is 390 px in
  // Chromium and WebKit, but headless Firefox sizes a fullscreen page to its
  // own 1366 px screen and ignores the emulated phone, so compare against the
  // window (polled: the fullscreen resize lands after the view flips).
  const overhang = () =>
    page.evaluate(() => {
      const slide = document.querySelector(".reveal .slides > section.present");
      return (slide?.getBoundingClientRect().width ?? Infinity) - innerWidth;
    });
  await expect.poll(overhang).toBeLessThanOrEqual(0);
});

test("on a phone the edit view switches between source and a visible slide preview", async ({
  page,
}) => {
  // A phone has no room for the source and the deck side by side, and the
  // stacked layout used to leave the deck far below the editor, where nobody
  // saw the slide they were writing. Preview must put the slide on screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  const app = page.locator(".docwalk-app");
  await expect(app).toHaveAttribute("data-pane", "source");
  await expect(page.locator(".cm-content")).toBeVisible();
  await expect(page.locator(".docwalk-deck-pane")).toBeHidden();

  await page.getByRole("radio", { name: "Preview" }).click();
  await expect(app).toHaveAttribute("data-pane", "preview");
  await expect(page.locator(".docwalk-source")).toBeHidden();
  const slide = page.locator(".reveal .slides > section.present");
  // Wholly inside the window and above the status bar, without scrolling.
  await expect
    .poll(async () => {
      const box = await slide.boundingBox();
      const bar = await page.locator(".docwalk-statusbar").boundingBox();
      return !!box && !!bar && box.y >= 0 && box.y + box.height <= bar.y && box.width > 300;
    })
    .toBe(true);
  // The switch stays reachable above the pane it controls.
  await expect(page.getByRole("radio", { name: "Source" })).toBeInViewport();

  await page.getByRole("radio", { name: "Source" }).click();
  await expect(page.locator(".cm-content")).toBeInViewport();
  await expect(page.locator(".docwalk-deck-pane")).toBeHidden();
});

// Where the tools fit at the mouse control height, 38 px, they keep it
// (DESIGN.md, Layout); a narrower preview sets them at 32 px.
for (const [width, height, size] of [
  [1440, 900, 38],
  [1280, 800, 32],
] as const) {
  test(`with the comments panel open at ${width} px the annotation toolbar stays on one row`, async ({
    page,
  }) => {
    // The comments panel narrows the deck pane to 498 px at 1440 px and 402 px
    // at 1280 px. The toolbar used to wrap its undo and clear buttons onto a
    // row of their own, pushing the slide down and splitting a group the
    // presenter reads as one strip (decision 108).
    await page.setViewportSize({ width, height });
    await ready(page);
    await page.getByRole("button", { name: /^Comments/ }).click();
    await expect(page.getByRole("complementary", { name: "Comments" })).toBeVisible();
    const pane = await page.locator(".docwalk-deck-pane").boundingBox();
    const controls = await page
      .locator(".docwalk-preview-head")
      .locator(".docwalk-annotate-button, .docwalk-annotate-swatch")
      .evaluateAll((els) =>
        els
          .filter((el) => el.getBoundingClientRect().height > 0)
          .map((el) => {
            const box = el.getBoundingClientRect();
            const tool = el.closest(".docwalk-stage-tools") !== null;
            return {
              tool,
              top: Math.round(box.top),
              right: box.right,
              width: box.width,
              height: box.height,
            };
          }),
      );
    const tops = controls.filter((c) => c.tool).map((c) => c.top);
    // Fourteen controls need 524 px even at 32 px, so at these widths
    // Highlighter, Line, Rectangle, Ellipse, Whiteboard and Clear marks wait in
    // the More tools menu: four tools, three colours, undo and that menu
    // (decisions 110 and 205).
    expect(tops).toHaveLength(9);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
    for (const c of controls) {
      // Every control stays reachable inside the pane and a WCAG 2.5.8 target.
      expect(c.right).toBeLessThanOrEqual((pane?.x ?? 0) + (pane?.width ?? 0));
      expect(c.width).toBeGreaterThanOrEqual(24);
      // Firefox reports boxes at fractional offsets a few millionths short.
      expect(c.height).toBeCloseTo(size, 1);
    }
    // The whole head is at most two control rows: counter and address, then the tools.
    const head = await page.locator(".docwalk-preview-head").boundingBox();
    expect(head?.height ?? Infinity).toBeLessThanOrEqual(2 * size + 8 + 12 + 1);
    // The controls that left the strip stay one click away, none hidden.
    await page.getByRole("button", { name: "More tools" }).click();
    const menu = page.getByRole("menu", { name: "More tools" });
    await expect(menu.getByRole("menuitemradio", { name: /^Highlighter/ })).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: /^Line/ })).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: /^Rectangle/ })).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: /^Ellipse/ })).toBeVisible();
    await expect(menu.getByRole("menuitemcheckbox", { name: /^Whiteboard/ })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Clear marks" })).toBeVisible();
  });
}

test("an empty document says how to make a slide instead of showing a blank stage", async ({
  page,
}) => {
  // A blank dark stage with a "…" counter reads as still loading; the empty
  // state has to say it is empty and what to type.
  await ready(page);
  // Select all and delete: Firefox refuses to insert an empty string.
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect(page.locator(".docwalk-statusbar")).toContainText("0 slides");
  await expect(page.locator(".docwalk-stage-empty")).toBeVisible();
  await expect(page.locator(".docwalk-preview-head strong")).toHaveText("0 / 0");
});

test("the presenter window lines the current slide up with the next one, under its caption", async ({
  page,
  context,
}) => {
  // The current slide was centred in its tall column and floated 140 px
  // below its "Now" caption, out of line with the next-slide preview, so
  // the eye had to hunt for it between glances at the room.
  await ready(page);
  const popup = context.waitForEvent("page");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  await expect(presenter.getByText("Now", { exact: true })).toBeVisible({ timeout: 30_000 });
  // Each preview shows once its page arrives and is scaled into its frame
  // once a ResizeObserver has run; measure after both.
  const tops = () =>
    presenter.evaluate(() =>
      ["current", "next"].map((side) => {
        const el = document.querySelector<HTMLElement>(
          `.docwalk-presenter-${side} .docwalk-presenter-canvas`,
        );
        return el && !el.hidden && !el.style.transform.includes("scale(0)")
          ? Math.round(el.getBoundingClientRect().top)
          : null;
      }),
    );
  await expect
    .poll(async () => (await tops()).every((t) => t !== null), { timeout: 30_000 })
    .toBe(true);
  const [now, next] = await tops();
  expect(Math.abs((now ?? 0) - (next ?? 0))).toBeLessThanOrEqual(2);
});

test("in dark mode a focused diagram keeps the white ground it was drawn for", async ({ page }) => {
  // Mermaid draws dark lines and labels for the white slide. On the dark
  // app canvas the focus view showed them black on near-black.
  await page.emulateMedia({ colorScheme: "dark" });
  // Its own one-slide document: the fixture's pagination decides which page
  // holds a diagram, and that is not what this test is about.
  await ready(page, docLink("## Diagram\n\n```mermaid\nflowchart LR\n  A --> B\n```\n"));
  await page.locator(".reveal .present .docwalk-diagram svg").first().click();
  await expect(page.getByRole("dialog", { name: "Diagram, full screen" })).toBeVisible();
  const ground = await page
    .locator(".docwalk-focus-stage")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(ground).toBe("rgb(255, 255, 255)");
});

test("a diagram that fails to render is flagged in a yellow note, on the slide and in document mode", async ({
  page,
}) => {
  // The failure message looked like any other sentence on the slide, so a
  // presenter could miss that a diagram was missing. Diagnostics are the
  // yellow note (DESIGN.md, Colors), themed in document mode.
  await page.emulateMedia({ colorScheme: "dark" });
  await ready(page, docLink("# Broken\n\n## Diagram\n\n```mermaid\nflowchart LR\n  A -->\n```\n"));
  await expect(page.locator(".docwalk-statusbar")).toContainText(/(?<!\d)1 diagram error(?!s)/);
  const note = (scope: string) =>
    page
      .locator(`${scope} .docwalk-diagram-error > .docwalk-diagnostic`)
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await note(".reveal")).toBe("rgb(255, 244, 214)");
  await page.getByRole("radio", { name: "Document" }).click();
  await expect(page.locator(".docwalk-document .docwalk-diagram-error")).toBeVisible();
  expect(await note(".docwalk-document")).toBe("rgb(42, 36, 18)");
});

test("while presenting, Exit is as tall as the other stage controls", async ({ page }) => {
  // Exit kept the 38 px editor button height on a stage of 44 px controls,
  // a visible step in the one row a presenter reaches for in a hurry.
  await ready(page);
  await page.getByRole("button", { name: "Present" }).click();
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
  const exit = await page.locator(".docwalk-exit").boundingBox();
  const pen = await page.getByRole("radio", { name: "Pen" }).boundingBox();
  expect(exit?.height ?? 0).toBeGreaterThanOrEqual(44 - 0.01);
  expect(Math.abs((exit?.height ?? 0) - (pen?.height ?? 0))).toBeLessThanOrEqual(0.5);
});

// viewport-fit=cover (decision 75) lets a notch overlap the page. Centred
// dialogs took their width from the whole viewport, so on a phone in
// landscape, zoomed in until the dialog spans the screen, its edges sat
// under the notch and the rounded corners.
test("centred dialogs keep clear of a phone's notch", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium emulates safe-area insets (CDP)");
  const insets = { top: 0, left: 47, bottom: 21, right: 47 };
  const width = 600;
  await page.setViewportSize({ width, height: 340 });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride" as never, { insets } as never);
  await ready(page);
  const withinInsets = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    if (!box) throw new Error(`${selector} not laid out`);
    expect(box.x).toBeGreaterThanOrEqual(insets.left);
    expect(box.x + box.width).toBeLessThanOrEqual(width - insets.right);
  };

  await page.keyboard.press("Control+k");
  await expect(page.locator(".docwalk-palette")).toBeVisible();
  await withinInsets(".docwalk-palette");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("dialog", { name: "Share this document" })).toBeVisible();
  await withinInsets(".docwalk-share");
});
