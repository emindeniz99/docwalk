import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { docLink, fakeRelay, ready } from "./helpers";

/**
 * A diagram's links (decision 253): the drawing cannot hold them (218), so the diagram's
 * focus view lists them behind a Links button.
 */

const SITE = "https://site.example/";
const DOC = [
  "# Links talk",
  "",
  "## Flow",
  "",
  "```mermaid",
  "flowchart LR",
  "  a[Client] --> b[Gateway]",
  "  b --> c[Service]",
  `  click a href "${SITE}client"`,
  `  click b href "${SITE}gateway"`,
  "```",
  "",
  "## Two",
  "",
  "Beta.",
  "",
].join("\n");

test.beforeEach(async ({ context }) => {
  await context.route(`${SITE}**`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Elsewhere</title><p>Elsewhere" }),
  );
});

const present = (page: Page) => page.locator(".reveal .slides > section.present");
const counter = (page: Page) => page.locator(".docwalk-preview-count strong");
const view = (page: Page) => page.locator(".docwalk-focus");
const links = (page: Page) => view(page).locator(".docwalk-diagram-links");
const button = (page: Page) => view(page).getByRole("button", { name: "Links" });

test("presenting, a link opens a new tab that knows nothing of the talk, which goes on", async ({
  page,
}) => {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await page.keyboard.press("PageDown");
  await expect(counter(page)).toHaveText("2 / 3");
  await present(page).locator(".docwalk-diagram").click();
  await button(page).click();
  await expect(links(page).getByRole("link")).toHaveText([
    `Client ${SITE}client`,
    `Gateway ${SITE}gateway`,
  ]);
  const link = links(page).getByRole("link", { name: /Gateway/ });
  await expect(link).toHaveAccessibleDescription("Opens in a new tab");

  const [opened] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
  await expect(opened).toHaveURL(`${SITE}gateway`);
  expect(await opened.evaluate(() => [window.opener, document.referrer])).toEqual([null, ""]);
  await opened.close();

  // The clicker's keys in the list turn no slide, and Escape closes the list, then the view.
  await link.focus();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("b");
  await expect(counter(page)).toHaveText("2 / 3");
  await expect(page.locator(".reveal.paused")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(links(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
});

test("a follower has its own button and list, which the presenter's does not move", async ({
  context,
}) => {
  await fakeRelay(context);
  const presenter = await context.newPage();
  await ready(presenter, docLink(DOC));
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const followUrl = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  const follower = await context.newPage();
  await follower.setViewportSize({ width: 390, height: 844 });
  await ready(follower, followUrl);
  await presenter.locator(".docwalk-outline-item").nth(1).click();
  await expect(follower.locator(".docwalk-preview-head strong")).toHaveText("2 / 3");

  await present(presenter).locator(".docwalk-diagram").click();
  await expect(view(follower)).toBeVisible();
  await button(presenter).click();
  await expect(links(presenter)).toBeVisible();
  await expect(links(follower)).toBeHidden();

  await button(follower).click();
  await expect(links(follower).getByRole("link")).toHaveCount(2);
  const box = await links(follower).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);

  const results = await new AxeBuilder({ page: follower })
    .include(".docwalk-focus")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);

  await presenter.keyboard.press("Escape");
  await presenter.keyboard.press("Escape");
  await expect(view(presenter)).toHaveCount(0);
  await expect(view(follower)).toHaveCount(0);
});
