import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, SHORT_DOC } from "./helpers";

/**
 * Decision 206: a part of the app whose code does not load (the connection was
 * lost, or a new version replaced the files) used to take the whole page with
 * it: React unmounts everything around a lazy component that fails. The rest of
 * the app stays now, and a notice says what is missing.
 */

/** Every request for the chunk `name` fails, as with no connection. */
const lose = (page: Page, name: string) =>
  page.route(new RegExp(`/assets/${name}-[^/]+\\.js$`), (route) => route.abort());

const notices = (page: Page) => page.locator(".docwalk-notice");
const slide = (page: Page) => page.locator(".reveal .slides > section.present");

test("the map's code does not load: the document stays, a notice says so, and the other views work", async ({
  page,
}) => {
  await lose(page, "MapView");
  await ready(page, docLink(SHORT_DOC));
  await page.getByRole("radio", { name: "Map" }).click();
  await expect(notices(page)).toContainText("The map could not load.");
  await expect(notices(page).getByRole("button", { name: "Reload the page" })).toBeVisible();
  await page.getByRole("radio", { name: "Document" }).click();
  await expect(page.getByRole("region", { name: "Document" })).toContainText("First point");
  await page.getByRole("radio", { name: "Edit" }).click();
  await expect(slide(page)).toBeVisible();

  // Dismissed, it comes back with the next visit to the map, which is still missing.
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(notices(page)).toHaveCount(0);
  await page.getByRole("radio", { name: "Map" }).click();
  await expect(notices(page)).toContainText("The map could not load.");

  // The way back: a reload with the connection there again.
  await page.unrouteAll();
  await notices(page).getByRole("button", { name: "Reload the page" }).click();
  await expect(page.locator(".docwalk-map-pane [data-map-frame]").first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(notices(page)).toHaveCount(0);
});

for (const [part, chunk, open] of [
  ["the editor", "SourceEditor", async () => {}],
  [
    "the slide overview",
    "SlideOverview",
    (page: Page) => page.getByRole("button", { name: "Slide overview" }).click(),
  ],
] as const)
  test(`the code of ${part} does not load: the slides stay and a notice says a part is missing`, async ({
    page,
  }) => {
    await lose(page, chunk);
    await ready(page, docLink(SHORT_DOC));
    await open(page);
    await expect(notices(page)).toContainText("Part of docwalk could not load.");
    await expect(slide(page)).toBeVisible();
    await expect(page.locator(".docwalk-statusbar")).toContainText("slides");
  });

test("the presenter window's code does not load: the window says so instead of staying blank", async ({
  page,
}) => {
  await lose(page, "PresenterView");
  await page.goto("/?view=presenter");
  await expect(page.getByRole("alert")).toContainText("Part of docwalk could not load.");
  await expect(page.getByRole("button", { name: "Reload the page" })).toBeVisible();
});

test("the update prompt's code does not load: nothing is missing, so nothing is said", async ({
  page,
}) => {
  await lose(page, "PwaUpdates");
  await ready(page, docLink(SHORT_DOC));
  await expect(slide(page)).toBeVisible();
  await expect(notices(page)).toHaveCount(0);
});
