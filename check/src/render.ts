import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "playwright";
import type { FileResult, Finding } from "./report.ts";
import { startServer } from "./serve.ts";

/**
 * Renders a document with the app itself and reads the findings off the page
 * (decision 180). The app's build and the document's folder are served from
 * this machine only (serve.ts), the document enters as the draft, and every
 * request to another origin is aborted, so the check works with no network
 * and sends nothing.
 */

/** A run that broke: exit 2, never a finding. */
export class CheckError extends Error {}

/** The app's document cap (`MAX_DOCUMENT_BYTES` in src/inputs/types.ts). */
export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
/** Where the app keeps the draft (`DRAFT_STORAGE_KEY` in src/share/types.ts). */
const DRAFT_STORAGE_KEY = "docwalk.draft";
/** The window e2e uses. Pages are measured on the 1280 by 720 slide, so its size does not change them. */
const VIEWPORT = { width: 1440, height: 900 };

async function launch(): Promise<Browser> {
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    throw new CheckError(
      "Playwright is not installed. Add it next to docwalk-check: npm install --save-dev playwright",
    );
  }
  const executablePath = process.env["DOCWALK_CHROMIUM_PATH"];
  try {
    return await playwright.chromium.launch(executablePath ? { executablePath } : {});
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Executable doesn't exist")) {
      throw new CheckError(
        "Playwright has no Chromium here. Install it with `npx playwright install chromium`, or point DOCWALK_CHROMIUM_PATH at a Chromium binary.",
      );
    }
    throw new CheckError(`Chromium did not start: ${message.split("\n")[0] ?? ""}`);
  }
}

export type PageResult = Omit<FileResult, "file">;

export interface Checker {
  /** Renders `markdown`; its relative images load from `folder` (decision 188). */
  check(markdown: string, folder: string): Promise<PageResult>;
  close(): Promise<void>;
}

export async function startChecker(options: {
  appDir: string;
  level: string;
  timeoutMs: number;
}): Promise<Checker> {
  const { appDir, level, timeoutMs } = options;
  if (!existsSync(join(appDir, "index.html"))) {
    throw new CheckError(`The app's build is missing from ${appDir}.`);
  }
  const browser = await launch();
  const server = await startServer(appDir);
  const { origin } = server;

  return {
    async check(markdown, folder) {
      const context = await browser.newContext({
        viewport: VIEWPORT,
        // Notes are read as text, so the interface language is fixed.
        locale: "en-US",
        serviceWorkers: "block",
      });
      const mount = server.mount(folder);
      try {
        const blockedRequests: string[] = [];
        await context.route(
          (url) => url.origin !== origin && !["data:", "blob:", "about:"].includes(url.protocol),
          (route) => {
            blockedRequests.push(route.request().url());
            return route.abort();
          },
        );
        await context.routeWebSocket(
          () => true,
          (socket) => {
            blockedRequests.push(socket.url());
            void socket.close();
          },
        );
        // The draft is the app's own way in for a pasted or dropped document
        // (decision 7). The random name proves below that the page shows this
        // document and not the sample the app opens when it refuses a draft.
        const name = `docwalk-check-${randomBytes(8).toString("hex")}.md`;
        await context.addInitScript(([key, draft]) => localStorage.setItem(key, draft), [
          DRAFT_STORAGE_KEY,
          JSON.stringify({ markdown, source: { kind: "file", name } }),
        ] as const);
        const page = await context.newPage();
        await page.goto(`${origin}${mount.path}?level=${level}`);
        // The status bar counts slides once the deck has paginated and
        // flagged every page (rule 4's order is the app's own).
        try {
          await page
            .locator(".docwalk-statusbar")
            .filter({ hasText: /\d+ slides?/ })
            .waitFor({ timeout: timeoutMs });
        } catch {
          throw new CheckError(`The document did not finish rendering in ${timeoutMs / 1000} s.`);
        }
        const title = await page.locator(".docwalk-doc-title").textContent();
        if (!title?.includes(name)) {
          throw new CheckError("The app did not open the document, so there is nothing to report.");
        }

        const read = await page.evaluate(() => {
          const pages = [
            ...document.querySelectorAll<HTMLElement>(".reveal .slides > section[data-docwalk-id]"),
          ];
          const findings: Finding[] = [];
          for (const slide of pages) {
            // The line of the block to look at when the deck knows it (decision 261), else of the
            // slide's section.
            const lineAt = (block: Element | null) => {
              const line = block?.getAttribute("data-docwalk-line") ?? slide.dataset["line"];
              return line ? Number(line) : null;
            };
            const at = {
              address: `${slide.dataset["docwalkId"] ?? ""}/${slide.dataset["page"] ?? "1"}`,
              title: slide.dataset["title"] ?? "",
            };
            const note = slide.querySelector<HTMLElement>(".docwalk-overflow");
            if (note && !note.hidden) {
              // The note's data-kinds lists what it reports (src/deck/pages.ts).
              // Only a note about a small diagram and nothing else is a
              // warning; one that also reports content that does not fit, or
              // names no kind, fails the run.
              const kinds = (note.dataset["kinds"] ?? "").split(" ");
              const severity =
                kinds.includes("too-small") && !kinds.includes("overflow") ? "warning" : "error";
              findings.push({
                kind: "overflow-note",
                severity,
                ...at,
                line: lineAt(note),
                message: note.textContent ?? "",
              });
            }
            for (const host of slide.querySelectorAll(".docwalk-diagram-error")) {
              const message = host.querySelector(".docwalk-diagnostic")?.textContent ?? "";
              const line = lineAt(host);
              findings.push({ kind: "diagram-error", severity: "error", ...at, line, message });
            }
          }
          const images = pages.flatMap((slide) => [
            ...slide.querySelectorAll<HTMLElement>("img, [data-docwalk-src]"),
          ]);
          return {
            slides: pages.length,
            findings,
            imagesNotLoaded: images.filter(
              (el) =>
                el.hasAttribute("data-docwalk-src") ||
                // Still loading when the deck stopped waiting (decision 223).
                el.closest(".docwalk-loading-frame") !== null ||
                (el instanceof HTMLImageElement && el.complete && el.naturalWidth === 0),
            ).length,
            loadFailed: pages.some((slide) => slide.querySelector("[data-load-failed]") !== null),
          };
        });
        if (read.loadFailed) {
          throw new CheckError("The diagram code failed to load, so diagrams were not checked.");
        }
        const { loadFailed: _, ...result } = read;
        return { ...result, blockedRequests: [...new Set(blockedRequests)] };
      } finally {
        await context.close();
        mount.unmount();
      }
    },
    async close() {
      await browser.close();
      await server.close();
    },
  };
}
