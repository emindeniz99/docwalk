import { expect, test } from "@playwright/test";
import { docLink, ready } from "./helpers";

/**
 * A README's links to the files beside it (decision 232). The browser resolves them against
 * docwalk's own page, so a click in front of an audience opened docwalk again, on the sample.
 */

const DOC =
  "# Talk\n\n## One\n\nSee [the notes](notes.md) and [part two](#two).\n\n## Two\n\nBeta.\n";

test("a click on a link to a file beside the document stays in the talk", async ({ page }) => {
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await page.keyboard.press("PageDown");
  const counter = page.locator(".docwalk-preview-count strong");
  await expect(counter).toHaveText("2 / 3");
  const slide = page.locator(".reveal .slides > section.present");
  await slide.getByText("the notes").click();
  // The link after it still works, on the same page of the same talk.
  await slide.getByRole("link", { name: "part two" }).click();
  await expect(counter).toHaveText("3 / 3");
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
});

test("the document view and the map show its words, with the address in a tooltip", async ({
  page,
}) => {
  await ready(page, docLink(DOC));
  for (const [view, pane] of [
    ["Document", ".docwalk-document-pane"],
    ["Map", ".docwalk-map-pane"],
  ] as const) {
    await page.getByRole("radio", { name: view }).click();
    await expect(page.locator(pane).getByText("the notes")).toHaveAttribute("title", "notes.md");
    await expect(page.locator(pane).getByRole("link", { name: "part two" })).toHaveCount(1);
    await expect(page.locator(pane).getByRole("link", { name: "the notes" })).toHaveCount(0);
  }
});

for (const [view, pane] of [
  ["Document", ".docwalk-document"],
  ["Map", ".docwalk-map-pane"],
] as const)
  test(`${view}: a link to no heading leaves the address, which holds the document`, async ({
    page,
  }) => {
    // "Back to top" is in many a README. The browser put `#top` over the document in the address,
    // so the next reload, or the copied address, showed the sample. Slides never did.
    const doc = docLink("# Talk\n\n## One\n\n[Back to top](#top) or [nowhere](#gone).\n");
    await ready(page, doc);
    await page.getByRole("radio", { name: view }).click();
    for (const name of ["Back to top", "nowhere"]) {
      await page.locator(pane).getByRole("link", { name }).click();
      expect(new URL(page.url()).hash).toBe(doc.slice(1));
    }
    await page.reload();
    await expect(page.locator(".docwalk-doc-title > strong")).toHaveText("Talk");
  });
