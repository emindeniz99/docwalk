import { cpSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import { defineConfig } from "vite";

// Node refuses to strip TypeScript under node_modules, so an installed bin
// must be JavaScript (as for docwalk-mcp). This bundles the check into one ES
// module and leaves Playwright, a peer dependency, to the installer.
//
// The check renders documents with the app itself (decision 180), so the
// package carries the app's static build beside the bin. Sketch mode's
// Excalidraw fonts (13 MB) are left out: the check never opens it.
const APP_BUILD = join(import.meta.dirname, "../dist");
const SKIPPED = "excalidraw-assets";

export default defineConfig({
  root: import.meta.dirname,
  logLevel: "warn",
  plugins: [
    {
      name: "docwalk-check-app",
      closeBundle() {
        if (!existsSync(join(APP_BUILD, "index.html"))) {
          throw new Error("docwalk-check needs the app's build in dist/: run `pnpm build`.");
        }
        cpSync(APP_BUILD, join(import.meta.dirname, "dist/app"), {
          recursive: true,
          filter: (source) => basename(source) !== SKIPPED,
        });
      },
    },
  ],
  build: {
    ssr: "src/index.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    sourcemap: false,
    rolldownOptions: {
      external: ["playwright"],
      output: {
        format: "es",
        entryFileNames: "docwalk-check.js",
        banner: "#!/usr/bin/env node",
      },
    },
  },
});
