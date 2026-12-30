import { expect, test, type Page } from "@playwright/test";
import { countBuilds, docLink, ready } from "./helpers";

/**
 * A remote picture the reader loaded stays loaded (decision 268), and the deck cuts its pages
 * again around the picture's real size: they were cut around its small placeholder.
 */

const SHOT = "https://pictures.example/shot.svg";

const svg = (width: number, height: number) => ({
  contentType: "image/svg+xml",
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="teal"/></svg>`,
});

const lines = (n: number) => "One line of text.\n\n".repeat(n);

const present = (page: Page) => page.locator(".reveal .slides > section.present");
const pages = (page: Page) => page.locator('.reveal .slides > section[data-docwalk-id="shot"]');

/** Longer than the deck takes to build again for a picture. */
const settle = (page: Page) => page.waitForTimeout(3000);

async function open(page: Page, markdown: string, answer = svg(300, 500)) {
  await page.route("https://pictures.example/**", (route) => route.fulfill(answer));
  await ready(page, docLink(`# T\n\n## Shot\n\n${markdown}`));
  await page.locator(".docwalk-outline-item").nth(1).click();
  await expect(present(page)).toHaveAttribute("data-docwalk-id", "shot");
  return countBuilds(page);
}

const load = async (page: Page, name: RegExp) => {
  await present(page).getByRole("button", { name }).focus();
  await page.keyboard.press("Enter");
};

test("a picture that the reader loads cuts its pages again, once, on the slide shown", async ({
  page,
}) => {
  const builds = await open(page, `![Shot](${SHOT})\n\n${lines(5)}`);
  await expect(pages(page)).toHaveCount(1);
  await load(page, /Load image "Shot"/);
  await expect.poll(builds).toBe(1);
  await expect.poll(() => pages(page).count()).toBeGreaterThan(1);
  await expect(present(page)).toHaveAttribute("data-page", "1");
  // The keyboard's place stays on the picture, which now opens full screen.
  await expect(present(page).getByRole("button", { name: /Shot/ })).toBeFocused();
  await settle(page);
  expect(await builds()).toBe(1);
  // The memory is in the page alone: nothing of the address is kept or linked.
  const kept = await page.evaluate(() => [
    location.href,
    JSON.stringify({ ...localStorage }),
    JSON.stringify({ ...sessionStorage }),
  ]);
  expect(kept.join()).not.toContain("pictures.example");
});

test("both places of one address show after the build, another stays blocked, and a reload forgets", async ({
  page,
}) => {
  const builds = await open(
    page,
    `![Shot](${SHOT})\n\n![Again](${SHOT})\n\n![Other](https://pictures.example/other.svg)\n`,
    svg(100, 100),
  );
  await load(page, /Load image "Shot"/);
  await expect.poll(builds).toBe(1);
  const images = present(page).locator("img");
  await expect(images.nth(1)).toHaveAttribute("src", SHOT);
  await expect(images.nth(0)).toHaveAttribute("src", SHOT);
  await expect(present(page).getByRole("button", { name: /Load image "Other"/ })).toBeVisible();
  await settle(page);
  expect(await builds()).toBe(1);

  await page.reload();
  await page.locator(".docwalk-outline-item").nth(1).click();
  await expect(present(page).getByRole("button", { name: /Load image "Shot"/ })).toBeVisible();
});

test("a linked picture only loads on the first click, and keeps its link after the build", async ({
  page,
  context,
}) => {
  let opened = 0;
  context.on("page", () => opened++);
  const builds = await open(
    page,
    `[![Shot](${SHOT})](https://pictures.example/page)\n`,
    svg(100, 100),
  );
  await present(page)
    .getByRole("button", { name: /Load image "Shot"/ })
    .click();
  await expect.poll(builds).toBe(1);
  const link = present(page).getByRole("link");
  await expect(link.locator("img")).toHaveAttribute("src", SHOT);
  await expect(link).toHaveAttribute("target", "_blank");
  expect(opened).toBe(0);
});

test("a picture that moves to another page leaves the keyboard on the deck, not on the page", async ({
  page,
}) => {
  const builds = await open(page, `${lines(5)}![Shot](${SHOT})\n`);
  await expect(pages(page)).toHaveCount(1);
  await load(page, /Load image "Shot"/);
  await expect.poll(builds).toBe(1);
  await expect.poll(() => pages(page).count()).toBeGreaterThan(1);
  await expect(present(page)).toHaveAttribute("data-page", "1");
  await expect(page.locator(".reveal")).toBeFocused();
});

test("a picture that fails to load builds nothing, and the next build offers it again", async ({
  page,
}) => {
  const bad = "https://pictures.example/bad.svg";
  await page.route("https://pictures.example/**", (route) =>
    route.request().url() === bad ? route.abort() : route.fulfill(svg(100, 100)),
  );
  await ready(page, docLink(`# T\n\n## Shot\n\n![Bad](${bad})\n\n![Shot](${SHOT})\n`));
  await page.locator(".docwalk-outline-item").nth(1).click();
  const builds = await countBuilds(page);
  await load(page, /Load image "Bad"/);
  await settle(page);
  expect(await builds()).toBe(0);
  // Another picture's arrival builds the deck: the failed one has its button back, not a
  // broken picture that nothing can ask for again.
  await load(page, /Load image "Shot"/);
  await expect.poll(builds).toBe(1);
  await expect(present(page).getByRole("button", { name: /Load image "Bad"/ })).toBeVisible();
});

test("the presenter window still asks for itself", async ({ page, context }) => {
  await context.route("https://pictures.example/**", (route) => route.fulfill(svg(100, 100)));
  await ready(page, docLink(`# T\n\n## Shot\n\n![Shot](${SHOT})\n`));
  await page.locator(".docwalk-outline-item").nth(1).click();
  const builds = await countBuilds(page);
  await load(page, /Load image "Shot"/);
  await expect.poll(builds).toBe(1);
  const popup = context.waitForEvent("page");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  await expect(presenter.getByText("Now", { exact: true })).toBeVisible({ timeout: 30_000 });
  const now = presenter.locator(".docwalk-presenter-canvas img").first();
  await expect(now).toHaveClass(/docwalk-blocked-image/);
  await expect(now).not.toHaveAttribute("src", /./);
});
