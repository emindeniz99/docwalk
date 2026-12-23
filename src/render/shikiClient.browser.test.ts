import { expect, test } from "vitest";
import type { CodeToken } from "./highlight";
import { createShikiClient } from "./shiki";
import type { ShikiReply, ShikiRequest } from "./shikiTokens";

/**
 * Decision 76: the highlighting worker is stopped when it keeps blocks
 * waiting too long, so a pattern that never returns cannot hold the deck's
 * measurement. "Too long" must mean silent: a deck with hundreds of blocks
 * posts them all at once, and a worker that answers them one after another
 * is busy, not stuck.
 */

const SILENCE_MS = 200;

/**
 * A worker that answers one message at a time, `stepMs` apart, and never again once it meets
 * `stuck`. A grammar load takes `loadMs`.
 */
class FakeWorker extends EventTarget {
  static started: FakeWorker[] = [];
  messages: ShikiRequest[] = [];
  terminated = false;
  private queue = Promise.resolve();
  constructor(
    private readonly stepMs: number,
    private readonly stuck: string | null,
    private readonly lines: (text: string) => unknown = (text) => [[{ text, kind: null }]],
    private readonly loadMs = 0,
  ) {
    super();
    FakeWorker.started.push(this);
  }
  postMessage(message: ShikiRequest): void {
    this.messages.push(message);
    this.queue = this.queue.then(() => this.answer(message));
  }
  terminate(): void {
    this.terminated = true;
  }
  private async answer(message: ShikiRequest): Promise<void> {
    if (message.kind === "tokenize" && message.text === this.stuck) await new Promise(() => {});
    if (message.kind === "tokenize") await new Promise((r) => setTimeout(r, this.stepMs));
    if (message.kind === "load") await new Promise((r) => setTimeout(r, this.loadMs));
    if (this.terminated) return;
    const data: ShikiReply =
      message.kind === "load"
        ? { kind: "loaded", id: message.id, languages: message.grammars.flat().map((g) => g.name) }
        : ({ kind: "tokens", id: message.id, lines: this.lines(message.text) } as ShikiReply);
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

function client(
  stepMs: number,
  stuck: string | null = null,
  lines?: (text: string) => unknown,
  loadMs = 0,
) {
  return createShikiClient({
    createWorker: () => new FakeWorker(stepMs, stuck, lines, loadMs),
    silenceMs: SILENCE_MS,
  });
}

const tokenized = (lines: CodeToken[][] | null) => lines !== null;

test("a worker that keeps answering colours every block of a long queue", async () => {
  FakeWorker.started = [];
  const tokenize = await client(20).loadTokenizer(["typescript"]);
  const blocks = Array.from({ length: 40 }, (_, i) => `const a${i} = ${i};`);
  // 40 blocks 20 ms apart take 800 ms, four times the wait, with no gap over 20 ms.
  const lines = await Promise.all(blocks.map((text) => tokenize(text, "typescript")));
  expect(lines.filter(tokenized).length).toBe(40);
  expect(FakeWorker.started[0]?.terminated).toBe(false);
  // An idle worker is never stopped: the wait runs only while blocks wait.
  await new Promise((r) => setTimeout(r, SILENCE_MS * 2));
  expect(FakeWorker.started[0]?.terminated).toBe(false);
});

test("a block that never returns stops the worker; the next build does not send it again", async () => {
  FakeWorker.started = [];
  const stuck = "x".repeat(50);
  const shiki = client(5, stuck);
  const tokenize = await shiki.loadTokenizer(["typescript"]);
  const started = performance.now();
  const first = await Promise.all(
    ["before", stuck, "after"].map((text) => tokenize(text, "typescript")),
  );
  expect(first.map(tokenized)).toEqual([true, false, false]);
  expect(FakeWorker.started[0]?.terminated).toBe(true);
  expect(performance.now() - started).toBeGreaterThanOrEqual(SILENCE_MS);

  // The rebuild starts a new worker and leaves the block that ran over plain at once.
  const again = await shiki.loadTokenizer(["typescript"]);
  const second = await Promise.all([stuck, "after"].map((text) => again(text, "typescript")));
  expect(second.map(tokenized)).toEqual([false, true]);
  expect(FakeWorker.started).toHaveLength(2);
  const sent = FakeWorker.started[1]!.messages.filter((m) => m.kind === "tokenize");
  expect(sent.map((m) => (m.kind === "tokenize" ? m.text : ""))).toEqual(["after"]);
});

// Decision 201. A load compiles one of docwalk's own grammars and warms it on docwalk's own
// text (173): no document text reaches it, so it cannot be a stuck block. The cpp grammar took
// over 5 s on a busy machine, and a worker stopped mid-load left every C++ block plain.
test("a grammar that loads for longer than the wait is not taken for a stuck block", async () => {
  FakeWorker.started = [];
  const shiki = client(5, null, undefined, SILENCE_MS * 3);
  const tokenize = await shiki.loadTokenizer(["cpp"]);
  expect(FakeWorker.started[0]?.terminated).toBe(false);
  expect(await tokenize("int a;", "cpp")).toEqual([[{ text: "int a;", kind: null }]]);
});

test("a block sent while a grammar loads starts its wait when the load answers", async () => {
  FakeWorker.started = [];
  const shiki = client(5, null, undefined, SILENCE_MS * 3);
  const typescript = await shiki.loadTokenizer(["typescript"]);
  // The worker answers in order: the block below waits behind the cpp load.
  const cpp = shiki.loadTokenizer(["cpp"]);
  const block = typescript("const a = 1;", "typescript");
  expect(await block).toEqual([[{ text: "const a = 1;", kind: null }]]);
  await cpp;
  expect(FakeWorker.started).toHaveLength(1);
  expect(FakeWorker.started[0]?.terminated).toBe(false);
});

test("a reply that is not tokens of the known kinds leaves the block plain", async () => {
  // The worker's answer is data: a kind outside TOKEN_KINDS would become a class
  // on the page, and lines that are not arrays would throw while colouring.
  const replies: unknown[] = [
    [[{ text: "a", kind: "keyword docwalk-diagram x" }]],
    [[{ text: 1, kind: null }]],
    [{ text: "a", kind: null }],
    "a",
    null,
  ];
  for (const reply of replies) {
    const tokenize = await client(0, null, () => reply).loadTokenizer(["typescript"]);
    expect(await tokenize("a", "typescript")).toBeNull();
  }
});

test("a message that is not a reply is ignored", async () => {
  FakeWorker.started = [];
  const tokenize = await client(10).loadTokenizer(["typescript"]);
  const pending = tokenize("a", "typescript");
  for (const data of [null, "x", { id: 2 }, { kind: "tokens" }])
    FakeWorker.started[0]!.dispatchEvent(new MessageEvent("message", { data }));
  expect(await pending).toEqual([[{ text: "a", kind: null }]]);
});
