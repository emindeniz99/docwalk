import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * Two settings for presenting, in the built app. Dark slides for a dim room
 * (decision 273), read from the screen's own pixels: black ground, pictures in
 * their own colours, ink that shows. The fade between slides (decision 274),
 * with each engine's own animation of a pseudo-element. The switches, and when
 * each setting applies, are in src/shell/darkSlides.browser.test.ts and
 * src/shell/slideFade.browser.test.ts.
 */

// The colours are read from frames of the screen (`screen` below). A trace shares them and shrinks
// them to 800 px. A headless Firefox has a screen of 1366 by 768, so the window is smaller; still
// taller than 16:9, so the fill frame paints ground above and below the slide.
test.use({ trace: "off", viewport: { width: 1024, height: 640 } });

const DOC =
  "# Dim room\n\n## Evidence\n\n```js\nconst lights = false;\n```\n\n```mermaid\nflowchart LR\n  A[Dim] --> B[Room]\n```\n\n![Chart](/stage-e2e.svg)\n";

/** Pure blue and pure red, the colours a filter clips first, and a black mark on a clear ground. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="100" height="100" fill="blue"/><rect x="100" width="100" height="100" fill="red"/><rect x="240" y="40" width="20" height="20" fill="black"/></svg>`;

async function prepare(context: BrowserContext) {
  await context.route("**/stage-e2e.svg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: PICTURE }),
  );
  await context.addInitScript(() => {
    localStorage.setItem("docwalk.darkSlides", "true");
    // Firefox really goes full screen: the page grows to the screen, and its frames stay the
    // window's size and show a part of it. Refused, docwalk presents in the window.
    Element.prototype.requestFullscreen = () => Promise.reject(new Error("refused"));
  });
}

/**
 * What the page puts on the screen now. Firefox paints a screenshot apart from the screen and leaves
 * `backdrop-filter` out (Mozilla bug 2024121), and WebKit's did not show it either, so there it is a
 * frame of the screencast. Chromium's screenshot has it, and its headless shell's screencast shows a
 * window of 800 by 600 whatever the viewport is.
 */
async function screen(page: Page): Promise<Buffer> {
  if (page.context().browser()!.browserType().name() === "chromium") return page.screenshot();
  const { promise, resolve } = Promise.withResolvers<Buffer>();
  await page.screencast.start({
    size: page.viewportSize()!,
    quality: 100,
    onFrame: ({ data }) => resolve(data),
  });
  try {
    return await promise;
  } finally {
    await page.screencast.stop();
  }
}

/** The colour of one screen pixel, and the size of the frame it was read from. */
async function look(page: Page, x: number, y: number) {
  const frame = await screen(page);
  return page.evaluate(
    async ([base64, left, top]) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes]));
      const canvas = new OffscreenCanvas(1, 1).getContext("2d")!;
      const [across, down] = [image.width / window.innerWidth, image.height / window.innerHeight];
      canvas.drawImage(image, -Math.round(left * across), -Math.round(top * down));
      return {
        colour: [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3),
        frame: `${image.width} by ${image.height}, page ${window.innerWidth} by ${window.innerHeight}`,
      };
    },
    [frame.toString("base64"), x, y] as const,
  );
}

type Point = { x: number; y: number };

/** Each channel within 12 of `expected`: a frame is a JPEG, and colour management rounds. */
async function shows(page: Page, x: number, y: number, expected: number[]) {
  await showsAt(page, () => Promise.resolve({ x, y }), expected);
}

/** The same at a point that is found again for each try, since a slide can still move. */
async function showsAt(page: Page, point: () => Promise<Point>, expected: number[]) {
  await expect(async () => {
    const { x, y } = await point();
    const { colour, frame } = await look(page, x, y);
    const near = colour.map((c, i) => (Math.abs(c - expected[i]!) <= 12 ? expected[i] : c));
    expect(near, `at ${x}, ${y} in a frame of ${frame}`).toEqual(expected);
  }).toPass({ timeout: 10_000 });
}

/** A point of the picture, by where it is in the drawing's own 300 by 100. */
async function at(page: Page, selector: string, x: number, y: number) {
  const box = (await page.locator(selector).boundingBox())!;
  return { x: box.x + (x / 300) * box.width, y: box.y + (y / 100) * box.height };
}

const current = ".reveal .slides > section.present";
const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const BLUE = [0, 0, 255];
const RED = [255, 0, 0];

async function presentEvidence(page: Page) {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(current)).toHaveAttribute("data-docwalk-id", "evidence");
}

/** The slide's own ground, well inside its padding, and the screen beside the slide. */
async function ground(page: Page) {
  const box = (await page.locator(`${current} .docwalk-slide`).boundingBox())!;
  return { x: box.x + 20, y: box.y + box.height / 2 };
}

async function pictureShowsItsOwnColours(page: Page, selector: string) {
  for (const [x, y, colour] of [
    [50, 50, BLUE],
    [150, 50, RED],
    [215, 20, WHITE],
    [250, 50, BLACK],
  ] as const) {
    await showsAt(page, () => at(page, selector, x, y), colour);
  }
}

test("the room sees light on black, and pictures in their own colours", async ({
  context,
  page,
}) => {
  await prepare(context);
  await presentEvidence(page);
  const inSlide = await ground(page);
  await shows(page, inSlide.x, inSlide.y, BLACK);
  // Below the slide, clear of the focus ring at the screen's edge and the progress bar.
  const slide = (await page.locator(`${current} .docwalk-slide`).boundingBox())!;
  const below = (slide.y + slide.height + page.viewportSize()!.height) / 2;
  await shows(page, 250, below, BLACK);
  await pictureShowsItsOwnColours(page, `${current} img`);

  // The ink pen, which would be black on black.
  await page.keyboard.press("p");
  await page.getByRole("radio", { name: "Ink" }).check({ force: true });
  const box = (await page.locator(`${current} .docwalk-slide`).boundingBox())!;
  const y = box.y + box.height - 30;
  await page.mouse.move(box.x + 200, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, y, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(async () => Math.min(...(await look(page, box.x + 350, y)).colour))
    .toBeGreaterThan(180);

  // Forced colours are the viewer's own pair, so the slide is left to them.
  await page.emulateMedia({ forcedColors: "active" });
  const overlay = () =>
    page
      .locator(`${current} .docwalk-slide`)
      .evaluate((el) => getComputedStyle(el, "::after").backdropFilter);
  await expect.poll(overlay).toBe("none");
  await page.emulateMedia({ forcedColors: "none" });
  await expect.poll(overlay).toBe("invert(1) hue-rotate(180deg)");
});

test("the focus views opened while presenting are dark too", async ({ context, page }) => {
  await prepare(context);
  await presentEvidence(page);

  await page.locator(`${current} .docwalk-diagram`).click();
  const stage = (await page.locator(".docwalk-focus-stage").boundingBox())!;
  await shows(page, stage.x + 10, stage.y + 10, BLACK);
  await page.keyboard.press("Escape");
  await expect(page.locator(".docwalk-focus")).toHaveCount(0);

  await page.locator(`${current} img`).click();
  await shows(page, stage.x + 10, stage.y + 10, BLACK);
  await pictureShowsItsOwnColours(page, ".docwalk-focus-canvas img");
});

test("a follow screen is dark when its own browser says so", async ({ context }) => {
  await fakeRelay(context);
  const presenter = await context.newPage();
  await ready(presenter, docLink(DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const url = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();

  const follower = await context.newPage();
  await follower.addInitScript(() => localStorage.setItem("docwalk.darkSlides", "true"));
  await ready(follower, url);
  const inSlide = await ground(follower);
  await shows(follower, inSlide.x, inSlide.y, BLACK);
  // The presenter's editor stays white.
  const preview = (await presenter.locator(`${current} .docwalk-slide`).boundingBox())!;
  await shows(presenter, preview.x + 10, preview.y + preview.height / 2, WHITE);

  await presenter.getByRole("radio", { name: "Map" }).click();
  const frame = follower.locator(".docwalk-follow-map .docwalk-map-frame").first();
  await expect(frame).toBeVisible();
  await expect
    .poll(() => frame.evaluate((el) => getComputedStyle(el, "::after").backdropFilter))
    .toBe("invert(1) hue-rotate(180deg)");
});

/** Turns the fade on and keeps, for each fade, how opaque its blank was as it began. */
async function recordFades(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("docwalk.slideFade", "true");
    const blanks: string[] = [];
    Object.assign(window, { blanks });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, frames, options) {
      const animation = animate.call(this, frames, options);
      if (typeof options === "object" && options.pseudoElement === "::before")
        blanks.push(getComputedStyle(this, "::before").opacity);
      return animation;
    };
  });
}

const blanks = (page: Page) =>
  page.evaluate(() => (window as unknown as { blanks: string[] }).blanks);

test("the new slide fades in from a blank, and not with reduced motion", async ({ page }) => {
  await recordFades(page);
  await presentEvidence(page);
  await expect.poll(() => blanks(page)).toEqual(["1"]);
  const veil = () =>
    page
      .locator(`${current} .docwalk-slide`)
      .evaluate((el) => getComputedStyle(el, "::before").opacity);
  // Over in 200 ms: nothing is left on the slide.
  await expect.poll(veil).toBe("0");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(current)).not.toHaveAttribute("data-docwalk-id", "evidence");
  expect(await blanks(page)).toEqual(["1"]);
});

test("a follow screen fades only when its own browser says so", async ({ context }) => {
  await fakeRelay(context);
  const presenter = await context.newPage();
  await ready(presenter, docLink(DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const url = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();

  const follower = await context.newPage();
  await recordFades(follower);
  await ready(follower, url);
  await presenter.locator(".docwalk-outline-item").filter({ hasText: "Evidence" }).click();
  await expect(follower.locator(current)).toHaveAttribute("data-docwalk-id", "evidence");
  await expect.poll(() => blanks(follower)).toEqual(["1"]);
});
