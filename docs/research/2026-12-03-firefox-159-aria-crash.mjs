// Reproduces the Firefox content-process crash described in
// 2026-12-03-firefox-159-aria-crash.md. Each probe runs in a fresh page of
// docwalk's production build with the share dialog open, and prints "ok" with
// its result or the error Playwright reports.
//
//   pnpm build && pnpm preview --port 5300
//   node docs/research/2026-12-03-firefox-159-aria-crash.mjs http://localhost:5300/
//
// It drives the Firefox build of the Playwright version installed in the
// checkout, so run it once on each version to compare them.
import { firefox } from "playwright";

const baseURL = process.argv[2] ?? "http://localhost:5300/";

const probes = {
  // The read that crashed Firefox 159: the share dialog's link field.
  "link field ariaLabelledByElements": () =>
    document.querySelector(".docwalk-share-input").ariaLabelledByElements.map((e) => e.id),
  // Controls: the same read on the dialog, and on a fresh pair in the same page.
  "dialog ariaLabelledByElements": () =>
    document.querySelector('[role="dialog"]').ariaLabelledByElements.map((e) => e.id),
  "fresh pair ariaLabelledByElements": () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<span id="probe-label">x</span><input id="probe-input" aria-labelledby="probe-label">',
    );
    return document.getElementById("probe-input").ariaLabelledByElements.map((e) => e.id);
  },
};

const browser = await firefox.launch();
console.log(`Firefox ${browser.version()}`);
try {
  for (const [name, probe] of Object.entries(probes)) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(baseURL);
    await page
      .locator(".docwalk-statusbar")
      .getByText(/\d+ slides?/)
      .waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Share" }).click();
    await page.getByRole("dialog").getByLabel("Link").waitFor();
    try {
      console.log(name, "ok", JSON.stringify(await page.evaluate(probe)));
    } catch (error) {
      console.log(name, "error:", String(error.message).split("\n")[0]);
    }
    await page.close().catch(() => {});
  }
} finally {
  await browser.close();
}
