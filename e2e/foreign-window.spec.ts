import { expect, test } from "@playwright/test";
import { docLink } from "./helpers";

/**
 * Any page may open docwalk and send messages to the window it gets back.
 * reveal.js runs such messages as calls of its API unless told not to, and
 * checks no origin: a stranger could turn the slides of a talk, take the deck
 * down, or show an image from a server of its choice without the click that
 * docwalk asks for.
 */
test("a page that opened docwalk cannot steer the deck or load an image", async ({
  page,
  context,
  baseURL,
}) => {
  const asked: string[] = [];
  await context.route("https://stranger.example/**", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>S</title>" });
  });
  await page.goto("https://stranger.example/");
  const opened = context.waitForEvent("page");
  const link = docLink("# Talk\n\n## One\n\nAlpha.\n\n## Two\n\nBeta.\n");
  await page.evaluate((url) => {
    (globalThis as { target?: Window | null }).target = window.open(url);
  }, new URL(link, baseURL).href);
  const docwalk = await opened;
  await expect(docwalk.locator(".docwalk-preview-count strong")).toHaveText("1 / 3");

  await page.evaluate(() => {
    const { target } = globalThis as { target?: Window | null };
    const call = (method: string, ...args: unknown[]) =>
      target?.postMessage(JSON.stringify({ method, args }), "*");
    call("setState", { indexh: 1, previewImage: "https://stranger.example/seen.png" });
    call("next");
  });
  // The deck answers its own keys after the messages, so they have been heard by then.
  await docwalk.locator(".reveal").focus();
  await docwalk.keyboard.press("PageDown");
  await expect(docwalk.locator(".docwalk-preview-count strong")).toHaveText("2 / 3");
  await expect(docwalk.locator(".r-overlay")).toHaveCount(0);
  expect(asked).toEqual(["https://stranger.example/"]);
});
