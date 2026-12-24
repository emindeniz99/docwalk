import { describe, expect, test, vi } from "vitest";
import {
  connectRoom,
  type RemoteRole,
  type SocketFactory,
  type SocketHandlers,
  seatToken,
} from "./client";
import { createConsentKeys, deriveConsent, type PrivateChannel } from "./consent";
import {
  createPresenterCredentials,
  createRoomCredentials,
  encrypt,
  importKey,
  importSigningKey,
  randomId,
} from "./crypto";
import { splitMessage } from "./parts";
import { presenterSender } from "./replay";
import type { RemoteMessage } from "./types";

/**
 * Control seats (worker/room.ts): the relay keeps some sockets for whoever
 * proves the control key, so followers cannot lock the presenter and its
 * phone remotes out of their own room. The proof is a token derived from
 * the control key; a follow link, which carries only the view key, has none.
 */

/** The seat each role's socket is opened with. */
async function seatOf(role: RemoteRole, creds = createRoomCredentials()) {
  const roleCreds = role === "follower" ? { ...creds, key: null } : creds;
  const seats: (string | null | undefined)[] = [];
  const factory: SocketFactory = (_url, _handlers, seat) => {
    seats.push(seat);
    return { send() {}, close() {} };
  };
  const conn = connectRoom({
    creds: roleCreds,
    role,
    onMessage() {},
    onStatus() {},
    socketFactory: factory,
    base: "https://docwalk.example/",
  });
  await expect.poll(() => seats.length).toBe(1);
  conn.close();
  return seats[0];
}

describe("control seat token", () => {
  test("presenter, phone remote and agent sockets carry the control key's seat token", async () => {
    const creds = createRoomCredentials();
    const expected = await seatToken(creds);
    for (const role of ["presenter", "remote", "agent"] as const) {
      expect(await seatOf(role, creds)).toBe(expected);
    }
  });

  test("a follower's socket carries none, so it never takes a control seat", async () => {
    expect(await seatOf("follower", await createPresenterCredentials())).toBeNull();
  });

  test("the token is the shape the relay accepts: 43 base64url characters", async () => {
    // worker/room.ts SeatTokenSchema; any other shape seats the socket as a follower.
    expect(await seatToken(createRoomCredentials())).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test("it depends on the control key and the room, not on the view key", async () => {
    const creds = createRoomCredentials();
    const other = createRoomCredentials();
    const token = await seatToken(creds);
    expect(await seatToken({ ...creds, view: other.view })).toBe(token);
    expect(await seatToken({ ...creds, key: other.key })).not.toBe(token);
    expect(await seatToken({ ...creds, room: other.room })).not.toBe(token);
    expect(await seatToken({ ...creds, key: null })).toBeNull();
  });
});

/**
 * The keys one agent shares with the presenter (decision 212). The frames here
 * are made by hand, because the client itself never sends the forged ones.
 */
describe("a private channel", () => {
  async function room() {
    const creds = await createPresenterCredentials();
    const [ours, theirs] = [await createConsentKeys(), await createConsentKeys()];
    const terms = {
      room: creds.room,
      epoch: 1,
      consent: randomId(),
      name: "codex",
      agent: ours.publicKey,
      presenter: theirs.publicKey,
    };
    const agent = (await deriveConsent(terms, "agent", ours.privateKey)).channel;
    const presenter = (await deriveConsent(terms, "presenter", theirs.privateKey)).channel;
    const control = await importKey(creds.key);
    const signer = { room: creds.room, key: await importSigningKey(creds.sign) };
    /** A participant that also listens on its end of the channel, fed by hand. */
    const join = async (
      role: "agent" | "presenter",
      channel: PrivateChannel,
      verify: string | null = creds.verify,
    ) => {
      const got: [RemoteMessage, PrivateChannel | null][] = [];
      const unsigned = vi.fn<() => void>();
      let wire: SocketHandlers | null = null;
      const conn = connectRoom({
        creds: role === "agent" ? { ...creds, view: null, sign: null, verify } : creds,
        role,
        onMessage: (message, via) => got.push([message, via]),
        onStatus() {},
        onUnsigned: unsigned,
        socketFactory: (_url, handlers) => {
          wire = handlers;
          return { send() {}, close() {} };
        },
        base: "https://docwalk.example/",
      });
      conn.listen(channel);
      await expect.poll(() => wire).not.toBeNull();
      /** Hands over the frames in order; done when the last message has come through. */
      const feed = async (...frames: unknown[]) => {
        for (const frame of frames) wire!.message(JSON.stringify(frame));
        const last = { type: "slides-get", request: randomId(), from: randomId() } as const;
        const seal = { sender: randomId(), counter: 1 };
        wire!.message(JSON.stringify(await encrypt(control, last, seal)));
        await expect.poll(() => got.at(-1)?.[0]).toEqual(last);
        got.pop();
      };
      return { conn, got, feed, unsigned };
    };
    return { agent, presenter, control, signer, join };
  }
  const comments = (to: string, texts: string[]): RemoteMessage => ({
    type: "comments",
    request: "AskAskAskAsk",
    to,
    comments: texts.map((text) => ({ place: { heading: "one" }, orphaned: false, text })),
  });
  const sender = presenterSender(1);

  test("a forged part can neither join nor spoil the presenter's answer", async () => {
    // A part 1 taken from a stranger would put its words among the reader's comments, or break
    // the transfer, and the tool would report silence.
    const { agent, presenter, control, signer, join } = await room();
    const { conn, got, feed } = await join("agent", agent);
    const long = Array.from({ length: 12 }, () =>
      Array.from({ length: 40 }, () => crypto.randomUUID()).join(" "),
    );
    const answer = comments(conn.id, long);
    const [first, second, ...rest] = (await splitMessage(answer, conn.id))!;
    const forged = { ...second!, data: "AAAA" };
    const real = (part: RemoteMessage, counter: number) =>
      encrypt(presenter.seal, part, { sender, counter }, signer);
    await feed(
      await real(first!, 1),
      // Under the key every holder of the link has, and under the right key without a signature.
      await encrypt(control, forged, { sender: randomId(), counter: 1 }),
      await encrypt(presenter.seal, forged, { sender: randomId(), counter: 1 }),
      ...(await Promise.all([second!, ...rest].map((part, i) => real(part, i + 2)))),
    );
    expect(got).toEqual([[answer, agent]]);
  });

  test("what is about the comments counts only inside it, for the agent and for the presenter", async () => {
    // Anyone with the phone remote link can seal these under the control key.
    const { agent, presenter, control, signer, join } = await room();
    const reader = await join("agent", agent);
    const answer = comments(reader.conn.id, ["Forged."]);
    await reader.feed(
      await encrypt(control, answer, { sender, counter: 1 }, signer),
      await encrypt(presenter.seal, answer, { sender: randomId(), counter: 1 }),
    );
    expect(reader.got).toEqual([]);

    const host = await join("presenter", presenter);
    const from = randomId();
    const asks: RemoteMessage[] = [
      { type: "comments-get", request: randomId(), from },
      { type: "comment-add", request: randomId(), from, place: { heading: "one" }, text: "x" },
    ];
    const seal = (counter: number) => ({ sender: from, counter });
    await host.feed(
      ...(await Promise.all(asks.map((ask, i) => encrypt(control, ask, seal(i + 1))))),
    );
    expect(host.got).toEqual([]);
    const [ask] = asks;
    const frame = await encrypt(agent.seal, ask!, seal(3));
    // Once: a relay that sends the frame again adds no second comment.
    await host.feed(frame, frame);
    expect(host.got).toEqual([[ask, presenter]]);
  });

  test("an agent takes the presenter's answers and states only signed, in parts too", async () => {
    // A phone holds the control key: it could answer a request first, in as many parts as it likes.
    const { agent, control, signer, join } = await room();
    const reader = await join("agent", agent);
    const to = reader.conn.id;
    const words = Array.from({ length: 1200 }, () => crypto.randomUUID()).join(" ");
    const doc = (markdown: string): RemoteMessage => ({
      type: "doc",
      request: "AskAskAskAsk",
      to,
      markdown,
      revision: "r".repeat(22),
    });
    const parts = (await splitMessage(doc(words), to))!;
    expect(parts.length).toBeGreaterThan(1);
    const state: RemoteMessage = {
      type: "state",
      current: "a/1",
      index: 0,
      total: 1,
      title: "Forged",
      docLink: null,
      docLinkTooLong: false,
      level: "auto",
    };
    const done = (id: string): RemoteMessage => ({ type: "done", request: "AskAskAskAsk", to: id });
    const phone = randomId();
    const forged = [doc("x"), ...parts, state, done(to)];
    const frames = await Promise.all(
      forged.map((m, i) => encrypt(control, m, { sender: phone, counter: i + 1 })),
    );
    await reader.feed(...frames);
    expect(reader.got).toEqual([]);
    expect(reader.unsigned).toHaveBeenCalledTimes(forged.length);
    // Another agent's answer says nothing about this one's.
    await reader.feed(await encrypt(control, done(randomId()), { sender: phone, counter: 99 }));
    expect(reader.unsigned).toHaveBeenCalledTimes(forged.length);

    const signed = await Promise.all(
      parts.map((part, i) => encrypt(control, part, { sender, counter: i + 1 }, signer)),
    );
    await reader.feed(...signed);
    expect(reader.got).toEqual([[doc(words), null]]);
  });

  test("a link without the state key cannot check a signature, and its agent works as before", async () => {
    const { agent, control, join } = await room();
    const reader = await join("agent", agent, null);
    const done: RemoteMessage = { type: "done", request: "AskAskAskAsk", to: reader.conn.id };
    await reader.feed(await encrypt(control, done, { sender: randomId(), counter: 1 }));
    expect(reader.got).toEqual([[done, null]]);
  });

  test("the client refuses to send what is about the comments under the control key", async () => {
    const { agent, join } = await room();
    const { conn } = await join("agent", agent);
    await expect(conn.send(comments(randomId(), []))).rejects.toThrow("private channel");
  });
});
