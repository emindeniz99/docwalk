import { crc32, deflateSync } from "node:zlib";
import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * An image that does not answer (decision 223). The deck measures after its
 * images have loaded (rule 4), so one that never came kept it at "Rendering…"
 * for good. It now opens after 5 s, says that the image is still loading, and
 * cuts its pages again once the image is there: once, and at a moment that
 * takes nothing from the reader's hands.
 */

/** A black PNG of this size. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const frame = Buffer.alloc(body.length + 8);
    frame.writeUInt32BE(data.length, 0);
    body.copy(frame, 4);
    frame.writeUInt32BE(crc32(body), body.length + 4);
    return frame;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8 bits of grey
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(height * (width + 1)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const PICTURE = {
  contentType: "image/png",
  // The strictest a host can be: no copy of the image may come from a cache.
  headers: { "cache-control": "no-store", "access-control-allow-origin": "*" },
  body: png(200, 400),
};

/** Holds every request for `url` until the test answers it. */
async function hold(on: Page | BrowserContext, url: string) {
  const waiting: Route[] = [];
  let answer: ((route: Route) => Promise<void>) | null = null;
  const seen = { requests: 0 };
  await on.route(url, async (route) => {
    seen.requests++;
    if (answer) await answer(route);
    else waiting.push(route);
  });
  const all = async (how: (route: Route) => Promise<void>) => {
    answer = how;
    await Promise.all(waiting.splice(0).map(how));
  };
  return {
    seen,
    arrive: () => all((route) => route.fulfill(PICTURE)),
    fail: () => all((route) => route.abort()),
  };
}

const lines = (n: number) => "One line of text.\n\n".repeat(n);
const CHART = `## Intro\n\nHello.\n\n## Chart\n\n![Queue length](/chart.png)\n\n${lines(8)}\n## After\n\nThe end.\n`;

const label = (page: Page) => page.locator(".docwalk-loading-frame");
const present = (page: Page) => page.locator(".reveal .slides > section.present");
const pagesOf = (page: Page) =>
  page
    .locator(".reveal .slides > section[data-docwalk-id]")
    .evaluateAll((all) => all.map((s) => (s.textContent ?? "").replace(/\s+/g, " ").trim()));

/** Counts the decks built from now on. */
async function countBuilds(page: Page) {
  await page.evaluate(() => {
    const host = document.querySelector(".docwalk-deck-host") as HTMLElement;
    host.dataset["builds"] = "0";
    new MutationObserver((records) => {
      const added = records.flatMap((r) => [...r.addedNodes]).length;
      host.dataset["builds"] = String(Number(host.dataset["builds"]) + added);
    }).observe(host, { childList: true });
  });
  return () =>
    page.locator(".docwalk-deck-host").evaluate((el: HTMLElement) => Number(el.dataset["builds"]));
}

/** Longer than the deck takes to share one build between late images. */
const settle = (page: Page) => page.waitForTimeout(3000);

/** The pages of `doc` when its images answer at once. */
async function pagesInTime(context: BrowserContext, doc: string) {
  const page = await context.newPage();
  await page.route("**/*.png", (route) => route.fulfill(PICTURE));
  await ready(page, docLink(doc));
  const pages = await pagesOf(page);
  await page.close();
  return pages;
}

test("the deck opens without an image that hangs, says so, and cuts its pages again when it comes", async ({
  page,
  context,
}) => {
  const expected = await pagesInTime(context, CHART);
  const image = await hold(page, "**/chart.png");
  await ready(page, docLink(CHART));
  await expect(label(page)).toHaveCount(1);
  await expect(label(page)).toHaveAttribute("data-docwalk-label", "Loading image…");
  await expect(label(page)).toHaveAttribute("data-docwalk-alt", "Queue length");
  expect(await pagesOf(page), "without the image more text fits").not.toEqual(expected);

  const builds = await countBuilds(page);
  await image.arrive();
  await expect.poll(() => pagesOf(page)).toEqual(expected);
  await settle(page);
  expect(await builds()).toBe(1);
  await expect(label(page)).toHaveCount(0);
  await page.evaluate(() => (window.location.hash = "#chart/1"));
  await expect
    .poll(() =>
      page
        .getByAltText("Queue length")
        .first()
        .evaluate((el) => el.clientHeight),
    )
    .toBeGreaterThan(100);
});

test("an image in a list, one in a table and a data: image: one answer that is late holds none of them", async ({
  page,
}) => {
  const data = `data:image/png;base64,${png(20, 20).toString("base64")}`;
  await hold(page, "**/{row,item}.png");
  await ready(
    page,
    docLink(
      `## Mixed\n\n- ![In a list](/item.png)\n\n| A |\n| - |\n| ![In a table](/row.png) |\n\n<img alt="Inline" src="${data}">\n`,
    ),
  );
  await expect(label(page)).toHaveCount(2);
  await expect(label(page).locator("img")).toHaveCount(2);
});

test("two images that come one after the other share one new build", async ({ page }) => {
  const one = await hold(page, "**/one.png");
  const two = await hold(page, "**/two.png");
  await ready(page, docLink(`## Two\n\n![One](/one.png)\n\n![Two](/two.png)\n\n${lines(3)}`));
  const builds = await countBuilds(page);
  await one.arrive();
  await page.waitForTimeout(400);
  await two.arrive();
  await expect.poll(builds).toBe(1);
  await settle(page);
  expect(await builds()).toBe(1);
  await expect(label(page)).toHaveCount(0);
});

test("an image that fails late builds nothing again", async ({ page }) => {
  const image = await hold(page, "**/chart.png");
  await ready(page, docLink(CHART));
  const builds = await countBuilds(page);
  await image.fail();
  await expect(label(page)).toHaveCount(0);
  await settle(page);
  expect(await builds()).toBe(0);
});

test("a host that is slow each time gets one new build, not one after the other", async ({
  page,
}) => {
  test.setTimeout(90_000);
  // Each answer takes longer than the deck waits, and no cache may keep it.
  await page.route("**/chart.png", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 6500));
    await route.fulfill(PICTURE);
  });
  await ready(page, docLink(CHART));
  const builds = await countBuilds(page);
  await expect.poll(builds, { timeout: 15_000 }).toBe(1);
  // The new build does not wait for the image again.
  await expect(page.locator(".docwalk-statusbar")).toContainText(/\d+ slides?/, { timeout: 4000 });
  await page.waitForTimeout(12_000);
  expect(await builds()).toBe(1);
});

test("a remote image under “always load” is waited for the same way", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docwalk.loadRemoteImages", "true"));
  const image = await hold(page, "https://images.example/chart.png");
  await ready(page, docLink(CHART.replace("/chart.png", "https://images.example/chart.png")));
  await expect(label(page)).toHaveCount(1);
  const builds = await countBuilds(page);
  await image.arrive();
  await expect.poll(builds).toBe(1);
});

test("while presenting, the new build waits for an open view and a stroke, and moves nobody", async ({
  page,
}) => {
  const image = await hold(page, "**/chart.png");
  const late = await hold(page, "**/late.png");
  await ready(
    page,
    docLink(`${CHART}\n![Late](/late.png)\n\n## Talk\n\nText.\n\n\`\`\`text\ncode\n\`\`\`\n`),
  );
  const builds = await countBuilds(page);
  await page.evaluate(() => (window.location.hash = "#talk/1"));
  await page.getByRole("button", { name: "Present" }).click();
  await expect(present(page)).toHaveAttribute("data-docwalk-id", "talk");

  // An open view stays open.
  await present(page).locator("pre").click();
  const view = page.locator(".docwalk-focus");
  await expect(view).toBeVisible();
  await image.arrive();
  await settle(page);
  await expect(view).toBeVisible();
  expect(await builds()).toBe(0);
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect.poll(builds).toBe(1);
  await expect(present(page)).toHaveAttribute("data-docwalk-id", "talk");
  // The deck still has the keyboard.
  await page.keyboard.press("ArrowLeft");
  await expect(present(page)).toHaveAttribute("data-docwalk-id", "after");
  await page.keyboard.press("ArrowRight");
  await expect(present(page)).toHaveAttribute("data-docwalk-id", "talk");

  // A stroke under the pen is finished first, and stays.
  await page.getByRole("radio", { name: "Pen" }).click();
  const box = (await present(page).boundingBox())!;
  const x = box.x + box.width / 3;
  const y = box.y + box.height * 0.7;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 6 });
  await late.arrive();
  await page.waitForTimeout(4000);
  expect(await builds()).toBe(1);
  await page.mouse.move(x + 200, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(builds).toBe(2);
  await expect(present(page)).toHaveAttribute("data-docwalk-id", "talk");
  const stroke = page.locator(".docwalk-annotate-draw > *").filter({ visible: true });
  await expect(stroke).toHaveCount(1);
  expect((await stroke.boundingBox())!.width).toBeGreaterThan(150);
});

test("the presenter window shows its previews without the image, and with it once it comes", async ({
  page,
  context,
}) => {
  await page.route("**/chart.png", (route) => route.fulfill(PICTURE));
  await ready(page, docLink(CHART));
  await page.evaluate(() => (window.location.hash = "#chart/1"));
  await expect(present(page)).toHaveAttribute("data-docwalk-id", "chart");
  await page.unroute("**/chart.png");
  const image = await hold(context, "**/chart.png");
  const popup = context.waitForEvent("page");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("presenter");
  await page.getByRole("menuitem", { name: "Open presenter view" }).click();
  const presenter = await popup;
  const preview = presenter.locator(".docwalk-presenter-current .docwalk-presenter-canvas");
  await expect(preview).toContainText("Chart", { timeout: 20_000 });
  await expect(preview.locator(".docwalk-loading-frame")).toHaveCount(1);
  await image.arrive();
  await expect(preview.locator(".docwalk-loading-frame")).toHaveCount(0);
  await expect
    .poll(() => preview.getByAltText("Queue length").evaluate((el) => el.clientHeight))
    .toBeGreaterThan(100);
});

test("a follower opens without the image and has the presenter's pages once it comes", async ({
  page,
  context,
}) => {
  await fakeRelay(context);
  await page.route("**/chart.png", (route) => route.fulfill(PICTURE));
  await ready(page, docLink(CHART));
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = page.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  const follower = await context.newPage();
  const image = await hold(follower, "**/chart.png");
  await ready(follower, followUrl);
  await expect(label(follower)).toHaveCount(1);
  await image.arrive();
  await expect.poll(() => pagesOf(follower)).toEqual(await pagesOf(page));
});

test("the document view and the map open beside an image that hangs", async ({ page }) => {
  const image = await hold(page, "**/chart.png");
  await page.goto(`/?view=document${docLink(CHART).slice(1)}`);
  await expect(page.locator(".docwalk-document")).toContainText("The end.");
  await page.goto("about:blank");
  await page.goto(`/?view=map${docLink(CHART).slice(1)}`);
  const frame = page.locator('[data-map-frame="chart"]');
  await expect(frame).toBeVisible({ timeout: 4000 });
  const height = () => frame.evaluate((el: HTMLElement) => el.offsetHeight);
  const before = await height();
  await image.arrive();
  await expect.poll(height).toBeGreaterThan(before + 200);
});
