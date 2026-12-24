/**
 * What Chromium's own capture and recorder do, for decision 219. See
 * 2026-12-24-recording.md. The first part needs only the browser; the second
 * records the sample document in the built app for a minute and says how large
 * the file is.
 *
 *   pnpm build && pnpm preview --port 5770
 *   node docs/research/2026-12-24-recording.mjs http://localhost:5770
 */
import { createServer } from "node:http";
import { statSync } from "node:fs";
import { chromium } from "@playwright/test";

const [app = "http://localhost:4174"] = process.argv.slice(2);
const FAKE_MICROPHONE = "--use-fake-device-for-media-stream";
const THIS_TAB = "--auto-accept-this-tab-capture";
const OTHER_TAB = "--auto-select-tab-capture-source-by-title=Another tab";

const server = createServer((request, response) => {
  response.setHeader("content-type", "text/html");
  response.end(
    request.url === "/other"
      ? "<title>Another tab</title>"
      : `<style>#deck{isolation:isolate;position:fixed;inset:0;background:#fff;font:80px sans-serif}</style>
         <div id="deck">One</div><button id="go">Go</button>
         <style>#go{position:fixed;bottom:0}</style>`,
  );
}).listen(0);
const { port } = server.address();

/** Runs `work` in a page on a click, which the capture prompt wants. */
async function inPage(flag, work, input) {
  const browser = await chromium.launch({ channel: "chromium", args: [FAKE_MICROPHONE, flag] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    permissions: ["microphone"],
  });
  await (await context.newPage()).goto(`http://localhost:${port}/other`);
  const page = await context.newPage();
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(
    ([source, value]) => {
      const run = new Function(`return (${source})`)();
      document.querySelector("#go").onclick = () => {
        window.done = run(value).catch(String);
      };
    },
    [work.toString(), input],
  );
  await page.click("#go");
  const result = await page.evaluate(() => window.done);
  await browser.close();
  return result;
}

const restrict = async (preferCurrentTab) => {
  const deck = document.querySelector("#deck");
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    selfBrowserSurface: "include",
    ...(preferCurrentTab ? { preferCurrentTab } : {}),
  });
  const [track] = stream.getVideoTracks();
  return track.restrictTo(await RestrictionTarget.fromElement(deck)).then(() => "taken", String);
};
console.log("this tab:", await inPage(THIS_TAB, restrict, true));
console.log("another tab:", await inPage(OTHER_TAB, restrict, false));

/** Records 16 s; `resize` changes the element's size after 3 s, `keyFrameMs` is the recorder's. */
const record = async ({ mimeType, resize, keyFrameMs }) => {
  const deck = document.querySelector("#deck");
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    preferCurrentTab: true,
  });
  const [track] = stream.getVideoTracks();
  await track.restrictTo(await RestrictionTarget.fromElement(deck));
  const voice = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(new MediaStream([track, ...voice.getAudioTracks()]), {
    mimeType,
    ...(keyFrameMs ? { videoKeyFrameIntervalDuration: keyFrameMs } : {}),
  });
  const from = performance.now();
  const pieces = [];
  recorder.ondataavailable = ({ data }) =>
    pieces.push([Math.round((performance.now() - from) / 1000), data]);
  recorder.start(1000);
  for (let second = 1; second <= 16; second++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    deck.textContent = `Second ${second}`;
    if (resize && second === 3) deck.style.inset = "0 200px 300px 0";
  }
  recorder.stop();
  await new Promise((resolve) => (recorder.onstop = resolve));
  // Plays it through: a decoder that meets the wrong frame size fails or shows less.
  const video = document.createElement("video");
  video.muted = true;
  video.src = URL.createObjectURL(new Blob(pieces.map(([, data]) => data)));
  const played = await new Promise((resolve) => {
    video.onerror = () => resolve(`fails: ${video.error.message}`);
    video.onended = () => resolve("plays to the end");
    void video.play().catch(() => {});
  });
  return { pieces: pieces.map(([at, { size }]) => `${at}s ${size}`).join(", "), played };
};
const MP4 = "video/mp4;codecs=avc1.640028,opus";
for (const input of [
  { mimeType: MP4 },
  { mimeType: MP4, keyFrameMs: 5000 },
  { mimeType: MP4, keyFrameMs: 5000, resize: true },
  { mimeType: "video/webm", resize: true },
])
  console.log(JSON.stringify(input), await inPage(THIS_TAB, record, input));
server.close();

const browser = await chromium.launch({
  channel: "chromium",
  args: [FAKE_MICROPHONE, THIS_TAB],
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  permissions: ["microphone"],
});
const page = await context.newPage();
await page.goto(app);
const button = (name) => page.getByRole("button", { name });
await page.locator(".docwalk-export-trigger:not([disabled])").waitFor();
await button("More actions").click();
await page.getByRole("menuitem", { name: "Record a walkthrough" }).click();
await button("Continue").click();
await button("Start recording").click();
await page.locator(".docwalk-record-mark[data-on]").waitFor();
for (let slide = 0; slide < 6; slide++) {
  await page.waitForTimeout(10_000);
  await page.keyboard.press("ArrowRight");
}
const saving = page.waitForEvent("download");
await page.mouse.move(400, 400);
await page.mouse.move(420, 420);
await button("Stop recording").click();
const { size } = statSync(await (await saving).path());
console.log(`a minute of the sample document, a slide every 10 s: ${(size / 1e6).toFixed(1)} MB`);
await browser.close();
