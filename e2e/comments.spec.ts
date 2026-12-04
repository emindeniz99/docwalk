import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { docLink, ready, replaceSource } from "./helpers";

/**
 * Comments (decision 55), end to end in the built app: they anchor to
 * headings and diagram nodes, live in this browser, travel in the share
 * link and as a sidecar file, and an anchor that disappears leaves its
 * comment visible as orphaned instead of losing it.
 */

const DOC = [
  "# Ledger plan",
  "",
  "## Goals",
  "",
  "Keep every entry.",
  "",
  "## Architecture",
  "",
  "```mermaid",
  "flowchart LR",
  "  client[Client] --> api_gw[API gateway]",
  "```",
  "",
  "## Risks",
  "",
  "Few.",
  "",
].join("\n");

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoSeriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  const serious = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  expect(serious).toEqual([]);
}

const panel = (page: Page) => page.getByRole("complementary", { name: "Comments" });

/**
 * Opens DOC with the comments panel open: by link, or pasted for a test that
 * reloads "/" and needs DOC back as the draft.
 */
async function openWithDoc(page: Page, { paste = false } = {}) {
  if (paste) {
    await ready(page);
    await replaceSource(page, DOC);
  } else await ready(page, docLink(DOC));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(4);
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(panel(page)).toBeVisible();
}

async function addComment(page: Page, about: RegExp | string, text: string) {
  await panel(page)
    .getByRole("button", { name: /About$/ })
    .click();
  // The outline is a listbox too; pick from the anchor list that just opened.
  await page.locator(".docwalk-comments-popover").getByRole("option", { name: about }).click();
  await panel(page).getByRole("textbox", { name: "New comment" }).fill(text);
  await panel(page).getByRole("button", { name: "Add comment" }).click();
  await expect(panel(page).getByRole("status")).toHaveText("Comment added.");
}

test("add a comment, see it counted, share the link, and the recipient gets it", async ({
  page,
  browser,
}) => {
  await openWithDoc(page);
  // Comment text is plain text: markup in it must stay text, never become HTML.
  await addComment(page, "Goals", "Which quarter?\n<img src=x onerror=alert(1)>");
  await expect(panel(page).getByText("<img src=x onerror=alert(1)>")).toBeVisible();
  await expect(panel(page).locator("img")).toHaveCount(0);

  // The outline counts it on its section, and the slide marker appears there.
  await expect(page.locator(".docwalk-outline-item", { hasText: "Goals" })).toContainText(
    "1 comment",
  );
  await page.locator(".docwalk-outline-item", { hasText: "Goals" }).click();
  await expect(page.getByRole("button", { name: /1 comment on this section/ })).toBeVisible();

  await page.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog", { name: "Share this document" });
  await expect(dialog.getByRole("checkbox", { name: "Include 1 comment" })).toBeChecked();
  const field = dialog.getByRole("textbox", { name: "Link" });
  await expect(field).toHaveValue(/#doc=[\w-]+&c=[\w-]+$/);
  const link = await field.inputValue();

  // Unticking leaves a link with the document only.
  // Pressed where a pointer user presses it: the label, which holds the drawn box.
  await dialog.getByText("Include 1 comment").click();
  await expect(dialog.getByRole("checkbox", { name: "Include 1 comment" })).not.toBeChecked();
  await expect(field).toHaveValue(/#doc=[\w-]+$/);

  // The recipient is someone else: a fresh profile with no copy of these comments.
  const recipient = await browser.newContext();
  const other = await recipient.newPage();
  await ready(other, link);
  await expect(other.locator(".docwalk-notice")).toContainText("This link carries 1 comment");
  // Imported once: a reload must not resurrect a comment deleted since.
  await expect.poll(() => other.evaluate(() => location.hash)).not.toContain("&c=");
  await other.getByRole("button", { name: "Show comments" }).click();
  await expect(panel(other).getByText("Which quarter?")).toBeVisible();
  await recipient.close();
});

test("a diagram node takes comments; a renamed heading orphans its comments instead of losing them", async ({
  page,
}) => {
  await openWithDoc(page, { paste: true });
  await addComment(page, /API gateway \(api_gw\)/, "Do we need a gateway?");
  await addComment(page, "Risks", "List them.");
  // The node glows on the slide; the panel groups the comment under the node.
  await expect(page.locator(".docwalk-deck-pane g[data-docwalk-comments]")).toHaveCount(1);
  await expect(
    panel(page).getByRole("button", {
      name: "Diagram node API gateway (api_gw): show on the slide",
    }),
  ).toBeVisible();

  await replaceSource(page, DOC.replace("## Risks", "## Open questions"));
  await expect(panel(page).getByRole("heading", { name: "Orphaned (1)" })).toBeVisible();
  await expect(panel(page).getByText("Heading #risks")).toBeVisible();
  await expect(panel(page).getByText("List them.")).toBeVisible();

  // Edited text stays the draft, and its comments come back with it after a reload.
  await ready(page, "/");
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(panel(page).getByText("Do we need a gateway?")).toBeVisible();
  await expect(panel(page).getByText("List them.")).toBeVisible();
});

test("edit, resolve and delete a comment", async ({ page }) => {
  await openWithDoc(page);
  await addComment(page, "Goals", "First take");
  const item = panel(page).locator(".docwalk-comments-item");
  await item.getByRole("button", { name: "Edit comment" }).click();
  await panel(page).getByRole("textbox", { name: "Edit comment" }).fill("Second take");
  await panel(page).getByRole("button", { name: "Save" }).click();
  await expect(item).toContainText("Second take");
  await expect(item).toContainText("edited");

  await item.getByRole("button", { name: "Resolve comment" }).click();
  await expect(panel(page).getByText("No open comments.")).toBeVisible();
  await expect(page.locator(".docwalk-outline-item", { hasText: "Goals" })).not.toContainText(
    "comment",
  );
  await panel(page).getByRole("radio", { name: "Resolved (1)" }).click();
  await panel(page).getByRole("button", { name: "Delete comment" }).click();
  await panel(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(panel(page).getByText("No resolved comments.")).toBeVisible();
  // Focus does not fall to the page when the comment's buttons go away.
  await expect(panel(page).getByRole("heading", { name: "Comments" })).toBeFocused();
});

test("a comment resolved and reopened without an edit does not read edited (decisions 171, 185)", async ({
  page,
}) => {
  // "edited" says the text changed; a reopen changed only the comment's state.
  await openWithDoc(page);
  await addComment(page, "Goals", "Untouched text");
  const item = panel(page).locator(".docwalk-comments-item");
  await item.getByRole("button", { name: "Resolve comment" }).click();
  await panel(page).getByRole("radio", { name: "Resolved (1)" }).click();
  await item.getByRole("button", { name: "Reopen comment" }).click();
  await panel(page).getByRole("radio", { name: "Open (1)" }).click();
  await expect(item).toContainText("Untouched text");
  await expect(item.locator(".docwalk-comments-meta")).not.toContainText("edited");
  // A reload reads the stored copy, which must carry the same answer.
  await page.reload();
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(item).toContainText("Untouched text");
  await expect(item.locator(".docwalk-comments-meta")).not.toContainText("edited");
});

/** Starts presenting from the header and waits for the present view. */
async function present(page: Page) {
  await page.getByRole("button", { name: "Present" }).first().click();
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "present");
}

/** Leaves presenting with Escape, as app.spec does on every engine. */
async function stopPresenting(page: Page) {
  await page.locator(".reveal").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".docwalk-app")).toHaveAttribute("data-view", "edit");
}

test("text typed in the panel is still there after presenting (decision 135)", async ({ page }) => {
  // Presenting unmounted the whole panel, and a half-written comment with it.
  await openWithDoc(page);
  const box = panel(page).getByRole("textbox", { name: "New comment" });
  await box.fill("Half a thought");
  await present(page);
  await expect(panel(page)).toBeHidden();
  await stopPresenting(page);
  await expect(panel(page)).toBeVisible();
  await expect(box).toHaveValue("Half a thought");
});

test("a commented diagram node does not glow while presenting (decision 94)", async ({ page }) => {
  // Comment marks are off while presenting: the audience sees the slide as written.
  await openWithDoc(page);
  await addComment(page, /API gateway \(api_gw\)/, "Do we need a gateway?");
  const glowing = () =>
    page
      .locator(".docwalk-deck-pane g.node")
      .evaluateAll((nodes) => nodes.filter((n) => getComputedStyle(n).filter !== "none").length);
  await expect.poll(glowing).toBe(1);
  await present(page);
  await expect.poll(glowing).toBe(0);
  await stopPresenting(page);
  await expect.poll(glowing).toBe(1);
});

test("a link with comments pasted over another linked document gives them to the new one (decision 65)", async ({
  page,
}) => {
  // Pasting a share link into the address bar changes only the hash. The
  // link's comments decoded before the new document took over, and merged
  // into the document still on screen.
  const OTHER = "# Other plan\n\n## Goals\n\nElsewhere.\n";
  const carried = deflateRawSync(
    JSON.stringify({
      format: "docwalk-comments",
      version: 1,
      comments: [
        {
          id: "carried-by-the-link",
          anchor: { kind: "heading", slug: "goals" },
          text: "Carried by the link",
          created: 1_700_000_000_000,
          updated: 1_700_000_000_000,
          resolved: false,
        },
      ],
    }),
  ).toString("base64url");
  await ready(page, docLink(OTHER));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(2);
  await page.evaluate(
    (hash) => {
      location.hash = hash;
    },
    `${docLink(DOC).slice(1)}&c=${carried}`,
  );
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(4);
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(panel(page).getByText("Carried by the link")).toBeVisible();

  // The document that was on screen keeps none of them.
  await page.evaluate((hash) => {
    location.hash = hash;
  }, docLink(OTHER).slice(1));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(2);
  await expect(panel(page).getByText("No open comments.")).toBeVisible();
});

test("export the sidecar, refuse a hostile one, import a valid one", async ({ page }, info) => {
  await openWithDoc(page);
  await addComment(page, "Goals", "Exported comment");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    panel(page)
      .getByRole("button", { name: /^Export comments as/ })
      .click(),
  ]);
  expect(download.suggestedFilename()).toBe("ledger-plan.comments.json");
  const saved = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(saved).toMatchObject({ format: "docwalk-comments", version: 1 });
  expect(saved.comments).toHaveLength(1);

  const chooser = async (name: string, body: string) => {
    const [fc] = await Promise.all([
      page.waitForEvent("filechooser"),
      panel(page).getByRole("button", { name: "Import comments file" }).click(),
    ]);
    await fc.setFiles({ name, mimeType: "application/json", buffer: Buffer.from(body) });
  };

  await chooser(
    "evil.json",
    JSON.stringify({ format: "docwalk-comments", version: 1, comments: [{ id: "<x>" }] }),
  );
  await expect(panel(page).getByRole("status")).toHaveText(/damaged/);

  const imported = {
    ...saved,
    comments: [{ ...saved.comments[0], id: "from-a-colleague", text: "Imported comment" }],
  };
  await chooser("ledger-plan.comments.json", JSON.stringify(imported));
  await expect(panel(page).getByRole("status")).toHaveText("Imported 1 comment.");
  await expect(panel(page).getByText("Imported comment")).toBeVisible();
  await expect(panel(page).getByText("Exported comment")).toBeVisible();
  void info;
});

test("document mode marks commented headings, and the marker opens the panel", async ({ page }) => {
  await openWithDoc(page);
  await addComment(page, "Risks", "Marker check");
  await panel(page).getByRole("button", { name: "Close comments" }).click();
  await expect(panel(page)).toHaveCount(0);
  // Closing gives focus back to the toggle.
  await expect(page.getByRole("button", { name: /^Comments/ })).toBeFocused();
  await page.getByRole("radio", { name: "Document" }).click();
  await page.getByRole("button", { name: "1 comment on “Risks”" }).click();
  await expect(panel(page).getByRole("button", { name: /About$/ })).toContainText("Risks");
});

test("the comments panel passes axe", async ({ page }) => {
  await openWithDoc(page);
  await addComment(page, /API gateway/, "Axe check");
  await expectNoSeriousViolations(page);
});

test("on a 390 px phone the panel is a sheet that passes axe and closes with Escape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, docLink(DOC));
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Comments" }).click();
  const sheet = page.getByRole("dialog", { name: "Comments" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("textbox", { name: "New comment" }).fill("From a phone");
  await sheet.getByRole("button", { name: "Add comment" }).click();
  await expect(sheet.getByText("From a phone")).toBeVisible();
  const box = await sheet.boundingBox();
  expect(box?.width ?? Infinity).toBeLessThanOrEqual(390);
  await expectNoSeriousViolations(page);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("a commented heading on the scaled slide gets a marker at its text that opens the panel", async ({
  page,
}) => {
  // Decision 94: reveal.js scales the slide to its pane; the marker beside the heading
  // must stay big enough to hit, at the end of the heading's text.
  await openWithDoc(page);
  await addComment(page, "Goals", "Marker on the slide");
  await panel(page).getByRole("button", { name: "Close comments" }).click();
  await page.locator(".docwalk-outline-item", { hasText: "Goals" }).click();

  const stage = page.locator(".docwalk-deck-pane .reveal .slides");
  const marker = page.locator(".docwalk-deck-pane").getByRole("button", {
    name: "1 comment on “Goals”",
  });
  const heading = stage.locator("section.present [id='user-content-goals']");
  const scale = () =>
    stage.evaluate((el) => el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth);
  /** The marker's distance from the end of the heading's text, and from its middle line. */
  const offset = async () => {
    const box = (await marker.boundingBox())!;
    const line = await heading.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = [...range.getClientRects()].at(-1)!;
      return { right: r.right, middle: r.top + r.height / 2 };
    });
    return { x: box.x - line.right, y: Math.abs(box.y + box.height / 2 - line.middle) };
  };

  await expect(marker).toBeVisible();
  const before = await scale();
  expect(before).toBeLessThan(1);
  const box = (await marker.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(23.99);
  expect(box.height).toBeGreaterThanOrEqual(23.99);
  const at = await offset();
  expect(at.x).toBeGreaterThan(0);
  expect(at.x).toBeLessThanOrEqual(8 * before + 1);
  expect(at.y).toBeLessThan(1);
  // The marker sits beside the pages, so no page (and no export or overview copy of one) holds it.
  await expect(stage.locator("section .docwalk-slide-marker")).toHaveCount(0);
  // The slide chip stays: it is the keyboard path to the panel.
  await expect(page.getByRole("button", { name: /1 comment on this section/ })).toBeVisible();

  // Opening the panel narrows the deck pane, so reveal.js scales the slide again.
  await marker.click();
  await expect(panel(page).getByRole("button", { name: /About$/ })).toContainText("Goals");
  await expect.poll(scale).not.toBe(before);
  await expect
    .poll(async () => {
      const now = await offset();
      return now.x > 0 && now.x <= 8 * (await scale()) + 1 && now.y < 1;
    })
    .toBe(true);
  const after = (await marker.boundingBox())!;
  expect(after.height).toBeGreaterThanOrEqual(23.99);
});

test("a display name goes on new comments, stays in this browser and travels in the link", async ({
  page,
  browser,
}) => {
  // Decision 97. "Reviewer A" is a role label, not a person (AGENTS.md rule 10).
  await openWithDoc(page, { paste: true });
  const name = panel(page).getByRole("textbox", { name: "Your name" });
  await expect(name).toHaveValue("");
  await name.fill("Reviewer A");
  await addComment(page, "Goals", "Signed note");
  const signed = panel(page).locator(".docwalk-comments-item", { hasText: "Signed note" });
  await expect(signed.locator(".docwalk-comments-author")).toHaveText("Reviewer A");

  // Kept in this browser's localStorage, so a reload fills the field again.
  await ready(page, "/");
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(name).toHaveValue("Reviewer A");

  // Clearing the field stops naming new comments; the earlier one keeps its name.
  await name.fill("");
  await addComment(page, "Risks", "Unsigned note");
  const unsigned = panel(page).locator(".docwalk-comments-item", { hasText: "Unsigned note" });
  await expect(unsigned.locator(".docwalk-comments-author")).toHaveCount(0);
  await expect(signed.locator(".docwalk-comments-author")).toHaveText("Reviewer A");

  // The share dialog says the name travels in the clear; the recipient sees it.
  await page.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog", { name: "Share this document" });
  await expect(dialog).toContainText(
    "Comments written under a name carry that name in the link, in the clear.",
  );
  const link = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
  const recipient = await browser.newContext();
  const other = await recipient.newPage();
  await ready(other, link);
  await other.getByRole("button", { name: "Show comments" }).click();
  const received = panel(other).locator(".docwalk-comments-item", { hasText: "Signed note" });
  await expect(received.locator(".docwalk-comments-author")).toHaveText("Reviewer A");
  // The sender's name is not the recipient's: their own field starts empty.
  await expect(panel(other).getByRole("textbox", { name: "Your name" })).toHaveValue("");
  await recipient.close();
});

test("a deleted comment stays deleted when an older sidecar is imported", async ({ page }) => {
  // Decision 95: the deletion leaves a tombstone that beats the older copy in the file.
  await openWithDoc(page, { paste: true });
  await addComment(page, "Goals", "Soon deleted");
  await addComment(page, "Risks", "Kept");
  const exportFile = async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      panel(page)
        .getByRole("button", { name: /^Export comments as/ })
        .click(),
    ]);
    return readFile((await download.path())!, "utf8");
  };
  const older = await exportFile();
  const importFile = async (body: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      panel(page).getByRole("button", { name: "Import comments file" }).click(),
    ]);
    await chooser.setFiles({
      name: "ledger-plan.comments.json",
      mimeType: "application/json",
      buffer: Buffer.from(body),
    });
  };

  const item = panel(page).locator(".docwalk-comments-item", { hasText: "Soon deleted" });
  await item.getByRole("button", { name: "Delete comment" }).click();
  await panel(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(panel(page).getByText("Soon deleted")).toHaveCount(0);

  await importFile(older);
  await expect(panel(page).getByRole("status")).toHaveText(
    "Nothing new: every comment in the file is already here.",
  );
  await expect(panel(page).getByText("Soon deleted")).toHaveCount(0);
  await expect(panel(page).getByText("Kept")).toBeVisible();

  // The next export carries the deletion as an id and a time, never the deleted text.
  const deletedId = (
    JSON.parse(older) as { comments: { id: string; text: string }[] }
  ).comments.find((c) => c.text === "Soon deleted")!.id;
  const newer = await exportFile();
  expect(newer).not.toContain("Soon deleted");
  expect(JSON.parse(newer)).toMatchObject({ deleted: [{ id: deletedId }] });

  // The tombstone is stored: after a reload the older file still cannot bring the comment back.
  await ready(page, "/");
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(panel(page).getByText("Kept")).toBeVisible();
  await importFile(older);
  await expect(panel(page).getByRole("status")).toHaveText(
    "Nothing new: every comment in the file is already here.",
  );
  await expect(panel(page).getByText("Soon deleted")).toHaveCount(0);
});

test("a sidecar that deletes comments here keeps them until the user deletes them", async ({
  page,
}) => {
  // Decision 119: a file names any ids it likes, so it deletes nothing here without asking.
  await openWithDoc(page);
  await addComment(page, "Goals", "Mine to keep");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    panel(page)
      .getByRole("button", { name: /^Export comments as/ })
      .click(),
  ]);
  const exported = JSON.parse(await readFile((await download.path())!, "utf8")) as {
    comments: { id: string; updated: number }[];
  };
  const mine = exported.comments[0]!;
  const hostile = JSON.stringify({
    ...exported,
    comments: [],
    deleted: [{ id: mine.id, deleted: mine.updated + 1000 }],
  });
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    panel(page).getByRole("button", { name: "Import comments file" }).click(),
  ]);
  await chooser.setFiles({
    name: "from-someone.comments.json",
    mimeType: "application/json",
    buffer: Buffer.from(hostile),
  });
  await expect(panel(page).getByRole("status")).toHaveText(
    "It also deletes 1 of your comments here; it stays unless you delete it.",
  );
  await expect(panel(page).getByText("Mine to keep")).toBeVisible();

  await panel(page).getByRole("button", { name: "Delete 1 comment" }).click();
  await expect(panel(page).getByRole("status")).toHaveText("Deleted 1 comment.");
  await expect(panel(page).getByText("Mine to keep")).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Delete 1 comment" })).toHaveCount(0);
});

/** How many refused texts (decision 200) this browser's comment records hold. */
function storedRefusals(page: Page) {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("docwalk-comments");
        open.addEventListener("error", () => reject(open.error));
        open.addEventListener("success", () => {
          const all = open.result.transaction("documents").objectStore("documents").getAll();
          all.addEventListener("success", () => {
            open.result.close();
            const records = all.result as { refused?: unknown[] }[];
            resolve(records.reduce((n, r) => n + (r.refused?.length ?? 0), 0));
          });
        });
      }),
  );
}

/** The one comment the panel's export holds, as the sidecar writes it. */
async function exportedComment(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    panel(page)
      .getByRole("button", { name: /^Export comments as/ })
      .click(),
  ]);
  const file = JSON.parse(await readFile((await download.path())!, "utf8")) as {
    comments: { id: string; text: string; updated: number }[];
  };
  return { file, mine: file.comments[0]! };
}

test("a link with a newer text for a comment here changes nothing until the reader answers (decision 196)", async ({
  page,
}) => {
  // A link is written by anyone and names any ids it likes: by "last edit wins"
  // alone it rewrote a reviewer's comment while the deck loaded.
  await openWithDoc(page);
  await addComment(page, "Goals", "Mine to keep");
  const { file, mine } = await exportedComment(page);
  const hostile = '<img src=x onerror="document.title=1">Rewritten by the link';
  const carried = deflateRawSync(
    JSON.stringify({
      ...file,
      comments: [{ ...mine, text: hostile, updated: mine.updated + 1000 }],
    }),
  ).toString("base64url");

  // The same document's link with the changed copy, pasted into the address bar.
  await page.evaluate(
    (hash) => {
      location.hash = hash;
    },
    `${docLink(DOC).slice(1)}&c=${carried}`,
  );
  await expect(page.locator(".docwalk-notice")).toContainText(
    "It has a newer text for 1 of your comments here; it stays as it is until you choose.",
  );
  await page.locator(".docwalk-notice").getByRole("button", { name: "Show comments" }).click();
  const item = panel(page).locator(".docwalk-comments-item", { hasText: "Mine to keep" });
  await expect(item.locator(".docwalk-comments-text")).toHaveText("Mine to keep");
  // The offered text is shown as text: its markup made no element and ran nothing.
  await expect(item.locator(".docwalk-comments-offer-text")).toHaveText(hostile);
  await expect(panel(page).locator("img")).toHaveCount(0);
  expect(await page.title()).not.toBe("1");

  await item.getByRole("button", { name: "Keep my text" }).click();
  await expect(panel(page).getByRole("status")).toHaveText("Your text stays.");
  await expect(panel(page).locator(".docwalk-comments-offer")).toHaveCount(0);

  // The link's comments left the address at import, so a reload asks nothing and changes nothing.
  await expect.poll(() => page.evaluate(() => location.hash)).not.toContain("&c=");
  await page.reload();
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(4);
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(panel(page).getByText("Mine to keep")).toBeVisible();
  await expect(panel(page).locator(".docwalk-comments-offer")).toHaveCount(0);
  await expect(panel(page).getByText("Rewritten by the link")).toHaveCount(0);
});

test("a text refused from a link is not offered when the same link opens again; another text is (decision 200)", async ({
  page,
}) => {
  // Under 196 the refusal lasted until the page closed, so the same link asked again.
  await openWithDoc(page);
  await addComment(page, "Goals", "Mine to keep");
  const { file, mine } = await exportedComment(page);
  const linkWith = (text: string, later: number) =>
    `${docLink(DOC)}&c=${deflateRawSync(
      JSON.stringify({ ...file, comments: [{ ...mine, text, updated: mine.updated + later }] }),
    ).toString("base64url")}`;
  const offer =
    "It has a newer text for 1 of your comments here; it stays as it is until you choose.";
  const notice = page.locator(".docwalk-notice");

  const refused = linkWith("Refused wording", 1000);
  await page.evaluate((hash) => {
    location.hash = hash;
  }, refused.slice(1));
  await expect(notice).toContainText(offer);
  await notice.getByRole("button", { name: "Show comments" }).click();
  await panel(page).getByRole("button", { name: "Keep my text" }).click();
  await expect(panel(page).getByRole("status")).toHaveText("Your text stays.");
  // The refusal is written after the status shows. WebKit drops a write the page
  // left before it committed (1 of 12 runs on four workers), so wait for it.
  await expect.poll(() => storedRefusals(page)).toBe(1);

  // The same link, opened in a new page load.
  await page.goto("about:blank");
  await ready(page, refused);
  await expect(notice).toContainText("This link carries 1 comment; open Comments to read it.");
  await expect(notice).not.toContainText(offer);
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(panel(page).locator(".docwalk-comments-text")).toHaveText("Mine to keep");
  await expect(panel(page).locator(".docwalk-comments-offer")).toHaveCount(0);

  // A link with another text for the same comment asks again.
  await page.goto("about:blank");
  await ready(page, linkWith("Another wording", 2000));
  await expect(notice).toContainText(offer);
  await notice.getByRole("button", { name: "Show comments" }).click();
  await expect(panel(page).locator(".docwalk-comments-offer-text")).toHaveText("Another wording");
});

test("a sidecar with a newer text is applied when the reader takes it, and stays after a reload (decision 196)", async ({
  page,
}) => {
  await openWithDoc(page);
  await addComment(page, "Goals", "First wording");
  const { file, mine } = await exportedComment(page);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    panel(page).getByRole("button", { name: "Import comments file" }).click(),
  ]);
  await chooser.setFiles({
    name: "from-a-colleague.comments.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        ...file,
        comments: [{ ...mine, text: "Second wording", updated: mine.updated + 1000 }],
      }),
    ),
  });
  await expect(panel(page).getByRole("status")).toHaveText(
    "It has a newer text for 1 of your comments here; it stays as it is until you choose.",
  );
  const item = panel(page).locator(".docwalk-comments-item", { hasText: "First wording" });
  await expect(item.locator(".docwalk-comments-text")).toHaveText("First wording");
  await expect(item.locator(".docwalk-comments-offer-text")).toHaveText("Second wording");
  await expectNoSeriousViolations(page);

  await item.getByRole("button", { name: "Use this text" }).click();
  await expect(panel(page).getByRole("status")).toHaveText("Text replaced.");
  await expect(panel(page).locator(".docwalk-comments-text")).toHaveText("Second wording");
  await expect(panel(page).locator(".docwalk-comments-offer")).toHaveCount(0);

  await page.reload();
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(4);
  await page.getByRole("button", { name: /^Comments/ }).click();
  await expect(panel(page).locator(".docwalk-comments-text")).toHaveText("Second wording");
});

// Two diagrams for one heading that both have a node `a`.
const CLIENT = ["```mermaid", "flowchart LR", "  a[Client] --> b[Gateway]", "```"].join("\n");
const QUEUE = ["```mermaid", "flowchart LR", "  a[Queue] --> c[Worker]", "```"].join("\n");
const underArchitecture = (...diagrams: string[]) =>
  ["# Swap check", "", "## Architecture", "", diagrams.join("\n\n"), ""].join("\n");

test("swapping two diagrams under one heading keeps each node comment on its own diagram", async ({
  page,
}) => {
  // Decision 96: a position-only match would move the comment on the queue's `a`
  // to the client's `a` without a word.
  await ready(page);
  await replaceSource(page, underArchitecture(CLIENT, QUEUE));
  await expect(page.locator(".docwalk-deck-pane svg g.node")).toHaveCount(4);
  await page.getByRole("button", { name: /^Comments/ }).click();
  await addComment(page, /Queue \(a\)/, "Is the queue durable?");
  await addComment(page, /Gateway \(b\)/, "Who runs the gateway?");
  const glowing = page.locator(".docwalk-deck-pane g[data-docwalk-comments]");
  await expect(glowing).toHaveCount(2);

  await replaceSource(page, underArchitecture(QUEUE, CLIENT));
  // Wait for the rebuilt deck: the first diagram on the stage is now the queue.
  await expect(page.locator(".docwalk-deck-pane svg g.node").first()).toContainText("Queue");
  await expect(panel(page).getByRole("heading", { name: /^Orphaned/ })).toHaveCount(0);
  await expect(
    panel(page).getByRole("button", { name: "Diagram node Queue (a): show on the slide" }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole("button", { name: "Diagram node Gateway (b): show on the slide" }),
  ).toBeVisible();
  await expect(glowing).toHaveCount(2);
  await expect(glowing.filter({ hasText: "Queue" })).toHaveCount(1);
  await expect(glowing.filter({ hasText: "Gateway" })).toHaveCount(1);
  await expect(glowing.filter({ hasText: "Client" })).toHaveCount(0);
});
