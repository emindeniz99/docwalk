import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * A page is cut where its text ends in docwalk's own fonts (decision 211). A
 * follower's page has no editor to load them first, and it measured its slides
 * before it had asked for the title and code fonts: it showed other pages than
 * the presenter, and links and marks, which name a page, landed on the wrong
 * one.
 */

// Titles of one, two or three lines over bodies that fill the slide to a varying height.
const words = "why the ledger keeps every posting and never rewrites a balance after a day closes";
const DOC = Array.from({ length: 12 }, (_, i) => {
  const title = `${i + 1} ${words.slice(0, 30 + 4 * i).trim()}`;
  return `## ${title}\n\n${"One line of text.\n\n".repeat(6 + (i % 7))}`;
}).join("\n");

/**
 * Makes the fallback of the title font much wider than the font. A machine with
 * Inter installed falls back to widths so close that no page moves.
 */
const wideFallback = () =>
  document.addEventListener("DOMContentLoaded", () =>
    document.documentElement.style.setProperty(
      "--dw-type-slide-title-family",
      '"Bricolage Grotesque Variable", monospace',
    ),
  );

const pagesOf = (page: Page) =>
  page
    .locator(".reveal .slides > section[data-docwalk-id]")
    .evaluateAll((all) => all.map((s) => (s.textContent ?? "").replace(/\s+/g, " ").trim()));

async function openRoom(context: BrowserContext) {
  await fakeRelay(context);
  await context.addInitScript(wideFallback);
  const presenter = await context.newPage();
  await ready(presenter, docLink(DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  return { presenter, followUrl };
}

test("a follower cuts the pages where the presenter does", async ({ context }) => {
  const { presenter, followUrl } = await openRoom(context);
  const follower = await context.newPage();
  await ready(follower, followUrl);
  expect(await pagesOf(follower)).toEqual(await pagesOf(presenter));
});

test("fonts that hang do not hold the deck, and it cuts its pages again when they arrive", async ({
  context,
}) => {
  const { presenter, followUrl } = await openRoom(context);
  const follower = await context.newPage();
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await follower.route(/\.woff2$/, async (route) => {
    await held;
    await route.continue();
  });
  await ready(follower, followUrl);
  const presenters = await pagesOf(presenter);
  expect(await pagesOf(follower), "the fallback cuts other pages").not.toEqual(presenters);

  release();
  await expect.poll(() => pagesOf(follower), { timeout: 15_000 }).toEqual(presenters);
});
