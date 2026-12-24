/**
 * Does the deck split a document the same way whatever the web fonts do?
 * Opens documents in the built app, once as a presenter whose fonts had all
 * loaded before anything was measured, then with the font files late or
 * blocked, in the editor's view and as a follower. Compares every page's
 * address and text with the presenter's. See 2026-12-23-font-wait.md.
 *
 * Columns: engine, document, view, fonts, pages, pages with other content than
 * the presenter's, addresses added + missing, time to open, and what had
 * loaded when the deck asked for `document.fonts.ready`.
 *
 *   pnpm build && pnpm preview --port 5640
 *   node docs/research/2026-12-23-font-wait.mjs http://localhost:5640 [engine…]
 */
import { readFileSync } from "node:fs";
import { chromium, firefox, webkit } from "@playwright/test";
import { CORS, fakeRelay } from "../../e2e/helpers.ts";

const [base = "http://localhost:4174", ...picked] = process.argv.slice(2);
const SOURCE = "https://raw.githubusercontent.com/example/docs/main/";
const engines = { chromium, firefox, webkit };
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Turkish needs the latin-ext files.
const turkish = `# Dağıtım planı\n\n${Array.from(
  { length: 12 },
  (_, i) =>
    `## Aşama ${i + 1}: ${"ölçüm sonuçlarını güçlü bir şekilde değerlendirmek için ".repeat(1 + (i % 3))}yığın\n\n${Array.from(
      { length: 5 + i },
      (_, k) =>
        `Paragraf ${k + 1}: ${"Kuyruğa alınan işlerin gecikmesi ölçülür, sınır aşılırsa dağıtım durdurulur. ".repeat(1 + ((i + k) % 3))}\n\n`,
    ).join("")}`,
).join("\n")}`;

// Titles from 35 to 83 characters over a body that fills the slide to a varying height, as in
// a document whose headings are sentences.
const words =
  "Why the ledger keeps every posting and never rewrites a balance once a day has been closed for good".split(
    " ",
  );
const titles = Array.from({ length: 48 }, (_, i) => {
  let title = `${i + 1}.`;
  for (const word of words) if (title.length < 35 + i) title += ` ${word}`;
  return `## ${title}\n\n${Array.from({ length: 6 + (i % 7) }, (_, k) => `Point ${k + 1} of this part, in one line of text.\n\n`).join("")}`;
}).join("\n");

const documents = {
  sample: read("fixtures/ledger-redesign.md"),
  readme: read("README.md"),
  "prior-art": read("docs/prior-art.md"),
  "load-flakes": read("docs/research/2026-12-04-load-flakes.md"),
  turkish,
  titles,
};

// What happens to the page's font files. "blocked" is the control: it says how
// far the fallback fonts move the breaks of a document.
const arms = {
  "fonts first": { first: true },
  "as served": {},
  "300 ms": { delay: 300 },
  "2 s": { delay: 2000 },
  blocked: { block: true },
};

/** Logs what had loaded when `document.fonts.ready` was read, and with `first` makes it wait for every face. */
const watchFonts = (first) => {
  const native = Object.getOwnPropertyDescriptor(FontFaceSet.prototype, "ready").get;
  const deck = /JetBrains|Bricolage|Inter/;
  globalThis.__asked = [];
  // Kept: WebKit collects the wrapper object of `document.fonts`, and this property with it.
  globalThis.__fonts = document.fonts;
  Object.defineProperty(document.fonts, "ready", {
    configurable: true,
    get() {
      const faces = [...document.fonts].filter((f) => deck.test(f.family));
      const names = (status) =>
        [...new Set(faces.filter((f) => f.status === status).map((f) => f.family.split(" ")[0]))]
          .map((f) => f.replace(/"/g, ""))
          .join("+") || "none";
      globalThis.__asked.push(`${names("loaded")}, loading ${names("loading")}`);
      if (!first) return native.call(document.fonts);
      return Promise.all(faces.map((f) => f.load().catch(() => undefined))).then(
        () => document.fonts,
      );
    },
  });
};

/** Opens `url` in a new page of `context` and reads the deck's pages. */
async function pagesOf(context, url, { first, delay, block }) {
  const page = await context.newPage();
  if (block) await page.route(/\.woff2(\?|$)/, (route) => route.abort());
  if (delay)
    await page.route(/\.woff2(\?|$)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      await route.continue().catch(() => undefined);
    });
  await page.addInitScript(watchFonts, Boolean(first));
  const started = Date.now();
  await page.goto(url);
  // Once a frame, where a locator's retries would round the time up. A follower's bar is hidden.
  await page.waitForFunction(
    () => /\d+ slides?/.test(document.querySelector(".docwalk-statusbar")?.textContent ?? ""),
    null,
    { timeout: 60_000 },
  );
  const took = Date.now() - started;
  const pages = await page.evaluate(() =>
    [...document.querySelectorAll(".reveal .slides > section[data-docwalk-id]")].map(
      (s) =>
        `${s.dataset.docwalkId}/${s.dataset.page ?? 1} ${(s.textContent ?? "").replace(/\s+/g, " ")}`,
    ),
  );
  const loaded = await page.evaluate(() => globalThis.__asked[0] ?? "not asked");
  return { page, pages, loaded, took };
}

/** Opens a room from the presenter's page and returns the link its followers use. */
async function followLink(presenter) {
  await presenter.getByRole("button", { name: "More actions" }).click();
  await presenter.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = presenter.getByRole("dialog", { name: "Remote control" });
  await dialog.getByText("Room open").waitFor();
  return dialog.getByRole("textbox", { name: "Follow along link" }).inputValue();
}

for (const [engine, type] of Object.entries(engines)) {
  if (picked.length > 0 && !picked.includes(engine)) continue;
  const browser = await type.launch();
  for (const [name, markdown] of Object.entries(documents)) {
    if (process.env.DOCS && !process.env.DOCS.split(",").includes(name)) continue;
    const context = await browser.newContext({
      baseURL: base,
      viewport: { width: 1440, height: 900 },
      serviceWorkers: "block",
    });
    await fakeRelay(context);
    // A `?src=` link: a follower gets no document whose own link is as long as these.
    await context.route(`${SOURCE}**`, (route) =>
      route.fulfill({ body: markdown, contentType: "text/plain; charset=utf-8", headers: CORS }),
    );
    const link = `/?src=${encodeURIComponent(`${SOURCE}${name}.md`)}`;
    const presenter = await pagesOf(context, link, { first: true });
    const follow = await followLink(presenter.page);
    const whole = new Set(presenter.pages);
    const addresses = new Set(presenter.pages.map((p) => p.split(" ")[0]));
    const report = (view, arm, { pages, loaded, took }) => {
      const seen = new Set(pages.map((p) => p.split(" ")[0]));
      const moved = [...addresses].filter((a) => !seen.has(a)).length;
      const added = [...seen].filter((a) => !addresses.has(a)).length;
      console.log(
        `${engine} | ${name} | ${view} | ${arm} | ${pages.length} | ` +
          `${pages.filter((p) => !whole.has(p)).length} | ${added}+${moved} | ${took} ms | ${loaded}`,
      );
    };
    report("presenter", "fonts first", presenter);
    for (const [view, url] of [
      ["editor", link],
      ["follower", follow],
    ]) {
      for (const [arm, options] of Object.entries(arms)) {
        const result = await pagesOf(context, url, options);
        report(view, arm, result);
        await result.page.close();
      }
    }
    await context.close();
  }
  await browser.close();
}
