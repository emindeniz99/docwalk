import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";

/**
 * The check's server on 127.0.0.1 (decisions 180, 188). It serves the app's
 * build, and each document's folder under the address of that document's
 * page, `/doc/<random>/`: the app leaves a relative image `src` as written,
 * so the browser resolves it against the page's address, and the image is
 * fetched from the folder the document sits in. Only images are served from
 * that folder, and only files whose real path is inside it.
 */

const APP_TYPES: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** What the document's folder may hand out: the image types browsers draw. */
const IMAGE_TYPES: Record<string, string> = {
  ".apng": "image/apng",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

const DOC_PREFIX = "/doc/";

export interface Mount {
  /** The path of the document's page, ending in `/`; its folder's files sit under it. */
  path: string;
  unmount(): void;
}

export interface Server {
  origin: string;
  /** Serves `folder` under a new page path until `unmount`. */
  mount(folder: string): Mount;
  close(): Promise<void>;
}

/** The regular file at `relative` under `root`, or null when it is missing or its real path leaves `root`. */
function fileInside(root: string, relative: string): string | null {
  const file = resolve(root, `.${sep}${relative}`);
  if (!file.startsWith(root + sep) || !existsSync(file)) return null;
  const real = realpathSync(file);
  if (!real.startsWith(root + sep) || !statSync(real).isFile()) return null;
  return real;
}

export async function startServer(appDir: string): Promise<Server> {
  const appRoot = realpathSync(appDir);
  const folders = new Map<string, string>();

  const server = createServer((request, response) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    let file: string | null;
    let type: string | undefined;
    if (pathname.startsWith(DOC_PREFIX)) {
      const rest = pathname.slice(DOC_PREFIX.length);
      const slash = rest.indexOf("/");
      const folder = slash < 0 ? undefined : folders.get(rest.slice(0, slash));
      const relative = rest.slice(slash + 1);
      if (folder === undefined) {
        file = null;
      } else if (relative === "") {
        file = join(appRoot, "index.html");
        type = APP_TYPES[".html"];
      } else {
        type = IMAGE_TYPES[extname(relative).toLowerCase()];
        file = type ? fileInside(folder, relative) : null;
      }
    } else {
      file = pathname === "/" ? join(appRoot, "index.html") : fileInside(appRoot, pathname);
      type = file ? (APP_TYPES[extname(file)] ?? "application/octet-stream") : undefined;
    }
    if (!file || !type) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": type, "x-content-type-options": "nosniff" });
    createReadStream(file).pipe(response);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };

  return {
    origin: `http://127.0.0.1:${port}`,
    mount(folder) {
      const id = randomBytes(8).toString("hex");
      folders.set(id, realpathSync(folder));
      return { path: `${DOC_PREFIX}${id}/`, unmount: () => folders.delete(id) };
    },
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
