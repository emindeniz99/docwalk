// The project's Vite dev server with the prototype's hooks in src/deck/paginate.ts.
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const port = Number(process.env.DOCWALK_E2E_PORT ?? 4174);

// [today's line in src/deck/paginate.ts, the line with the prototype's hook]
const HOOKS = [
  [
    "if (fits(body)) return [slide];",
    "if (fits(body)) return [globalThis.docwalkColumns.fitting(slide, body, fits)];",
  ],
  [
    "for (const blocks of fillPages(probe, group, groupTitle, lay)) {",
    "for (const { blocks, columns } of globalThis.docwalkColumns.group(group, fillPages(probe, group, groupTitle, lay), body, lay, fits)) {",
  ],
  [
    "pages.push(makePage(shell, blocks, pages.length, groupCrumbs, notes));",
    `pages.push(makePage(shell, blocks, pages.length, groupCrumbs, notes));
        if (columns) globalThis.docwalkColumns.show(bodyOf(pages.at(-1) as HTMLElement), columns);`,
  ],
];

/** With `app`, the app itself loads the prototype and has it on, unless its URL says `onecolumn`. */
export async function serve({ app = false } = {}) {
  const server = await createServer({
    root,
    configFile: `${root}vite.config.ts`,
    logLevel: "error",
    server: { port, strictPort: true, hmr: false },
    plugins: [
      {
        name: "two-column-hooks",
        enforce: "pre",
        transform(code, id) {
          if (app && id.endsWith("/src/main.tsx"))
            return `import "/docs/research/2026-12-23-two-column/prototype.ts";
globalThis.docwalkColumns.on(!location.search.includes("onecolumn"));
${code}`;
          if (!id.endsWith("/src/deck/paginate.ts")) return null;
          for (const [from, to] of HOOKS) {
            if (!code.includes(from)) throw new Error(`paginate.ts no longer holds: ${from}`);
            code = code.replace(from, () => to);
          }
          return code;
        },
      },
    ],
  });
  await server.listen();
  return server;
}
