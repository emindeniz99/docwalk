// Measures the two-column prototype of decision 203. See ../2026-12-23-two-column.md.
//
//   node docs/research/2026-12-23-two-column/run.mjs [--shots] [--time] [--check]
//
// ENGINE=firefox or webkit runs another engine.
// Needs PLAYWRIGHT_BROWSERS_PATH (or an installed Playwright Chromium). The
// server listens on DOCWALK_E2E_PORT, 4174 by default.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "@playwright/test";
import { port, root, serve } from "./server.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const flag = (name) => process.argv.includes(`--${name}`);

const server = await serve();
const browser = await { chromium, firefox, webkit }[process.env.ENGINE ?? "chromium"].launch();

const docs = readdirSync(`${here}fixtures`)
  .filter((f) => f.endsWith(".md"))
  .map((f) => ({
    name: f.replace(/\.md$/, ""),
    text: readFileSync(`${here}fixtures/${f}`, "utf8"),
  }));
docs.push({ name: "sample", text: readFileSync(`${root}fixtures/ledger-redesign.md`, "utf8") });

const open = async (deviceScaleFactor) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  await page.goto(`http://localhost:${port}/docs/research/2026-12-23-two-column/index.html`);
  await page.waitForFunction(() => window.prototype, null, { timeout: 60_000 });
  return page;
};
const run = (page, options) => page.evaluate((o) => window.prototype.run(o), options);
const section = (address) => address.slice(0, address.lastIndexOf("/"));
const count = (list) => {
  const n = {};
  for (const x of list) n[x] = (n[x] ?? 0) + 1;
  return Object.entries(n)
    .toSorted((a, b) => b[1] - a[1])
    .map(([k, v]) => `${v} ${k}`)
    .join(", ");
};

const line = (list) =>
  list
    .map((p) => `${p.scale ?? "-"}${p.columns ? "|2col" : ""}${p.flagged ? `!${p.flagged}` : ""}`)
    .join(" ");

const median = (l) => l.toSorted((a, b) => a - b)[l.length >> 1];

try {
  const page = await open(0.5);
  const shots = [];
  for (const doc of docs) {
    await page.evaluate((md) => window.prototype.build(md), doc.text);
    const before = await run(page, { on: false });
    console.log(`\n${doc.name}: ${before.pages.length} pages today`);
    for (const share of [0.5, 0.6]) {
      for (const gain of [1.1, 1.2]) {
        const after = await run(page, { on: true, share, gain });
        const n = after.pages.filter((p) => p.columns).length;
        console.log(
          `  share ${share}, gain ${gain}: ${after.pages.length} pages, ${n} in two columns, ${after.tries} tries`,
        );
      }
    }
    const after = await run(page, { on: true, share: 0.5, gain: 1.2 });
    console.log(
      `  not taken at 0.5/1.2: ${count(after.skipped.filter((s) => s !== "no diagram"))}`,
    );
    const ids = [...new Set(before.pages.map((p) => section(p.address)))];
    for (const id of ids) {
      const of = (r) => r.pages.filter((p) => section(p.address) === id);
      const a = of(before);
      const b = of(after);
      if (!a.some((p) => p.scale !== null) && !b.some((p) => p.columns)) continue;
      const grown = a.map((p) => p.grown ?? "-").join(" ");
      console.log(`  ${id}: today [${line(a)}]  grown [${grown}]  columns [${line(b)}]`);
      if (b.some((p) => p.columns)) shots.push({ doc, id, a, b });
    }
  }

  if (flag("shots")) {
    mkdirSync(`${here}shots`, { recursive: true });
    for (const { doc, id, a, b } of shots) {
      await page.evaluate((md) => window.prototype.build(md), doc.text);
      for (const [when, list, options] of [
        ["before", a, { on: false }],
        ["after", b, { on: true, share: 0.5, gain: 1.2 }],
      ]) {
        await run(page, options);
        for (const [i, p] of list.entries()) {
          await page.evaluate((address) => window.prototype.stage(address), p.address);
          const png = await page.screenshot({ clip: { x: 0, y: 0, width: 1280, height: 720 } });
          writeFileSync(`${here}shots/${doc.name}-${id.slice(0, 24)}-${when}-${i + 1}.png`, png);
          await run(page, options);
        }
      }
    }
  }

  if (flag("check")) {
    const { failures, ...rest } = await page.evaluate(() => window.prototype.check(2000));
    console.log(`\n2000 random slides: ${JSON.stringify(rest)}, ${failures.length} failures`);
    for (const f of failures.slice(0, 5)) console.log(`  ${f}`);
  }

  if (flag("time")) {
    // 40 sections: every section of the fixtures that holds a diagram, over
    // and over, so every slide is a candidate: the worst case for the feature.
    const parts = docs
      .filter((d) => d.name !== "sample")
      .flatMap((d) => d.text.split(/^(?=## )/m).slice(1))
      .filter((s) => s.includes("```mermaid"));
    const worst = `# Forty\n\n${Array.from({ length: 40 }, (_, i) => parts[i % parts.length]).join("\n")}`;
    for (const [name, text] of [
      ["40 sections, each with a diagram", worst],
      ["sample", docs.at(-1).text],
    ]) {
      await page.evaluate((md) => window.prototype.build(md), text);
      const runs = await page.evaluate(() => {
        const t = { off: [], on: [] };
        for (let i = 0; i < 22; i++) {
          const off = window.prototype.time({ on: false });
          const on = window.prototype.time({ on: true });
          if (i < 2) continue; // warm-up
          t.off.push(off);
          t.on.push(on);
        }
        return t;
      });
      console.log(
        `\n${name}: pagination and notes ${median(runs.off).toFixed(0)} ms today, ${median(runs.on).toFixed(0)} ms with columns (median of 20)`,
      );
    }
  }
} finally {
  await browser.close();
  await server.close();
}
