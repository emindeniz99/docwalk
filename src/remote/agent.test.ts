import * as v from "valibot";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  agentLimits,
  answerAgent,
  isAgentRequest,
  MAX_POINT_LOOKUPS_PER_SECOND,
  MAX_PROPOSALS_PER_MINUTE,
  POINT_GAP_MS,
  REFUSED_NOTICE_GAP_MS,
  revisionOf,
  type AgentHostContext,
} from "./agent";
import { commentsForAgent } from "../comments/forAgents";
import { CommentSchema } from "../comments/schema";
import { decrypt, encrypt, importKey, createRoomCredentials } from "./crypto";
import type { AgentComment, AgentSlide, RemoteMessage } from "./types";

/**
 * The presenter's side of decision 59. The rules that matter to the person
 * presenting: an agent can always read, but it changes the document only
 * while "Allow agent edits" is on, never over edits it has not seen, and the
 * presenter learns who changed it.
 */

const FROM = "AgentAgentAg";

const COMMENTS: AgentComment[] = [
  { place: { heading: "one" }, orphaned: false, text: "Which region?" },
  { place: { heading: "two", diagram: 1, node: "api" }, orphaned: false, text: "One more." },
];

/** The clock the rate limits read. */
let clock = 0;
beforeEach(() => (clock = 1_000_000));

function context(overrides: Partial<AgentHostContext> = {}) {
  let markdown: string | null = "# Deck\n\n## One\n\nA.\n";
  const slides: AgentSlide[] = [
    { address: "one/1", title: "One", note: null },
    { address: "two/1", title: "Two", note: "Overflows by 120 px." },
  ];
  const ctx: AgentHostContext = {
    markdown: () => markdown,
    slides: async () => ({ current: "one/1", slides }),
    allowEdits: () => false,
    apply: vi.fn<(md: string, name: string) => void>((md) => {
      markdown = md;
    }),
    refused: vi.fn<(name: string) => void>(),
    settled: async () => {},
    ask: vi.fn<AgentHostContext["ask"]>(async ({ request, from }) => ({
      type: "done",
      request,
      to: from,
    })),
    hasComments: () => true,
    reader: () => null,
    comments: () => COMMENTS,
    propose: vi.fn<AgentHostContext["propose"]>(() => null),
    point: vi.fn<AgentHostContext["point"]>(() => null),
    limits: agentLimits(() => clock),
    ...overrides,
  };
  return { ctx, setMarkdown: (md: string | null) => (markdown = md) };
}

const write = (
  markdown: string,
  base: string | null = null,
): RemoteMessage & { type: "doc-write" } => ({
  type: "doc-write",
  request: "WriteWriteWr",
  from: FROM,
  name: "claude-code",
  markdown,
  base,
});

describe("revisions", () => {
  test("are a stable hash of the text, so a reloaded tab and an agent agree without shared state", async () => {
    expect(await revisionOf("abc")).toBe(await revisionOf("abc"));
    expect(await revisionOf("abc")).not.toBe(await revisionOf("abd"));
    expect(await revisionOf("")).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe("answering an agent", () => {
  test("reading needs no permission: the document comes back with its revision, addressed to the asker", async () => {
    const { ctx } = context();
    const reply = await answerAgent({ type: "doc-get", request: "GetGetGetGet", from: FROM }, ctx);
    expect(reply).toEqual({
      type: "doc",
      request: "GetGetGetGet",
      to: FROM,
      markdown: "# Deck\n\n## One\n\nA.\n",
      revision: await revisionOf("# Deck\n\n## One\n\nA.\n"),
    });
  });

  test("the slide list carries each slide's note, so an agent can find and fix overflowing slides", async () => {
    const { ctx } = context();
    const reply = await answerAgent(
      { type: "slides-get", request: "SlidesSlides", from: FROM },
      ctx,
    );
    expect(reply).toMatchObject({ type: "slides", to: FROM, current: "one/1" });
    expect(reply.type === "slides" && reply.slides[1]?.note).toBe("Overflows by 120 px.");
  });

  test("a write while agent edits are off changes nothing, and the presenter hears who tried", async () => {
    const { ctx } = context();
    const reply = await answerAgent(write("# Replaced\n"), ctx);
    expect(reply).toEqual({
      type: "result",
      request: "WriteWriteWr",
      to: FROM,
      ok: false,
      error: "edits-off",
    });
    expect(ctx.apply).not.toHaveBeenCalled();
    expect(ctx.refused).toHaveBeenCalledWith("claude-code");
  });

  test("with edits on, a write replaces the document under the agent's name and returns the new revision", async () => {
    const { ctx } = context({ allowEdits: () => true });
    const reply = await answerAgent(write("# Replaced\n"), ctx);
    expect(ctx.apply).toHaveBeenCalledWith("# Replaced\n", "claude-code");
    expect(reply).toEqual({
      type: "result",
      request: "WriteWriteWr",
      to: FROM,
      ok: true,
      revision: await revisionOf("# Replaced\n"),
    });
  });

  test("a write based on an old revision is refused, so the presenter's own edits are not overwritten", async () => {
    const { ctx, setMarkdown } = context({ allowEdits: () => true });
    const seen = await revisionOf("# Deck\n\n## One\n\nA.\n");
    setMarkdown("# Deck\n\n## One\n\nA, edited by the presenter.\n");
    expect(await answerAgent(write("# Agent version\n", seen), ctx)).toMatchObject({
      ok: false,
      error: "conflict",
    });
    expect(ctx.apply).not.toHaveBeenCalled();
    const current = await revisionOf("# Deck\n\n## One\n\nA, edited by the presenter.\n");
    expect(await answerAgent(write("# Agent version\n", current), ctx)).toMatchObject({ ok: true });
  });

  test("a document the presenter opens while the revision is computed is not overwritten", async () => {
    // The hash takes a moment. A folder deck (decision 215) or another file opened in it is not
    // the document the agent read, and a deck's text is in no file.
    const base = await revisionOf("# Deck\n\n## One\n\nA.\n");
    let allowed = true;
    const deck = context({ allowEdits: () => allowed });
    const toDeck = answerAgent(write("# Agent version\n", base), deck.ctx);
    allowed = false;
    expect(await toDeck).toMatchObject({ ok: false, error: "edits-off" });
    expect(deck.ctx.refused).toHaveBeenCalledWith("claude-code");
    expect(deck.ctx.apply).not.toHaveBeenCalled();

    const file = context({ allowEdits: () => true });
    const toFile = answerAgent(write("# Agent version\n", base), file.ctx);
    file.setMarkdown("# Another file\n");
    expect(await toFile).toMatchObject({ ok: false, error: "conflict" });
    expect(file.ctx.apply).not.toHaveBeenCalled();
  });

  test("while the document loads there is nothing to read or write", async () => {
    const { ctx, setMarkdown } = context({ allowEdits: () => true });
    setMarkdown(null);
    for (const request of [
      { type: "doc-get", request: "GetGetGetGet", from: FROM } as const,
      write("x"),
    ]) {
      expect(await answerAgent(request, ctx)).toMatchObject({ ok: false, error: "no-document" });
    }
  });

  test("only agent requests are routed here; navigation keeps its own path", () => {
    expect(isAgentRequest({ type: "step", direction: 1 })).toBe(false);
    expect(isAgentRequest({ type: "slides-get", request: "SlidesSlides", from: FROM })).toBe(true);
  });
});

const list = { type: "comments-get", request: "ListListList", from: FROM } as const;
const propose = (text = "Name the region.") =>
  ({
    type: "comment-add",
    request: "AddAddAddAdd",
    from: FROM,
    place: { heading: "one" },
    text,
  }) as const;
const point = {
  type: "point",
  request: "PointPointPo",
  from: FROM,
  name: "codex",
  place: { heading: "two", diagram: 1, node: "api" },
} as const;

describe("comments and pointing (decision 212)", () => {
  test("comments stay in the browser until the presenter allows the agent that asks", async () => {
    // Allowing edits is another consent: it must not open what the team wrote about the text.
    const { ctx } = context({ allowEdits: () => true });
    const refusal = { type: "result", to: FROM, ok: false, error: "comments-off" };
    expect(await answerAgent(list, ctx)).toEqual({ ...refusal, request: list.request });
    expect(await answerAgent(propose(), ctx)).toEqual({ ...refusal, request: "AddAddAddAdd" });
    expect(ctx.propose).not.toHaveBeenCalled();
  });

  test("allowed, the open comments go to the agent that asked and to no other", async () => {
    const { ctx } = context({ reader: () => "codex" });
    expect(await answerAgent(list, ctx)).toEqual({
      type: "comments",
      request: list.request,
      to: FROM,
      comments: COMMENTS,
    });
  });

  test("the presenter's answer is read when the comments go out: taken back while the deck builds, it shares nothing", async () => {
    let shared = true;
    const { ctx } = context({
      reader: () => (shared ? "codex" : null),
      settled: async () => {
        shared = false;
      },
    });
    expect(await answerAgent(list, ctx)).toMatchObject({ ok: false, error: "comments-off" });
  });

  test("a document with no comments to give puts no question to the presenter, and its loading reads as no empty list", async () => {
    // Its comments load, or this browser cannot keep any. "No open comments" would be untrue.
    const { ctx } = context({ hasComments: () => false, reader: () => "codex" });
    const none = { ok: false, error: "no-document" };
    const ask = { ...point, type: "consent-ask", key: "K".repeat(87) } as const;
    expect(await answerAgent(ask, ctx)).toMatchObject(none);
    expect(ctx.ask).not.toHaveBeenCalled();
    expect(await answerAgent(list, ctx)).toMatchObject(none);
  });

  test("a proposal reaches the presenter with the name they allowed, and its refusal reaches the agent", async () => {
    const { ctx } = context({ reader: () => "codex" });
    expect(await answerAgent(propose(), ctx)).toEqual({
      type: "done",
      request: "AddAddAddAdd",
      to: FROM,
    });
    expect(ctx.propose).toHaveBeenCalledWith({ heading: "one" }, "Name the region.", "codex");
    vi.mocked(ctx.propose).mockReturnValue("no-place");
    expect(await answerAgent(propose(), ctx)).toMatchObject({ ok: false, error: "no-place" });
  });

  test("an agent in a loop proposes ten times a minute at most", async () => {
    const { ctx } = context({ reader: () => "codex" });
    for (let i = 0; i < MAX_PROPOSALS_PER_MINUTE; i++) {
      expect(await answerAgent(propose(`Note ${i}`), ctx)).toMatchObject({ type: "done" });
    }
    expect(await answerAgent(propose("One more"), ctx)).toMatchObject({ error: "too-many" });
    expect(ctx.propose).toHaveBeenCalledTimes(MAX_PROPOSALS_PER_MINUTE);
    clock += 60_000;
    expect(await answerAgent(propose("Later"), ctx)).toMatchObject({ type: "done" });
  });

  test("pointing needs no switch, as moving the slide needs none, and says where a hidden place is", async () => {
    const { ctx } = context();
    expect(await answerAgent(point, ctx)).toMatchObject({ type: "done" });
    expect(ctx.point).toHaveBeenCalledWith(point.place, "codex");
    clock += POINT_GAP_MS;
    vi.mocked(ctx.point).mockReturnValueOnce({ error: "elsewhere", at: "two/2" });
    expect(await answerAgent(point, ctx)).toEqual({
      type: "result",
      request: point.request,
      to: FROM,
      ok: false,
      error: "elsewhere",
      at: "two/2",
    });
    // Nothing flashed, so once the agent has moved there it can point at once.
    expect(await answerAgent(point, ctx)).toMatchObject({ type: "done" });
  });

  test("two points in one second would flash on every screen: the second is refused", async () => {
    const { ctx } = context();
    await answerAgent(point, ctx);
    clock += POINT_GAP_MS - 1;
    expect(await answerAgent(point, ctx)).toMatchObject({ ok: false, error: "too-many" });
    expect(ctx.point).toHaveBeenCalledTimes(1);
  });

  test("places that are not there are looked up a few times a second: 1000 froze a 600-section deck for 5 s", async () => {
    const { ctx } = context();
    vi.mocked(ctx.point).mockReturnValue({ error: "no-place" });
    for (let i = 0; i < 20; i++) await answerAgent(point, ctx);
    expect(ctx.point).toHaveBeenCalledTimes(MAX_POINT_LOOKUPS_PER_SECOND);
    clock += 1000;
    await answerAgent(point, ctx);
    expect(ctx.point).toHaveBeenCalledTimes(MAX_POINT_LOOKUPS_PER_SECOND + 1);
  });

  test("an agent that keeps writing while edits are off raises one notice in ten seconds, not one per try", async () => {
    // Each notice pushes away the one before it, which may ask the presenter for a decision.
    const { ctx } = context();
    for (let i = 0; i < 20; i++) {
      expect(await answerAgent(write("# x\n"), ctx)).toMatchObject({ error: "edits-off" });
    }
    expect(ctx.refused).toHaveBeenCalledTimes(1);
    clock += REFUSED_NOTICE_GAP_MS;
    await answerAgent(write("# x\n"), ctx);
    expect(ctx.refused).toHaveBeenCalledTimes(2);
  });
});

/** The shape of a raw P-256 point in base64url. */
const KEY = "K".repeat(87);
const SEAL = { sender: "SenderSender", counter: 1 };

describe("agent messages on the wire", () => {
  test("every new message type survives encryption and validation unchanged", async () => {
    const key = await importKey(createRoomCredentials().key);
    const messages: RemoteMessage[] = [
      { type: "hello", role: "agent", id: FROM },
      { type: "doc-get", request: "GetGetGetGet", from: FROM },
      {
        type: "doc",
        request: "GetGetGetGet",
        to: FROM,
        markdown: "# Ü 🚀\n",
        revision: "r".repeat(22),
      },
      write("# x\n", "b".repeat(22)),
      { type: "slides-get", request: "SlidesSlides", from: FROM },
      { type: "slides", request: "SlidesSlides", to: FROM, current: null, slides: [] },
      { type: "result", request: "WriteWriteWr", to: FROM, ok: true, revision: "r".repeat(22) },
      { type: "result", request: "WriteWriteWr", to: FROM, ok: false, error: "edits-off" },
      { type: "part", to: FROM, id: "PartPartPart", seq: 0, total: 1, data: "AAAA" },
      { type: "consent-ask", request: "AskAskAskAsk", from: FROM, name: "codex", key: KEY },
      {
        type: "consent",
        request: "AskAskAskAsk",
        to: FROM,
        agent: KEY,
        name: "codex",
        presenter: KEY,
        consent: "ConsentConse",
        epoch: 1_766_000_000_000,
        state: "waiting",
      },
      list,
      { type: "comments", request: "ListListList", to: FROM, comments: COMMENTS },
      propose(),
      point,
      { ...point, place: { heading: "", code: 2, line: 14 } },
      { type: "done", request: "PointPointPo", to: FROM },
      {
        type: "result",
        request: "PointPointPo",
        to: FROM,
        ok: false,
        error: "elsewhere",
        at: "a/2",
      },
    ];
    for (const message of messages)
      expect((await decrypt(key, await encrypt(key, message, SEAL)))?.message).toEqual(message);
  });

  test("a comment on selected words needs no new message: its quote travels, and any other field is dropped (decision 208)", async () => {
    // docwalk-mcp and the app update apart, so today's agent must be able to show the words
    // a later app sends.
    const key = await importKey(createRoomCredentials().key);
    const place = { heading: "one", quote: "the second region" };
    const answer = (extra: object) =>
      ({
        type: "comments",
        request: "ListListList",
        to: FROM,
        comments: [{ place: { ...place, ...extra }, orphaned: false, text: "Which?" }],
      }) as RemoteMessage;
    const opened = await decrypt(key, await encrypt(key, answer({ later: 1 }), SEAL));
    expect(opened?.message).toEqual(answer({}));
  });

  test("every comment a document can hold reaches the agent: one odd anchor must not void the whole answer", async () => {
    // A comments file may name any diagram up to 10,000 (src/comments/schema.ts). A tighter
    // limit here would drop the answer at the agent, and the tool would time out.
    const key = await importKey(createRoomCredentials().key);
    const [comment] = v.parse(v.array(CommentSchema), [
      {
        id: "c",
        anchor: {
          kind: "node",
          heading: "h".repeat(512),
          diagram: 10_000,
          node: "n".repeat(200),
        },
        text: "x".repeat(4000),
        created: 1,
        updated: 1,
        resolved: false,
      },
    ]);
    const index = { headings: [], bySlug: new Map(), diagrams: [] };
    const answer: RemoteMessage = {
      type: "comments",
      request: "ListListList",
      to: FROM,
      comments: commentsForAgent([comment!], index, new Map()),
    };
    expect((await decrypt(key, await encrypt(key, answer, SEAL)))?.message).toEqual(answer);
  });

  test("a place is a heading and numbers from 1, and a proposal is short and says something", async () => {
    const key = await importKey(createRoomCredentials().key);
    const passes = async (message: unknown) =>
      (await decrypt(key, await encrypt(key, message as RemoteMessage, SEAL))) !== null;
    for (const place of [
      {},
      { heading: "a\u0007" },
      { heading: "h".repeat(513) },
      { heading: "a", diagram: 0 },
      { heading: "a", diagram: 1.5 },
      { heading: "a", code: 1001 },
      { heading: "a", line: 100_001 },
      { heading: "a", node: "" },
      { heading: "a", quote: "q".repeat(301) },
    ]) {
      expect(await passes({ ...point, place }), `${JSON.stringify(place)}`).toBe(false);
    }
    expect(await passes(propose("x".repeat(2000)))).toBe(true);
    for (const text of ["x".repeat(2001), " \n ", ""]) {
      expect(await passes(propose(text))).toBe(false);
    }
  });

  test("an agent name cannot carry control or bidi characters or run long, since the presenter's notice shows it", async () => {
    // U+202E turns the words after it around: `codex` could read as the end of another sentence.
    const key = await importKey(createRoomCredentials().key);
    for (const name of ["", "  ", "evil\nname", "x\u202Eedoc", "\u2067codex", "x".repeat(65)]) {
      expect(await decrypt(key, await encrypt(key, { ...write("x"), name }, SEAL))).toBeNull();
    }
  });

  test("a part outside its transfer, or a result with an unknown error, is dropped", async () => {
    const key = await importKey(createRoomCredentials().key);
    const bad = [
      { type: "part", to: FROM, id: "PartPartPart", seq: 1, total: 1, data: "AAAA" },
      { type: "part", to: FROM, id: "PartPartPart", seq: 0, total: 100_000, data: "AAAA" },
      { type: "result", request: "WriteWriteWr", to: FROM, ok: false, error: "teapot" },
      { type: "doc", request: "GetGetGetGet", to: FROM, markdown: "x", revision: "short" },
    ];
    for (const message of bad) {
      expect(await decrypt(key, await encrypt(key, message as RemoteMessage, SEAL))).toBeNull();
    }
  });
});
