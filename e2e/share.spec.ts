import { expect, test } from "@playwright/test";
import {
  CORS,
  docLink,
  docTitle,
  outline,
  ready,
  REMOTE_DOC,
  replaceSource,
  SHORT_DOC,
} from "./helpers";

/**
 * Sharing and drafts (decision 7). A pasted document exists only in this
 * browser, so the link and the autosave are the only ways it survives; both
 * depend on App feeding the current text and source to the share module.
 */

test("a #doc= link round-trips: copy it, open it in a new page, get the same slides", async ({
  page,
  context,
  browserName,
}) => {
  // Only Chromium lets a test grant clipboard access; Firefox and WebKit throw
  // "Unknown permission". The copied text is recorded on its way to the real
  // clipboard instead, so every engine checks the same link.
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  await context.addInitScript(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text: string) => {
      (window as unknown as { copied: string }).copied = text;
      return write(text);
    };
  });
  await ready(page);
  await replaceSource(page, SHORT_DOC);
  await expect(docTitle(page)).toHaveText("Round trip");
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);

  await page.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog", { name: "Share this document" });
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Link copied.");
  const link = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  // An edited document shares its text, not the sample it started from.
  expect(link).toMatch(new RegExp(`^${new URL(page.url()).origin}/#doc=[\\w-]+$`));

  const other = await context.newPage();
  await ready(other, link);
  await expect(docTitle(other)).toHaveText("Round trip");
  await expect(other.locator(".docwalk-doc-title")).toContainText("Opened from a shared link");
  expect(await outline(other)).toEqual(await outline(page));
});

test("a pasted document survives a reload as a draft, but never replaces a linked document", async ({
  page,
}) => {
  await ready(page);
  await replaceSource(page, "# Draft that survives\n\n## Kept\n\nStill here.\n");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("docwalk.draft")))
    .toContain("Draft that survives");

  await ready(page, "/");
  await expect(docTitle(page)).toHaveText("Draft that survives");
  await expect(page.locator(".docwalk-doc-title")).toContainText("Pasted · saved in this browser");

  // Someone opening a shared ?src= link expects that document, not their own old draft.
  const raw = "https://raw.githubusercontent.com/acme/docs/main/design.md";
  await page.route(raw, (route) =>
    route.fulfill({ contentType: "text/plain", headers: CORS, body: REMOTE_DOC }),
  );
  await ready(page, `/?src=${encodeURIComponent(raw)}`);
  await expect(docTitle(page)).toHaveText("Remote design doc");
  // ...and loading it did not overwrite the draft either.
  expect(await page.evaluate(() => localStorage.getItem("docwalk.draft"))).toContain(
    "Draft that survives",
  );
});

test("the tab whose draft another tab replaced says so, and can save its text again", async ({
  page,
  context,
}) => {
  // Decision 230: there is one draft slot. The first tab went on saying "saved in this
  // browser", and a reload showed the second tab's text in place of its own.
  await ready(page);
  await replaceSource(page, "# First tab\n\n## One\n\nFirst text.\n");
  const saved = () => page.evaluate(() => localStorage.getItem("docwalk.draft"));
  await expect.poll(saved).toContain("First text");
  const other = await context.newPage();
  await ready(other);
  await replaceSource(other, "# Second tab\n\n## Two\n\nSecond text.\n");
  await expect.poll(saved).toContain("Second text");

  const title = page.locator(".docwalk-doc-title");
  await expect(title).toContainText("Pasted · not saved in this browser");
  const notice = page.locator(".docwalk-notice-region");
  await expect(notice).toContainText("Another tab saved its text as the draft");
  await notice.getByRole("button", { name: "Replace my draft" }).click();
  await expect(title).toContainText("Pasted · saved in this browser");
  expect(await saved()).toContain("First text");
  // Now the second tab is the one that must know.
  await expect(other.locator(".docwalk-doc-title")).toContainText("not saved in this browser");
  await ready(page);
  await expect(docTitle(page)).toHaveText("First tab");
});

test("edits of a shared document are still there after a reload", async ({ page }) => {
  // The header says "saved in this browser", and they were; but the address still held the
  // link, which a reload loads before the draft, so the old text came back with no word.
  await ready(page, docLink("# Shared\n\n## Alpha\n\nFrom a colleague.\n"));
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\nAn hour of my own work.\n");
  await expect(page.locator(".docwalk-doc-title")).toContainText("Pasted · saved in this browser");

  await page.reload();
  await expect(page.locator(".cm-content")).toContainText("An hour of my own work.");
  await expect(page.locator(".cm-content")).toContainText("From a colleague.");
});
