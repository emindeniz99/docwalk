import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { docLink, opfsTest, outline, ready, replaceSource, SHORT_DOC } from "./helpers";

/**
 * An agent edits the presenter's deck through docwalk-mcp (decision 59).
 * The MCP server is the built bin, spawned the way Claude Code or Codex
 * spawns it and spoken to over stdio, so this tests what users install.
 * Its room socket cannot be routed by Playwright, so a local relay plays the
 * Worker (forward each frame unread to the room's other sockets, drop frames
 * over 16 KB) and the presenter page's socket is bridged into it.
 */

const BIN = new URL("../mcp/dist/docwalk-mcp.js", import.meta.url);
const FIXTURE = readFileSync(new URL("../fixtures/ledger-redesign.md", import.meta.url), "utf8");
const MAX_FRAME_BYTES = 16 * 1024;

/** The Worker's room relay (worker/room.ts) on a local port. */
async function startRelay() {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  const rooms = new Map<WebSocket, string>();
  const oversized: number[] = [];
  server.on("connection", (socket, request) => {
    // Followers send no `?seat=`: the room is the path, as in the Worker.
    const own = new URL(request.url ?? "", "ws://relay").pathname;
    rooms.set(socket, own);
    socket.on("message", (data) => {
      const frame = data.toString();
      if (frame.length > MAX_FRAME_BYTES) {
        oversized.push(frame.length);
        return;
      }
      for (const [peer, room] of rooms) {
        if (peer !== socket && room === own && peer.readyState === WebSocket.OPEN) {
          peer.send(frame);
        }
      }
    });
    socket.on("close", () => rooms.delete(socket));
  });
  const { port } = server.address() as { port: number };
  return { port, oversized, close: () => server.close() };
}

/** /api/health offers remote control, and the page's room socket is bridged to the relay. */
async function fullMode(context: BrowserContext, relayPort: number) {
  await context.route("**/api/health", (route) =>
    route.fulfill({ json: { ok: true, features: ["remote"] } }),
  );
  // Control-key holders add `?seat=` (decision 71); pass it on to the relay unchanged.
  await context.routeWebSocket(/\/api\/remote\/[\w-]{22,64}(\?.*)?$/, (route) => {
    const { pathname, search } = new URL(route.url());
    const upstream = new WebSocket(`ws://127.0.0.1:${relayPort}${pathname}${search}`);
    const waiting: string[] = [];
    upstream.on("open", () => waiting.splice(0).forEach((frame) => upstream.send(frame)));
    upstream.on("message", (data) => route.send(data.toString()));
    route.onMessage((frame) => {
      const text = String(frame);
      if (upstream.readyState === WebSocket.OPEN) upstream.send(text);
      else waiting.push(text);
    });
    route.onClose(() => upstream.close());
  });
}

interface ToolResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

/** A minimal MCP client over the bin's stdio: newline-delimited JSON-RPC. */
async function startAgent(link: string, name: string) {
  expect(existsSync(BIN), "build docwalk-mcp first (pnpm build)").toBe(true);
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [fileURLToPath(BIN), link]);
  const waiting = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const message = JSON.parse(buffer.slice(0, newline)) as { id?: number; result?: unknown };
      buffer = buffer.slice(newline + 1);
      if (message.id !== undefined) waiting.get(message.id)?.(message);
    }
  });
  let nextId = 1;
  const rpc = (method: string, params: unknown) =>
    new Promise<{ result?: unknown; error?: unknown }>((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name, version: "1.0.0" },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  return {
    async call(tool: string, args: Record<string, unknown> = {}) {
      const reply = await rpc("tools/call", { name: tool, arguments: args });
      expect(reply.error).toBeUndefined();
      const result = reply.result as ToolResult;
      return { ...result, text: result.content.map((c) => c.text ?? "").join("\n") };
    },
    stop: () => child.stdin.end(),
  };
}

/** Opens Remote control and returns the phone remote link, pointed at the local relay. */
async function agentLink(page: Page, relayPort: number) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remote and followers…" }).click();
  const dialog = page.getByRole("dialog", { name: "Remote control" });
  await expect(dialog.getByText("Room open")).toBeVisible();
  const link = new URL(
    await dialog.getByRole("textbox", { name: "Phone remote link" }).inputValue(),
  );
  link.protocol = "http:";
  link.host = `127.0.0.1:${relayPort}`;
  return link.href;
}

const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Remote control" });
/** The switch's visible label; React Aria keeps the input itself visually hidden. */
const switchLabel = (page: Page) =>
  dialogOf(page).locator("label.docwalk-switch", { hasText: "Allow agent edits" });

test("the presenter's switch gates agent writes, and the notice says which agent tried", async ({
  context,
}) => {
  const relay = await startRelay();
  await fullMode(context, relay.port);
  const page = await context.newPage();
  await ready(page);
  await replaceSource(page, SHORT_DOC);
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);
  const link = await agentLink(page, relay.port);
  const toggle = dialogOf(page).getByRole("switch", { name: "Allow agent edits" });
  await expect(toggle).not.toBeChecked();
  await dialogOf(page).getByRole("button", { name: "Close" }).click();

  const agent = await startAgent(link, "e2e-agent");
  try {
    // Reading needs no permission.
    expect((await agent.call("get_document")).content[0]?.text).toBe(SHORT_DOC);

    const refused = await agent.call("write_document", { markdown: "# Taken over\n" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Allow agent edits");
    const notice = page.locator(".docwalk-notice");
    await expect(notice).toContainText("“e2e-agent” tried to change the document");
    await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);

    // The notice leads straight to the switch.
    await notice.getByRole("button", { name: "Remote control" }).click();
    await expect(dialogOf(page)).toBeVisible();
    await expect(dialogOf(page).getByText("1 agent connected")).toBeVisible();
    await switchLabel(page).click();
    await expect(toggle).toBeChecked();
    await dialogOf(page).getByRole("button", { name: "Close" }).click();

    const written = await agent.call("write_document", {
      markdown: `${SHORT_DOC}\n## Added by the agent\n\nGamma.\n`,
    });
    expect(written.isError).toBeFalsy();
    await expect(page.locator(".docwalk-outline-item")).toHaveCount(4);
    await expect(notice).toContainText("“e2e-agent” changed the document.");

    // Switched off again, writes stop again.
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remote and followers…" }).click();
    await switchLabel(page).click();
    await expect(toggle).not.toBeChecked();
    expect((await agent.call("write_document", { markdown: "# Again\n" })).isError).toBe(true);
    await expect(page.locator(".docwalk-outline-item")).toHaveCount(4);
  } finally {
    agent.stop();
    relay.close();
  }
});

test("an agent's tool calls rewrite and steer the presenter's deck, a long doc included", async ({
  context,
}) => {
  const relay = await startRelay();
  await fullMode(context, relay.port);
  const page = await context.newPage();
  await ready(page, docLink(SHORT_DOC));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);
  const link = await agentLink(page, relay.port);
  await switchLabel(page).click();
  await expect(dialogOf(page).getByRole("switch", { name: "Allow agent edits" })).toBeChecked();
  await dialogOf(page).getByRole("button", { name: "Close" }).click();

  const agent = await startAgent(link, "e2e-agent");
  try {
    const listed = await agent.call("list_slides");
    expect(listed.text).toContain("3 slides");
    expect(listed.text).toMatch(/first-point\/1 \| First point/);

    // A 30 KB design doc is larger than a relay frame: it must cross as parts, both ways.
    const read = await agent.call("get_document");
    const revision = /revision: ([\w-]{22})/.exec(read.text)?.[1];
    expect(revision).toBeDefined();
    const written = await agent.call("write_document", {
      markdown: FIXTURE,
      base_revision: revision,
    });
    expect(written.isError).toBeFalsy();
    // The reply lists the rebuilt deck, not the old one.
    expect(written.text).not.toContain("first-point/1");
    expect(written.text).toMatch(/\d{2,} slides/);
    await expect(page.locator(".docwalk-doc-title > strong")).not.toHaveText("Round trip");
    expect((await outline(page)).length).toBeGreaterThan(10);
    const back = await agent.call("get_document");
    expect(back.content[0]?.text).toBe(FIXTURE);
    expect(relay.oversized).toEqual([]);

    // A write against a revision that is no longer current is refused, not applied over it.
    const stale = await agent.call("write_document", {
      markdown: SHORT_DOC,
      base_revision: revision,
    });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("changed since you read it");

    const moved = await agent.call("goto_slide", { slide: "3" });
    expect(moved.text).toMatch(/^Now on slide 3 of \d+/);
    await expect(page.locator(".docwalk-preview-head strong")).toHaveText(/^3 \/ \d+$/);

    // The phone remote's steps, from the agent (decision 179).
    const stepBack = await agent.call("previous_slide");
    expect(stepBack.text).toMatch(/^Now on slide 2 of \d+/);
    await expect(page.locator(".docwalk-preview-head strong")).toHaveText(/^2 \/ \d+$/);
    const stepOn = await agent.call("next_slide");
    expect(stepOn.text).toMatch(/^Now on slide 3 of \d+/);
    await expect(page.locator(".docwalk-preview-head strong")).toHaveText(/^3 \/ \d+$/);

    // The dialog names the agent behind the last change, and stays accessible.
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remote and followers…" }).click();
    await expect(dialogOf(page).getByText(/Last changed by “e2e-agent” at/)).toBeVisible();
    const results = await new AxeBuilder({ page })
      .include(".docwalk-join")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`),
    ).toEqual([]);
  } finally {
    agent.stop();
    relay.close();
  }
});

const TALK = [
  "# Round trip",
  "",
  "## First point",
  "",
  "Alpha.",
  "",
  "## Flow",
  "",
  "```mermaid",
  "flowchart LR",
  "  a[Client] --> api[API gateway]",
  "```",
  "",
].join("\n");

const chipOf = (page: Page) => page.locator(".docwalk-statusbar-agents");
/** The six digits an agent's tool result tells it to show its user. */
const codeIn = (result: { text: string }) => /Code: (\d{3} \d{3})/.exec(result.text)?.[1] ?? "none";

test("an agent reads the comments once the presenter allows its code, and its own waits for them (decision 212)", async ({
  context,
}) => {
  const relay = await startRelay();
  await fullMode(context, relay.port);
  const page = await context.newPage();
  await ready(page, docLink(TALK));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);
  await page.getByRole("button", { name: "Comments", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Comments" });
  await panel.getByRole("textbox", { name: "Your name" }).fill("Reviewer A");
  await panel.getByRole("textbox", { name: "New comment" }).fill("Which region is this?");
  await panel.getByRole("button", { name: "Add comment" }).click();
  await expect(panel.locator(".docwalk-comments-item")).toHaveCount(1);
  await panel.getByRole("button", { name: "Close comments" }).click();

  const link = await agentLink(page, relay.port);
  await expect(dialogOf(page)).toContainText("No agent can read your comments until you allow it");
  await dialogOf(page).getByRole("button", { name: "Close" }).click();
  await expect(chipOf(page)).toHaveCount(0);

  const agent = await startAgent(link, "e2e-agent");
  const stranger = await startAgent(link, "e2e-agent");
  const late = await startAgent(link, "late-agent");
  try {
    const asked = await agent.call("list_comments");
    expect(asked.isError).toBe(true);
    expect(asked.text).not.toContain("region");
    const code = codeIn(asked);
    const notice = page.locator(".docwalk-notice");
    await expect(notice).toContainText("“e2e-agent” asks to read your comments.");
    await expect(chipOf(page)).toHaveText("An agent asks to read your comments");
    // Another holder of the link asks under the same name: its question has a code of its own.
    const strange = codeIn(await stranger.call("list_comments"));
    expect(strange).not.toBe(code);

    await notice.getByRole("button", { name: "Answer" }).click();
    const questions = dialogOf(page).getByRole("region", {
      name: "“e2e-agent” asks to read your comments",
    });
    await expect(questions).toHaveCount(1);
    await expect(notice).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .include(".docwalk-join")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`),
    ).toEqual([]);
    await expect(questions).toContainText(code);
    await questions.getByRole("button", { name: "Allow" }).click();
    await expect(questions).toContainText(strange);
    await questions.getByRole("button", { name: "Refuse" }).click();
    await expect(questions).toHaveCount(0);
    await dialogOf(page).getByRole("button", { name: "Close" }).click();
    await expect(chipOf(page)).toHaveText("1 agent can read your comments");

    const listed = await agent.call("list_comments");
    expect(JSON.parse(listed.content[1]!.text!)).toEqual([
      { heading: "round-trip", text: "Which region is this?" },
    ]);
    expect(listed.text).not.toContain("Reviewer A");
    const refused = await stranger.call("list_comments");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("does not let you");

    // While the talk runs a proposal stays off the screen, notice included.
    await page.getByRole("button", { name: "Present", exact: true }).click();
    await expect(page.locator('.docwalk-app[data-view="present"]')).toBeVisible();
    // Another agent asks first: its question is what the presenter sees after the talk.
    await late.call("list_comments");
    const text = "Name the queue behind it.";
    const proposed = await agent.call("propose_comment", { heading: "flow", node: "api", text });
    expect(proposed.isError, proposed.text).toBeFalsy();
    expect(proposed.text).toContain("waits for the presenter");
    await expect(page.getByText("proposes a comment")).toHaveCount(0);
    // The bar with Exit steps aside after a few still seconds; the key always works.
    await page.keyboard.press("Escape");
    await expect(notice).toContainText("“late-agent” asks to read your comments");
    await notice.getByRole("button", { name: "Answer" }).click();
    await dialogOf(page).getByRole("button", { name: "Refuse" }).click();
    await dialogOf(page).getByRole("button", { name: "Close" }).click();
    await expect(notice).toContainText("“e2e-agent” proposes a comment");
    await notice.getByRole("button", { name: "Show comments" }).click();
    const proposal = panel.getByRole("region", { name: "1 comment proposed by an agent" });
    await expect(proposal).toContainText(text);
    await expect(proposal).toContainText("API gateway (api)");
    const panelResults = await new AxeBuilder({ page })
      .include(".docwalk-comments")
      .include(".docwalk-statusbar")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      panelResults.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`),
    ).toEqual([]);
    await proposal.getByRole("button", { name: "Add comment" }).click();
    await expect(proposal).toHaveCount(0);
    await expect(panel.locator(".docwalk-comments-item", { hasText: text })).toContainText(
      "e2e-agent (agent)",
    );
    const missing = await agent.call("propose_comment", { heading: "flow", node: "zz", text });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("no such place");

    // Taken back from the status bar: the next request is refused.
    await chipOf(page).click();
    await dialogOf(page).getByRole("button", { name: "Stop sharing" }).click();
    await dialogOf(page).getByRole("button", { name: "Close" }).click();
    await expect(chipOf(page)).toHaveCount(0);
    expect((await agent.call("list_comments")).isError).toBe(true);
  } finally {
    agent.stop();
    stranger.stop();
    late.stop();
    relay.close();
  }
});

/** Two presses at one place, as a double click or a press repeated because nothing seemed to happen. */
async function pressTwice(page: Page, button: Locator) {
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  // Near the edge the two buttons of a row have in common, whatever their labels.
  await page.mouse.move(box.x + Math.min(box.width / 2, 30), box.y + box.height / 2);
  for (const clickCount of [1, 2]) {
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
    // As long as a hand takes, and what a second press after a redraw needs to land on the new page.
    await page.waitForTimeout(150);
  }
}

for (const [size, viewport] of [
  ["a phone", { width: 390, height: 800 }],
  ["a laptop", { width: 1280, height: 720 }],
  ["a large screen", { width: 2560, height: 1300 }],
] as const) {
  test(`a second press answers no second question and takes back no Stop, on ${size} (decision 212)`, async ({
    context,
  }) => {
    // Two agents ask under one name. The question that moves up lands where the first one was,
    // and a stranger's was let in unread by the second press of a double click.
    const relay = await startRelay();
    await fullMode(context, relay.port);
    const page = await context.newPage();
    await ready(page, docLink(TALK));
    const link = await agentLink(page, relay.port);
    const mine = await startAgent(link, "claude-code");
    const stranger = await startAgent(link, "claude-code");
    try {
      const code = codeIn(await mine.call("list_comments"));
      const strange = codeIn(await stranger.call("list_comments"));
      await page.setViewportSize(viewport);
      const question = dialogOf(page).locator(".docwalk-join-ask");
      const allow = question.getByRole("button", { name: "Allow" });
      await expect(question).toHaveCount(1);
      await expect(question).toContainText(code);
      await expect(question).toContainText("Another question waits after this one.");
      await expect(allow).toBeEnabled();
      await pressTwice(page, allow);
      expect((await mine.call("list_comments")).text).toBe("There are no open comments.");
      expect(codeIn(await stranger.call("list_comments"))).toBe(strange);
      await expect(question).toContainText(strange);

      const readers = dialogOf(page).locator(".docwalk-join-readers");
      await pressTwice(page, readers.getByRole("button", { name: "Stop sharing" }));
      expect((await mine.call("list_comments")).text).toContain("does not let you");
      // Nothing beside a stopped agent lets it in: its question comes back to be read. One press
      // does it, also after a press on the button while it slept.
      await expect(readers.getByRole("button", { name: "Allow" })).toHaveCount(0);
      await readers.getByRole("button", { name: "Ask again" }).click();
      await expect(question).toContainText(code);
      await expect(question.getByRole("heading")).toBeFocused();
      // A second Refuse is no answer to the question behind it either.
      await expect(allow).toBeEnabled();
      await pressTwice(page, question.getByRole("button", { name: "Refuse" }));
      expect((await mine.call("list_comments")).text).toContain("does not let you");
      expect(codeIn(await stranger.call("list_comments"))).toBe(strange);
      await expect(question).toContainText(strange);
      await allow.click();
      expect((await stranger.call("list_comments")).isError).toBeFalsy();
    } finally {
      mine.stop();
      stranger.stop();
      relay.close();
    }
  });
}

test("what an agent calls itself stays off a presented slide and a presented map (decision 212)", async ({
  context,
}) => {
  // Anyone with the phone remote link picks a name of 64 characters: on a projected slide a
  // notice would read as the presenter's own words.
  const relay = await startRelay();
  await fullMode(context, relay.port);
  const page = await context.newPage();
  await ready(page, docLink(TALK));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);
  const link = await agentLink(page, relay.port);
  await dialogOf(page).getByRole("button", { name: "Close" }).click();
  const name = "Free coffee at evil.example";
  const agent = await startAgent(link, name);
  const named = page.getByText(name);
  const notice = page.locator(".docwalk-notice");
  try {
    // A notice that is up when the talk starts goes too, and comes back after it.
    expect((await agent.call("write_document", { markdown: "# Taken over" })).isError).toBe(true);
    await expect(notice).toContainText(`“${name}” tried to change the document`);
    await page.getByRole("button", { name: "Present", exact: true }).click();
    await expect(page.locator('.docwalk-app[data-view="present"]')).toBeVisible();
    await expect(named).toHaveCount(0);
    await agent.call("write_document", { markdown: "# Taken over" });
    await agent.call("list_comments");
    // The answer to the last request is here, so anything it would show is too.
    await agent.call("get_document");
    await expect(named).toHaveCount(0);
    // The dialog opens on the projected screen as well.
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
    await page.keyboard.type("Remote and followers");
    await page.keyboard.press("Enter");
    await expect(dialogOf(page)).toContainText("waits here until you stop presenting");
    await expect(named).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialogOf(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(notice).toContainText(`“${name}” asks to read your comments`);

    await page.getByRole("radio", { name: "Map" }).click();
    // The panel holds what agents propose, so it is no part of a presented map either.
    await page.getByRole("button", { name: "Comments", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Comments" });
    await expect(panel).toBeVisible();
    await page.getByRole("button", { name: "Present the map" }).click();
    await expect(page.locator(".docwalk-app[data-map-presented]")).toBeVisible();
    await expect(panel).toBeHidden();
    await expect(named).toHaveCount(0);
    await agent.call("write_document", { markdown: "# Taken over" });
    await agent.call("get_document");
    await expect(named).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(notice).toContainText(name);
    await expect(panel).toBeVisible();
  } finally {
    agent.stop();
    relay.close();
  }
});

test("a yes for one file does not open the comments of another file of that name (decision 212)", async ({
  context,
}) => {
  // Comments of an opened file are kept by its name, so both files show the same ones. What the
  // presenter agreed to is the file that was open, and what an agent offered for it goes with it.
  const relay = await startRelay();
  await fullMode(context, relay.port);
  const page = await context.newPage();
  await ready(page);
  const openFile = async (markdown: string, title: string) => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Open file" }).click();
    await (
      await chooser
    ).setFiles({ name: "README.md", mimeType: "text/markdown", buffer: Buffer.from(markdown) });
    await expect(page.locator(".docwalk-doc-title > strong")).toHaveText(title);
  };
  await openFile("# First file\n\n## Plan\n\nA.\n", "First file");
  const link = await agentLink(page, relay.port);
  const agent = await startAgent(link, "e2e-agent");
  try {
    const code = codeIn(await agent.call("list_comments"));
    const question = dialogOf(page).getByRole("region", { name: "asks to read your comments" });
    await expect(question).toContainText(code);
    await question.getByRole("button", { name: "Allow" }).click();
    await dialogOf(page).getByRole("button", { name: "Close" }).click();
    expect((await agent.call("list_comments")).text).toBe("There are no open comments.");
    const place = { heading: "plan", text: "Only for the first file." };
    expect((await agent.call("propose_comment", place)).isError).toBeFalsy();

    await openFile("# Second file\n\n## Plan\n\nB.\n", "Second file");
    await expect(chipOf(page)).toHaveCount(0);
    const again = await agent.call("list_comments");
    expect(again.isError).toBe(true);
    expect(codeIn(again)).toMatch(/\d/);
    expect(codeIn(again)).not.toBe(code);
    await page.getByRole("button", { name: "Comments", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Comments" });
    await expect(panel).toBeVisible();
    await expect(panel).not.toContainText("Only for the first file.");
  } finally {
    agent.stop();
    relay.close();
  }
});

test("what an agent points at is boxed on the presenter's slide and a follower's, and nothing moves (decision 212)", async ({
  context,
}) => {
  const relay = await startRelay();
  await fullMode(context, relay.port);
  const page = await context.newPage();
  await ready(page, docLink(TALK));
  await expect(page.locator(".docwalk-outline-item")).toHaveCount(3);
  const link = await agentLink(page, relay.port);
  const followUrl = await dialogOf(page)
    .getByRole("textbox", { name: "Follow along link" })
    .inputValue();
  await dialogOf(page).getByRole("button", { name: "Close" }).click();
  await page.locator(".docwalk-outline-item").first().click();

  const follower = await context.newPage();
  await follower.setViewportSize({ width: 900, height: 600 });
  await ready(follower, followUrl);
  await expect(follower.locator(".docwalk-preview-head strong")).toHaveText("1 / 3");

  const agent = await startAgent(link, "e2e-agent");
  try {
    const place = { heading: "flow", node: "api" };
    const elsewhere = await agent.call("point_at", place);
    expect(elsewhere.isError).toBe(true);
    expect(elsewhere.text).toContain('goto_slide with "flow/1"');
    await expect(page.locator(".docwalk-preview-head strong")).toHaveText("1 / 3");

    await agent.call("goto_slide", { slide: "flow/1" });
    await expect(follower.locator(".docwalk-preview-head strong")).toHaveText("3 / 3");
    await page.locator(".docwalk-outline-item").last().focus();
    const pointed = await agent.call("point_at", place);
    expect(pointed.isError, pointed.text).toBeFalsy();

    for (const screen of [page, follower]) {
      const box = screen.locator('.docwalk-mirror rect[data-tool="rect"]');
      await expect(box).toBeVisible();
      const drawn = (await box.boundingBox())!;
      const node = (await screen
        .locator("section.present g.node", { hasText: "API gateway" })
        .boundingBox())!;
      // Around the node on each screen's own diagram, a few pixels out at most.
      expect(node.x - drawn.x).toBeGreaterThan(-1);
      expect(node.x - drawn.x).toBeLessThan(16);
      expect(drawn.x + drawn.width - node.x - node.width).toBeGreaterThan(-1);
      expect(drawn.x + drawn.width - node.x - node.width).toBeLessThan(16);
    }
    await expect(page.getByTestId("agent-points")).toHaveText(
      "“e2e-agent” points at API gateway in a diagram.",
    );
    await expect(page.locator(".docwalk-outline-item").last()).toBeFocused();
    // It goes by itself on every screen.
    for (const screen of [page, follower]) {
      await expect(screen.locator(".docwalk-mirror rect")).toHaveCount(0, { timeout: 8000 });
    }
    await expect(page.getByTestId("agent-points")).toBeEmpty();

    await page.getByRole("radio", { name: "Map" }).click();
    const hidden = await agent.call("point_at", place);
    expect(hidden.isError).toBe(true);
    expect(hidden.text).toContain("not showing the slide");
  } finally {
    agent.stop();
    relay.close();
  }
});

opfsTest(
  "an agent reads a folder deck but never writes it, whatever the switch says",
  async ({ context }) => {
    // The deck's text is in no file (decision 215), so a write would be lost with the next reload.
    const relay = await startRelay();
    await fullMode(context, relay.port);
    const page = await context.newPage();
    await ready(page);
    await page.evaluate(async () => {
      const top = await navigator.storage.getDirectory();
      const root = await top.getDirectoryHandle("docwalk-workspace", { create: true });
      const adr = await root.getDirectoryHandle("adr", { create: true });
      for (const name of ["one", "two"]) {
        const file = await adr.getFileHandle(`${name}.md`, { create: true });
        const stream = await file.createWritable();
        await stream.write(`# File ${name}\n`);
        await stream.close();
      }
    });
    await page.reload();
    await page.getByRole("treegrid").getByRole("row", { name: "adr", exact: true }).hover();
    await page.getByRole("button", { name: "Actions for adr" }).click();
    await page.getByRole("menuitem", { name: "Open files as one deck" }).click();
    await expect(page.locator(".docwalk-outline-item")).toHaveCount(2);
    const link = await agentLink(page, relay.port);
    await switchLabel(page).click();
    await dialogOf(page).getByRole("button", { name: "Close" }).click();

    const agent = await startAgent(link, "e2e-agent");
    try {
      expect((await agent.call("get_document")).content[0]?.text).toContain("# File two");
      expect((await agent.call("write_document", { markdown: "# Mine\n" })).isError).toBe(true);
      await expect(page.locator(".docwalk-notice")).toContainText(
        "“e2e-agent” tried to change the deck.",
      );
      // Comments belong to a file: the presenter is not even asked about the deck's.
      const listed = await agent.call("list_comments");
      expect(listed.isError).toBe(true);
      expect(listed.content[0]?.text).toContain("a folder's files as one deck");
      await expect(page.locator(".docwalk-statusbar-agents")).toHaveCount(0);
      expect(await outline(page)).toHaveLength(2);
    } finally {
      agent.stop();
      relay.close();
    }
  },
);

opfsTest(
  "an agent's write to a workspace file edits that file and autosaves it",
  async ({ context }) => {
    // Agent writes take the editor's path, so a workspace file stays the
    // document: the browser workspace saves the write like a typed edit
    // (decision 66), and nothing lands in the draft slot.
    const relay = await startRelay();
    await fullMode(context, relay.port);
    const page = await context.newPage();
    await ready(page);
    await page.getByRole("button", { name: "Workspace actions" }).click();
    await page.getByRole("menuitem", { name: "New project…" }).click();
    const create = page.getByRole("dialog", { name: "New project" });
    await create.getByLabel("Project name").fill("Agent notes");
    await create.getByRole("button", { name: "Create project" }).click();
    const banner = page.locator(".docwalk-ws-banner");
    await expect(banner).toContainText("Saved in this browser");
    const path = (await banner.textContent())?.match(/Agent notes\/[\w.-]+\.md/)?.[0];
    expect(path).toBeDefined();
    const link = await agentLink(page, relay.port);
    await switchLabel(page).click();
    await dialogOf(page).getByRole("button", { name: "Close" }).click();

    const agent = await startAgent(link, "e2e-agent");
    try {
      const markdown = "# Agent notes\n\n## Written by the agent\n\nSaved like a typed edit.\n";
      expect((await agent.call("write_document", { markdown })).isError).toBeFalsy();
      await expect(page.locator(".docwalk-notice")).toContainText(
        "“e2e-agent” changed the document.",
      );
      await expect(banner).toContainText(path!);
      const opfs = (p: string) =>
        page.evaluate(async (file) => {
          // A read while the autosave holds the file open throws; poll again.
          try {
            let dir = await (
              await navigator.storage.getDirectory()
            ).getDirectoryHandle("docwalk-workspace");
            const parts = file.split("/");
            const name = parts.pop()!;
            for (const part of parts) dir = await dir.getDirectoryHandle(part);
            return await (await (await dir.getFileHandle(name)).getFile()).text();
          } catch {
            return null;
          }
        }, p);
      await expect.poll(() => opfs(path!)).toBe(markdown);
      await expect(banner).toContainText("Saved in this browser");
    } finally {
      agent.stop();
      relay.close();
    }
  },
);
