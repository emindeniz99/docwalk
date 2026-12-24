/**
 * How long the bundled sample takes to open in two builds, in the editor's
 * view and as a follower, opened in turn. See 2026-12-23-font-wait.md.
 *
 *   node docs/research/2026-12-23-font-wait-cost.mjs <old url> <new url> [opens] [engine…]
 *
 * DELAY=1000 holds each font file back for that many milliseconds. Prints the
 * median and least time from navigation to a finished deck, and the font files
 * and other origins each view asked for.
 */
import { readFileSync } from "node:fs";
import { chromium, firefox, webkit } from "@playwright/test";
import { CORS, fakeRelay } from "../../e2e/helpers.ts";

const [before, after, opens = "12", ...picked] = process.argv.slice(2);
const markdown = readFileSync(
  new URL("../../fixtures/ledger-redesign.md", import.meta.url),
  "utf8",
);
const SOURCE = "https://raw.githubusercontent.com/example/docs/main/sample.md";
const link = `/?src=${encodeURIComponent(SOURCE)}`;
const delay = Number(process.env.DELAY ?? 0);
const finished = () =>
  /\d+ slides?/.test(document.querySelector(".docwalk-statusbar")?.textContent ?? "") &&
  performance.now();

/** A context on one build with a presenter's room open, and its followers' link. */
async function room(browser, baseURL) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  await fakeRelay(context);
  await context.route(SOURCE, (route) =>
    route.fulfill({ body: markdown, contentType: "text/plain; charset=utf-8", headers: CORS }),
  );
  const presenter = await context.newPage();
  await presenter.goto(link);
  await presenter.waitForFunction(finished);
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await dialog.getByText("Room open").waitFor();
  const follow = await dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
  return { context, views: { editor: link, follower: follow } };
}

async function open(context, url) {
  const page = await context.newPage();
  const asked = new Set();
  page.on("request", (request) => {
    const { protocol, hostname, pathname } = new URL(request.url());
    if (!protocol.startsWith("http")) return;
    if (pathname.endsWith(".woff2")) asked.add(pathname.split("/").at(-1));
    if (hostname !== "localhost") asked.add(hostname);
  });
  if (delay)
    await page.route(/\.woff2$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      await route.continue().catch(() => undefined);
    });
  await page.goto(url);
  const time = await (await page.waitForFunction(finished, null, { timeout: 60_000 })).jsonValue();
  await page.close();
  return { time, asked };
}

for (const [engine, type] of Object.entries({ chromium, firefox, webkit })) {
  if (picked.length > 0 && !picked.includes(engine)) continue;
  const browser = await type.launch();
  const builds = [
    ["before", await room(browser, before)],
    ["after", await room(browser, after)],
  ];
  const results = {};
  for (let i = 0; i < Number(opens); i++)
    for (const [build, { context, views }] of i % 2 ? builds.toReversed() : builds)
      for (const [view, url] of Object.entries(views)) {
        const { time, asked } = await open(context, url);
        const result = (results[`${build} ${view}`] ??= { times: [], asked });
        result.times.push(Math.round(time));
      }
  for (const [name, { times, asked }] of Object.entries(results)) {
    const sorted = times.toSorted((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    console.log(`${engine} | ${name} | median ${median} ms | least ${sorted[0]} ms |`, ...asked);
  }
  await browser.close();
}
