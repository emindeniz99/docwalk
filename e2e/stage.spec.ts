import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * Dark slides for a dim room (decision 273), read from the screen's own pixels
 * in the built app: black ground, pictures in their own colours, ink that
 * shows. The switch itself, and what stays white in the app, is in
 * src/shell/darkSlides.browser.test.ts.
 */

const DOC =
  "# Dim room\n\n## Evidence\n\n```js\nconst lights = false;\n```\n\n```mermaid\nflowchart LR\n  A[Dim] --> B[Room]\n```\n\n![Chart](/stage-e2e.svg)\n";

/** Pure blue and pure red, the colours a filter clips first, and a black mark on a clear ground. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="100" height="100" fill="blue"/><rect x="100" width="100" height="100" fill="red"/><rect x="240" y="40" width="20" height="20" fill="black"/></svg>`;

async function prepare(context: BrowserContext) {
  await context.route("**/stage-e2e.svg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: PICTURE }),
  );
  await context.addInitScript(() => localStorage.setItem("docwalk.darkSlides", "true"));
}

/** The colour of one screen pixel. */
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  const shot = await page.screenshot({
    clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 },
  });
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(1, 1).getContext("2d")!;
    canvas.drawImage(image, 0, 0);
    return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, shot.toString("base64"));
}

/** Each channel within 8 of `expected`: screens and colour management round. */
async function shows(page: Page, x: number, y: number, expected: number[]) {
  await expect
    .poll(async () =>
      (await pixel(page, x, y)).map((channel, i) => Math.abs(channel - expected[i]!) <= 8),
    )
    .toEqual([true, true, true]);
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
    const point = await at(page, selector, x, y);
    await shows(page, point.x, point.y, colour);
  }
}

test("the room sees light on black, and pictures in their own colours", async ({
  context,
  page,
}) => {
  await prepare(context);
  // Taller than 16:9, so the fill frame paints ground above and below the slide.
  await page.setViewportSize({ width: 1280, height: 960 });
  await presentEvidence(page);
  const inSlide = await ground(page);
  await shows(page, inSlide.x, inSlide.y, BLACK);
  await shows(page, 3, 950, BLACK);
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
    .poll(async () => Math.min(...(await pixel(page, box.x + 350, y))))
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
