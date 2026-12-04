import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./serve.ts";

/**
 * The check's local server (decisions 180, 188). It serves the app's build
 * and, for each document, that document's folder, so a relative image loads
 * and the slide is measured with it. The document comes from a pull request
 * anyone can open: the server must hand out images from that folder and
 * nothing else on the machine.
 */

let root: string;
let server: Server;

/** A GET with the path sent exactly as written: a browser would normalize `..` away first. */
function get(path: string): Promise<{ status: number; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(`${server.origin}/`, { path }, (response) => {
      let body = "";
      response.on("data", (chunk: Buffer) => (body += chunk.toString()));
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          type: response.headers["content-type"] ?? "",
          body,
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "docwalk-check-serve-"));
  mkdirSync(join(root, "app/assets"), { recursive: true });
  writeFileSync(join(root, "app/index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(root, "app/assets/app.js"), "export {};");
  mkdirSync(join(root, "repo/docs/img"), { recursive: true });
  writeFileSync(join(root, "repo/docs/img/chart.svg"), "<svg/>");
  writeFileSync(join(root, "repo/docs/notes.txt"), "not an image");
  writeFileSync(join(root, "repo/docs/.env"), "TOKEN=x");
  writeFileSync(join(root, "repo/secret.png"), "outside");
  symlinkSync(join(root, "repo/secret.png"), join(root, "repo/docs/link.png"));
  symlinkSync(join(root, "repo/docs/img/chart.svg"), join(root, "repo/docs/inside.svg"));
  server = await startServer(join(root, "app"));
});

afterAll(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

describe("the check's local server", () => {
  it("listens on the loopback address only", () => {
    expect(new URL(server.origin).hostname).toBe("127.0.0.1");
  });

  it("serves the app, and the app's page at a document's own path", async () => {
    expect((await get("/assets/app.js")).status).toBe(200);
    const mount = server.mount(join(root, "repo/docs"));
    try {
      // Relative image paths resolve against this page's address, as they do
      // for any docwalk page, so the folder must sit under the same path.
      expect(mount.path).toMatch(/^\/doc\/[0-9a-f]+\/$/);
      const page = await get(mount.path);
      expect(page.status).toBe(200);
      expect(page.body).toContain("<title>app</title>");
    } finally {
      mount.unmount();
    }
  });

  it("serves an image from the document's folder", async () => {
    const mount = server.mount(join(root, "repo/docs"));
    try {
      const image = await get(`${mount.path}img/chart.svg`);
      expect(image.status).toBe(200);
      expect(image.type).toBe("image/svg+xml");
      expect(image.body).toBe("<svg/>");
      // A link that stays inside the folder is the same file.
      expect((await get(`${mount.path}inside.svg`)).status).toBe(200);
    } finally {
      mount.unmount();
    }
    // Once the document is checked, its folder is gone from the server.
    expect((await get(`${mount.path}img/chart.svg`)).status).toBe(404);
  });

  it("serves nothing outside the folder, by `..`, by an encoded slash or by a symlink", async () => {
    const mount = server.mount(join(root, "repo/docs"));
    try {
      const paths = [
        `${mount.path}../../secret.png`,
        `${mount.path}..%2Fsecret.png`,
        `${mount.path}%2e%2e/secret.png`,
        `${mount.path}link.png`,
      ];
      const answers = await Promise.all(
        paths.map(async (path) => [path, (await get(path)).status]),
      );
      expect(answers).toEqual(paths.map((path) => [path, 404]));
    } finally {
      mount.unmount();
    }
  });

  it("serves images only, so a file next to the document is not readable from the page", async () => {
    const mount = server.mount(join(root, "repo/docs"));
    try {
      expect((await get(`${mount.path}notes.txt`)).status).toBe(404);
      expect((await get(`${mount.path}.env`)).status).toBe(404);
    } finally {
      mount.unmount();
    }
  });

  it("answers 404 for a document path it never mounted", async () => {
    expect((await get("/doc/0123456789abcdef/img/chart.svg")).status).toBe(404);
  });
});
