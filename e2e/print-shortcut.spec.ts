import { expect, test, type Page } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * Ctrl+P prints the slides (decision 270). Without docwalk's handling it
 * printed the window: one page with the header, the outline and as much of the
 * slide as the screen held. A headless browser opens no dialog for the key, so
 * the tests read whether the page took it, and count the print frame's calls.
 */

const DOC = "# Deck\n\n## One\n\nalpha\n\n## Two\n\nbeta\n";

type Recorded = Window & { docwalkPrintCalls?: number; docwalkKeys?: KeyboardEvent[] };

/** Counts print() calls in every frame, and keeps the P key presses to read what happened to them. */
async function watch(page: Page) {
  await page.addInitScript(() => {
    window.print = () => {
      const top = window.top as Window & { docwalkPrintCalls?: number };
      top.docwalkPrintCalls = (top.docwalkPrintCalls ?? 0) + 1;
    };
    const keys: KeyboardEvent[] = [];
    (window as Window & { docwalkKeys?: KeyboardEvent[] }).docwalkKeys = keys;
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key.toLowerCase() === "p") keys.push(event);
      },
      true,
    );
  });
}

const prints = (page: Page) => page.evaluate(() => (window as Recorded).docwalkPrintCalls ?? 0);

/** Whether the page kept the browser from acting on the last P press. */
const taken = (page: Page) =>
  page.evaluate(() => (window as Recorded).docwalkKeys?.at(-1)?.defaultPrevented);

const frame = (page: Page) => page.locator("iframe[data-docwalk-print]");
const printPages = (page: Page) =>
  page.frameLocator("iframe[data-docwalk-print]").locator(".docwalk-export-page");

/** The key's modifier, by the user agent as the app reads it: Playwright's Safari is a Mac. */
const mod = (page: Page) =>
  page.evaluate(() => (navigator.userAgent.includes("Macintosh") ? "Meta" : "Control"));

/** Presses the key and waits for the print job to have run `calls` times. */
async function printsAfter(page: Page, keys: string, calls: number) {
  await page.keyboard.press(keys);
  expect(await taken(page)).toBe(true);
  await expect.poll(() => prints(page)).toBe(calls);
}

test.beforeEach(async ({ page }) => {
  await watch(page);
});

test("Ctrl+P prints the slides from the slide pane, both editors' text and the map", async ({
  page,
}) => {
  await ready(page, docLink(DOC));
  await printsAfter(page, `${await mod(page)}+p`, 1);
  await expect(printPages(page)).toHaveCount(3);

  await page.locator(".cm-content").click();
  await printsAfter(page, `${await mod(page)}+p`, 2);

  await page.getByRole("radio", { name: "Map" }).click();
  await expect(page.locator(".docwalk-map-pane")).toBeVisible();
  await printsAfter(page, `${await mod(page)}+p`, 3);
  await expect(printPages(page)).toHaveCount(3);
});

test("Ctrl+P prints from the Monaco editor", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docwalk.editor", "monaco"));
  await ready(page, docLink(DOC));
  await page.locator(".monaco-editor .view-lines").click();
  await printsAfter(page, `${await mod(page)}+p`, 1);
});

test("Ctrl+P prints the slides while they are presented", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present" }).click();
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
  await printsAfter(page, `${await mod(page)}+p`, 1);
});

test("the palette lists the print command with the key", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.keyboard.press("Control+k");
  const command = page.getByRole("menuitem", { name: /Print or save as PDF/ });
  await expect(command).toContainText((await mod(page)) === "Meta" ? "⌘P" : "Ctrl+P");
  await command.click();
  await expect.poll(() => prints(page)).toBe(1);
});

test("a press while the deck is still being built prints once, when it is ready", async ({
  page,
}) => {
  // The picture holds the deck back (decision 211) until it arrives.
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/held.png", async (route) => {
    await held;
    await route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
  });
  await page.goto(docLink(`${DOC}\n![x](/held.png)\n`));
  await expect(page.getByRole("radio", { name: "Edit" })).toBeVisible();
  await expect(page.locator(".docwalk-statusbar")).not.toContainText(/\d+ slides/);

  await page.keyboard.press(`${await mod(page)}+p`);
  expect(await taken(page)).toBe(true);
  await page.keyboard.press(`${await mod(page)}+p`);
  expect(await taken(page)).toBe(true);
  expect(await prints(page)).toBe(0);
  release();

  await expect.poll(() => prints(page), { timeout: 30_000 }).toBe(1);
  await expect(printPages(page)).toHaveCount(3);
  // A rebuild afterwards prints nothing more.
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n## Three\n\ngamma\n");
  await expect(page.locator(".docwalk-statusbar")).toContainText("4 slides");
  expect(await prints(page)).toBe(1);
});

test("a press while another export runs does nothing more", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: "Download PNG images" }).click();
  const cancel = page.getByRole("button", { name: "Cancel export" });
  await expect(cancel).toBeVisible();
  await page.keyboard.press(`${await mod(page)}+p`);
  expect(await taken(page)).toBe(true);
  await cancel.click();
  await expect(page.locator(".docwalk-export-status")).toHaveText("Export cancelled.", {
    timeout: 15_000,
  });
  expect(await prints(page)).toBe(0);
  await expect(frame(page)).toHaveCount(0);
});

test("the document view, a dialog, a follow screen and other combinations keep the browser's key", async ({
  page,
}) => {
  await ready(page, docLink(DOC));
  const left = async (keys: string) => {
    await page.keyboard.press(keys);
    expect(await taken(page), keys).toBe(false);
  };

  await left(`${await mod(page)}+Shift+P`);
  await left(`${await mod(page)}+Alt+p`);

  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("dialog", { name: "Share this document" })).toBeVisible();
  await left(`${await mod(page)}+p`);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("radio", { name: "Document" }).click();
  await expect(page.locator(".docwalk-document")).toBeVisible();
  await left(`${await mod(page)}+p`);

  await page.goto("/?view=follow");
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "follow");
  await left(`${await mod(page)}+p`);

  expect(await prints(page)).toBe(0);
  await expect(frame(page)).toHaveCount(0);
});

test.describe("on an Apple keyboard", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" });
      Object.defineProperty(Navigator.prototype, "userAgentData", {
        get: () => ({ platform: "macOS" }),
      });
    });
  });

  test("⌘P prints, and Ctrl+P still moves up a line in CodeMirror", async ({ page }) => {
    await ready(page, docLink(DOC));
    await page.locator(".cm-line", { hasText: "beta" }).click();
    await page.keyboard.press("Control+p");
    expect(await taken(page)).toBe(true); // CodeMirror's "line up" takes it.
    await expect(page.locator(".cm-activeLine")).toHaveText("");
    expect(await prints(page)).toBe(0);
    await expect(frame(page)).toHaveCount(0);

    await printsAfter(page, "Meta+p", 1);
  });
});
