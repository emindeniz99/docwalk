import qrcodeGenerator from "qrcode-generator";
import { act, createElement as h, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi, type Mock } from "vitest";
import { userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { MirrorFeed } from "../annotate/mirrorFeed";
import {
  MAX_STROKE_POINTS,
  mirrorFrameBytes,
  resyncGapMs,
  type MarkStroke,
} from "../annotate/mirrorTypes";
import { API_LIMITS } from "../api/types";
import type { AgentComments } from "../comments/forAgents";
import type { DeckController, SlideInfo } from "../deck/controller";
import type { Countdown } from "../presenter/pacing";
import {
  connectRoom,
  LASER_INTERVAL_MS,
  MAX_RECONNECT_DELAY_MS,
  reconnectDelay,
  type RemoteRole,
  type RemoteStatus,
  type RoomConnection,
  type SocketFactory,
  type SocketHandlers,
} from "./client";
import { createConsentKeys, deriveConsent, type PrivateChannel } from "./consent";
import { MAX_ASKED, MAX_WAITING, type AgentConsent } from "./consents";
import {
  createPresenterCredentials,
  createRoomCredentials,
  decrypt,
  encrypt,
  formatJoinUrl,
  importKey,
  parseJoinFragment,
  randomId,
} from "./crypto";
import {
  followedDocument,
  NO_DOC_LINK,
  useRemoteFollower,
  type FollowState,
  type RemoteFollower,
} from "./follower";
import { ROOM_STORAGE_KEY, useRemoteHost, type RemoteHost } from "./host";
import {
  AGENT_NOTE,
  describeAgentEdit,
  DOC_LINK_TOO_LONG,
  JoinDialog,
  KEY_NOTE,
  QrCode,
} from "./JoinDialog";
import { PRESENTER_AWAY, PRESENTER_REPLY_MS, RemoteView } from "./RemoteView";
import { SEAT_TAKEN_CLOSE, type RemoteMessage, type RoomCredentials } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = "https://docwalk.example/app/";

/**
 * An in-memory relay with the Worker's behaviour: every frame goes to every
 * other open socket in the room, asynchronously, and never back to its sender.
 */
class FakeRelay {
  readonly urls: string[] = [];
  readonly sockets = new Set<{ url: string; handlers: SocketHandlers; open: boolean }>();
  /** Every frame the relay carried, as the server would see it. */
  readonly wire: string[] = [];
  /** Rooms whose control seats someone else's token took first: a seat token there is refused, as worker/room.ts does. */
  readonly taken = new Set<string>();

  factory: SocketFactory = (url, handlers, seat) => {
    if (seat && this.taken.has(url)) {
      this.urls.push(url);
      setTimeout(() => handlers.close(SEAT_TAKEN_CLOSE), 0);
      return { send: () => {}, close: () => {} };
    }
    const entry = { url, handlers, open: false };
    this.urls.push(url);
    this.sockets.add(entry);
    setTimeout(() => {
      if (!this.sockets.has(entry)) return;
      entry.open = true;
      handlers.open();
    }, 0);
    return {
      send: (data) => {
        this.wire.push(data);
        for (const other of this.sockets) {
          if (other !== entry && other.open && other.url === url) {
            setTimeout(() => other.handlers.message(data), 0);
          }
        }
      },
      close: () => {
        this.sockets.delete(entry);
        setTimeout(() => handlers.close(), 0);
      },
    };
  };

  /** A hostile relay sends a frame it carried earlier to every socket again. */
  replay(frame: string) {
    for (const entry of this.sockets) setTimeout(() => entry.handlers.message(frame), 0);
  }

  /** The server drops a socket (deploy, network loss). */
  drop(index: number) {
    const entry = [...this.sockets][index]!;
    this.sockets.delete(entry);
    setTimeout(() => entry.handlers.close(), 0);
  }
}

interface Peer {
  conn: RoomConnection;
  received: RemoteMessage[];
  statuses: RemoteStatus[];
}

const peers: RoomConnection[] = [];

function peer(relay: FakeRelay, creds: RoomCredentials, role: RemoteRole, base = BASE): Peer {
  const received: RemoteMessage[] = [];
  const statuses: RemoteStatus[] = [];
  const conn = connectRoom({
    creds,
    role,
    socketFactory: relay.factory,
    base,
    onMessage: (m) => received.push(m),
    onStatus: (s) => statuses.push(s),
  });
  peers.push(conn);
  return { conn, received, statuses };
}

const opened = (p: Peer) =>
  vi.waitFor(() => {
    if (p.statuses.at(-1) !== "open") throw new Error(`status ${p.statuses.at(-1)}`);
  });

const ofType = <T extends RemoteMessage["type"]>(p: Peer, type: T) =>
  p.received.filter((m): m is Extract<RemoteMessage, { type: T }> => m.type === type);

type FakeController = DeckController & {
  next: Mock<() => void>;
  prev: Mock<() => void>;
  goTo: Mock<(address: string) => boolean>;
};

/** `count` one-page sections, or the given `[sectionId, page]` slides in order. */
function fakeController(count = 10, pages?: Array<[string, number]>): FakeController {
  let index = 0;
  const listeners = new Set<(slide: SlideInfo) => void>();
  const layout =
    pages ?? Array.from({ length: count }, (_, i): [string, number] => [`section-${i}`, 1]);
  const slides: SlideInfo[] = layout.map(([sectionId, page], i) => ({
    index: i,
    address: `${sectionId}/${page}`,
    sectionId,
    page,
    title: `Title ${i}`,
    flagged: false,
    note: null,
    text: "",
  }));
  count = slides.length;
  const emit = () => listeners.forEach((l) => l(slides[index]!));
  return {
    slides: () => slides,
    current: () => slides[index] ?? null,
    goTo: vi.fn<(address: string) => boolean>((address) => {
      const i = slides.findIndex((s) => s.address === address);
      if (i < 0) return false;
      index = i;
      emit();
      return true;
    }),
    next: vi.fn<() => void>(() => {
      index = Math.min(index + 1, count - 1);
      emit();
    }),
    prev: vi.fn<() => void>(() => {
      index = Math.max(index - 1, 0);
      emit();
    }),
    onChange(listener) {
      listeners.add(listener);
      listener(slides[index]!);
      return () => listeners.delete(listener);
    },
    stage: () => document.body,
  };
}

let root: Root | null = null;

function mount(element: ReactElement) {
  if (!root) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  act(() => root!.render(element));
}

type HostProps = Parameters<typeof useRemoteHost>[0];
type FollowerProps = Parameters<typeof useRemoteFollower>[0];

function HostProbe({ report, ...props }: HostProps & { report: (r: RemoteHost) => void }) {
  report(useRemoteHost(props));
  return null;
}

function FollowerProbe({
  report,
  ...props
}: FollowerProps & { report: (r: RemoteFollower) => void }) {
  report(useRemoteFollower(props));
  return null;
}

/**
 * The credentials in the host's join link, once it shows one: the links
 * appear only after the presenter's socket has opened (decision 74).
 */
async function joinCreds(host: { current: RemoteHost | null }, kind: "remote" | "follow") {
  const url = await vi.waitFor(() => {
    const urls = host.current?.joinUrls;
    if (!urls) throw new Error("no join links yet");
    return urls[kind];
  });
  return parseJoinFragment(new URL(url).hash)!;
}

function mountHost(props: HostProps) {
  const result: { current: RemoteHost | null } = { current: null };
  mount(h(HostProbe, { ...props, report: (r) => (result.current = r) }));
  return result;
}

function mountFollower(props: FollowerProps) {
  const result: { current: RemoteFollower | null } = { current: null };
  const render = (next: FollowerProps) =>
    mount(h(FollowerProbe, { ...next, report: (r) => (result.current = r) }));
  render(props);
  return { result, rerender: render };
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  for (const conn of peers.splice(0)) conn.close();
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("room connection", () => {
  test("joins wss://<host>/api/remote/<room>, or ws: on plain http, so the Worker route matches", async () => {
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    peer(relay, creds, "remote");
    peer(relay, creds, "remote", "http://localhost:5173/");
    // The socket opens once the key is imported, which is async.
    await vi.waitFor(() => expect(relay.urls).toHaveLength(2));
    expect(relay.urls).toEqual([
      `wss://docwalk.example/api/remote/${creds.room}`,
      `ws://localhost:5173/api/remote/${creds.room}`,
    ]);
  });

  test("the relay only ever carries ciphertext frames", async () => {
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const presenter = peer(relay, creds, "presenter");
    const remote = peer(relay, creds, "remote");
    await opened(presenter);
    await opened(remote);
    await remote.conn.send({ type: "goto", address: "secret-section/1" });
    await vi.waitFor(() => expect(ofType(presenter, "goto")).toHaveLength(1));
    for (const frame of relay.wire) {
      expect(Object.keys(JSON.parse(frame)).toSorted()).toEqual(["data", "iv", "v"]);
      expect(frame).not.toContain("secret-section");
      expect(frame).not.toContain(creds.key);
    }
  });

  test("a socket with the wrong key cannot steer the room: its frames are dropped", async () => {
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const presenter = peer(relay, creds, "presenter");
    const stranger = peer(
      relay,
      { room: creds.room, key: createRoomCredentials().key, view: null },
      "remote",
    );
    const friend = peer(relay, creds, "remote");
    await opened(presenter);
    await opened(stranger);
    await opened(friend);
    await stranger.conn.send({ type: "step", direction: 1 });
    await friend.conn.send({ type: "step", direction: -1 });
    await vi.waitFor(() => expect(ofType(presenter, "step")).toHaveLength(1));
    expect(ofType(presenter, "step")[0]!.direction).toBe(-1);
    // Only the friend's hello got through, too.
    expect(ofType(presenter, "hello")).toHaveLength(1);
  });

  test("reconnects after the relay drops it and says hello again, so the presenter resends state", async () => {
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const presenter = peer(relay, creds, "presenter");
    const remote = peer(relay, creds, "remote");
    await opened(presenter);
    await opened(remote);
    await vi.waitFor(() => expect(ofType(presenter, "hello")).toHaveLength(1));

    relay.drop(1);
    await vi.waitFor(() => expect(remote.statuses.at(-1)).toBe("reconnecting"));
    expect(await remote.conn.send({ type: "step", direction: 1 })).toBe("not-open");
    await vi.waitFor(() => expect(remote.statuses.at(-1)).toBe("open"), { timeout: 2000 });
    await vi.waitFor(() => expect(ofType(presenter, "hello")).toHaveLength(2));
    const [first, second] = ofType(presenter, "hello");
    expect(second!.id).toBe(first!.id);
    expect(relay.urls).toHaveLength(3);
  });

  test("backoff doubles from 0.5 s and stops at 10 s, so a down relay is not hammered", () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(reconnectDelay)).toEqual([
      500,
      1000,
      2000,
      4000,
      8000,
      MAX_RECONNECT_DELAY_MS,
      MAX_RECONNECT_DELAY_MS,
    ]);
  });

  test("close is final: no reconnect, no sends, status closed", async () => {
    const relay = new FakeRelay();
    const remote = peer(relay, createRoomCredentials(), "remote");
    await opened(remote);
    remote.conn.close();
    expect(remote.statuses.at(-1)).toBe("closed");
    expect(await remote.conn.send({ type: "step", direction: 1 })).toBe("not-open");
    await new Promise((r) => setTimeout(r, 700));
    expect(relay.urls).toHaveLength(1);
    expect(relay.sockets.size).toBe(0);
  });

  test("laser points are throttled to ~30/s but the last point always arrives", async () => {
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const presenter = peer(relay, creds, "presenter");
    const remote = peer(relay, creds, "remote");
    await opened(presenter);
    await opened(remote);
    const results = [];
    for (let i = 1; i <= 50; i++)
      results.push(remote.conn.send({ type: "laser", x: i / 50, y: 0.5 }));
    expect(await results[0]).toBe("sent");
    expect(await results[1]).toBe("queued");
    await new Promise((r) => setTimeout(r, LASER_INTERVAL_MS * 4));
    const lasers = ofType(presenter, "laser");
    expect(lasers).toHaveLength(2);
    expect(lasers.at(-1)).toEqual({ type: "laser", x: 1, y: 0.5 });
  });

  test("laser-off cancels a waiting point, so the laser does not reappear after release", async () => {
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const presenter = peer(relay, creds, "presenter");
    const remote = peer(relay, creds, "remote");
    await opened(presenter);
    await opened(remote);
    void remote.conn.send({ type: "laser", x: 0.1, y: 0.1 });
    void remote.conn.send({ type: "laser", x: 0.2, y: 0.2 });
    void remote.conn.send({ type: "laser-off" });
    await new Promise((r) => setTimeout(r, LASER_INTERVAL_MS * 4));
    expect(presenter.received.filter((m) => m.type.startsWith("laser")).map((m) => m.type)).toEqual(
      ["laser", "laser-off"],
    );
  });

  test("a relay that replays a remote's press cannot move the deck again", async () => {
    // The relay is untrusted (decision 8): recording one Next and sending it
    // again later would move the presenter's deck without anyone pressing.
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const presenter = peer(relay, creds, "presenter");
    const remote = peer(relay, creds, "remote");
    await opened(presenter);
    await opened(remote);
    await vi.waitFor(() => expect(ofType(presenter, "hello")).toHaveLength(1));
    const before = relay.wire.length;
    await remote.conn.send({ type: "step", direction: 1 });
    await vi.waitFor(() => expect(ofType(presenter, "step")).toHaveLength(1));
    const press = relay.wire[before]!;
    relay.replay(press);
    relay.replay(press);
    await new Promise((r) => setTimeout(r, 50));
    expect(ofType(presenter, "step")).toHaveLength(1);
    // A real second press still gets through.
    await remote.conn.send({ type: "step", direction: 1 });
    await vi.waitFor(() => expect(ofType(presenter, "step")).toHaveLength(2));
  });

  test("a follower cannot read an agent's answers, nor forge one: the view key does not reach them", async () => {
    // Before the key split, any audience member could answer an agent's
    // doc-get with a forged document (prompt injection) or report a failed
    // write as done, since every frame was under the one room key.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const agent = peer(relay, { ...creds, view: null }, "agent");
    const follower = peer(relay, { ...creds, key: null }, "follower");
    await opened(presenter);
    await opened(agent);
    await opened(follower);
    const doc = (markdown: string): RemoteMessage => ({
      type: "doc",
      request: "GetGetGetGet",
      to: agent.conn.id,
      markdown,
      revision: "r".repeat(22),
    });
    await follower.conn.send(doc("# Forged\n"));
    await presenter.conn.send(doc("# Real\n"));
    await vi.waitFor(() => expect(ofType(agent, "doc")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(ofType(agent, "doc").map((m) => m.markdown)).toEqual(["# Real\n"]);
    expect(follower.received.filter((m) => m.type !== "hello")).toEqual([]);
  });

  test("a follow link opened as a remote cannot connect: it has no control key", async () => {
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const remote = peer(relay, { ...creds, key: null }, "remote");
    await vi.waitFor(() => expect(remote.statuses.at(-1)).toBe("closed"));
    expect(relay.urls).toHaveLength(0);
  });

  test("a handler that throws once does not stop later frames, and the error is reported", async () => {
    // Without this, one exception (say, a deck torn down mid-rebuild) would
    // leave the presenter deaf to every remote until a reload.
    const reported = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    const relay = new FakeRelay();
    const creds = createRoomCredentials();
    const received: RemoteMessage[] = [];
    const presenter = connectRoom({
      creds,
      role: "presenter",
      socketFactory: relay.factory,
      base: BASE,
      onStatus: () => {},
      onMessage: (m) => {
        if (m.type === "hello") throw new Error("handler failed");
        received.push(m);
      },
    });
    peers.push(presenter);
    const remote = peer(relay, creds, "remote");
    await opened(remote);
    await vi.waitFor(() => expect(reported).toHaveBeenCalledTimes(1));
    await remote.conn.send({ type: "step", direction: 1 });
    await vi.waitFor(() => expect(received).toEqual([{ type: "step", direction: 1 }]));
  });
});

/** A presenter on the map, with a remote joined and the join-time states settled. */
async function onTheMap(
  onMapStep: (direction: 1 | -1) => boolean,
  controller = fakeController(3),
  onMapGoTo?: (sectionId: string) => void,
) {
  const relay = new FakeRelay();
  const host = mountHost({
    controller,
    docLink: null,
    enabled: true,
    socketFactory: relay.factory,
    base: BASE,
    mapView: true,
    onMapStep,
    ...(onMapGoTo ? { onMapGoTo } : {}),
  });
  // Both hello answers are in before a test counts states (see `answeredPhone`): the second
  // comes about 250 ms after the first and read as a second answer to a step.
  const remote = await answeredPhone(relay, await joinCreds(host, "remote"));
  return { remote, controller };
}

describe("presenter host", () => {
  test("answers a remote's hello with the current slide", async () => {
    const relay = new FakeRelay();
    const controller = fakeController();
    controller.goTo("section-2/1");
    const host = mountHost({
      controller,
      docLink: "https://docwalk.example/?src=x",
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const creds = await joinCreds(host, "remote");
    const remote = peer(relay, creds, "remote");
    await vi.waitFor(() =>
      expect(ofType(remote, "state").at(-1)).toEqual({
        type: "state",
        current: "section-2/1",
        index: 2,
        total: 10,
        title: "Title 2",
        docLink: "https://docwalk.example/?src=x",
        docLinkTooLong: false,
        level: "auto",
      }),
    );
    await vi.waitFor(() => expect(host.current!.status).toBe("open"));
  });

  test("a burst of hellos gets one state at once and one more after 250 ms, not one each (decision 103)", async () => {
    // Each state is signed and sealed under both keys and carries the doc
    // link; a hello still gets an answer, from the deck as it is then.
    const relay = new FakeRelay();
    const host = mountHost({
      controller: fakeController(),
      docLink: "https://docwalk.example/?src=x",
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const follower = peer(relay, await joinCreds(host, "follow"), "follower");
    await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(0));
    // Past both windows a join opens: a join sends two hellos (decision 111),
    // one on open and one after the first state, and 103 answers the second at
    // the end of its 250 ms window, which opens a second window.
    await new Promise((r) => setTimeout(r, 800));
    const before = ofType(follower, "state").length;
    for (let i = 0; i < 20; i++) {
      const id = `FloodFlood${String(i).padStart(2, "0")}`;
      await follower.conn.send({ type: "hello", role: "follower", id });
    }
    await new Promise((r) => setTimeout(r, 600));
    expect(ofType(follower, "state").length - before).toBe(2);
  });

  test("a remote's step and goto drive the presenter's deck, and every change is announced", async () => {
    const relay = new FakeRelay();
    const controller = fakeController();
    const host = mountHost({
      controller,
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const creds = await joinCreds(host, "remote");
    const remote = peer(relay, creds, "remote");
    await vi.waitFor(() => expect(ofType(remote, "state").length).toBeGreaterThan(0));

    await remote.conn.send({ type: "step", direction: 1 });
    await vi.waitFor(() => expect(controller.next).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.current).toBe("section-1/1"));

    await remote.conn.send({ type: "step", direction: -1 });
    await vi.waitFor(() => expect(controller.prev).toHaveBeenCalledTimes(1));

    await remote.conn.send({ type: "goto", address: "section-7/1" });
    await vi.waitFor(() => expect(controller.goTo).toHaveBeenCalledWith("section-7/1"));
    await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.index).toBe(7));
  });

  test("exposes the remote's laser point for the stage, and hides it on laser-off", async () => {
    const relay = new FakeRelay();
    const host = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const creds = await joinCreds(host, "remote");
    const remote = peer(relay, creds, "remote");
    await opened(remote);
    await remote.conn.send({ type: "laser", x: 0.25, y: 0.75 });
    await vi.waitFor(() => expect(host.current!.laser).toEqual({ x: 0.25, y: 0.75 }));
    await remote.conn.send({ type: "laser-off" });
    await vi.waitFor(() => expect(host.current!.laser).toBeNull());
  });

  test("counts each device once, even when it reconnects", async () => {
    const relay = new FakeRelay();
    const host = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const remoteCreds = await joinCreds(host, "remote");
    const creds = await joinCreds(host, "follow");
    // The host connects once it holds the room, which is async; wait so the join order is fixed.
    await vi.waitFor(() => expect(host.current!.status).toBe("open"));
    const remote = peer(relay, remoteCreds, "remote");
    peer(relay, creds, "follower");
    peer(relay, creds, "follower");
    await vi.waitFor(() =>
      expect(host.current!.participants).toEqual({ remotes: 1, followers: 2, agents: 0 }),
    );
    await opened(remote);
    // Sockets in join order: the host, the remote, two followers.
    relay.drop(1);
    await vi.waitFor(() => expect(remote.statuses.filter((s) => s === "open")).toHaveLength(2), {
      timeout: 2000,
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(host.current!.participants).toEqual({ remotes: 1, followers: 2, agents: 0 });
  });

  test("the follow link only follows: a modified follower client cannot steer the deck or touch the document", async () => {
    // The follow link is posted to an audience. With the control key in it,
    // an attendee could move the deck, read the document over the room and,
    // with agent edits on, replace it (decision 68).
    const relay = new FakeRelay();
    const controller = fakeController();
    const onAgentEdit = vi.fn<(markdown: string, name: string) => void>();
    const host = mountHost({
      controller,
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
      markdown: "# Private notes\n",
      onAgentEdit,
    });
    const creds = await joinCreds(host, "follow");
    act(() => host.current!.setAllowAgentEdits(true));
    expect(host.current!.allowAgentEdits).toBe(true);
    expect(creds.key).toBeNull();
    const attendee = peer(relay, creds, "follower");
    await vi.waitFor(() => expect(ofType(attendee, "state").length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(host.current!.participants.followers).toBe(1));

    const from = attendee.conn.id;
    await attendee.conn.send({ type: "hello", role: "remote", id: "PretendRemote" });
    await attendee.conn.send({ type: "step", direction: 1 });
    await attendee.conn.send({ type: "goto", address: "section-5/1" });
    await attendee.conn.send({ type: "laser", x: 0.5, y: 0.5 });
    await attendee.conn.send({ type: "doc-get", request: "GetGetGetGet", from });
    await attendee.conn.send({
      type: "doc-write",
      request: "WriteWriteWr",
      from,
      name: "attendee",
      markdown: "# Replaced\n",
      base: null,
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(controller.next).not.toHaveBeenCalled();
    expect(controller.goTo).not.toHaveBeenCalled();
    expect(host.current!.laser).toBeNull();
    expect(onAgentEdit).not.toHaveBeenCalled();
    expect(attendee.received.filter((m) => m.type !== "state")).toEqual([]);
    expect(host.current!.participants).toEqual({ remotes: 0, followers: 1, agents: 0 });
  });

  test("a doc link too long for the relay is left out and reported, instead of losing the whole state", async () => {
    const relay = new FakeRelay();
    const host = mountHost({
      controller: fakeController(),
      docLink: `https://docwalk.example/#doc=${"a".repeat(20_000)}`,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const creds = await joinCreds(host, "follow");
    const follower = peer(relay, creds, "follower");
    await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.docLink).toBeNull());
    expect(ofType(follower, "state").at(-1)?.current).toBe("section-0/1");
    await vi.waitFor(() => expect(host.current!.docLinkTooLong).toBe(true));
  });

  test("sends the slide level, because a follower on another level has other section ids and cannot follow", async () => {
    const relay = new FakeRelay();
    const props = { docLink: null, enabled: true, socketFactory: relay.factory, base: BASE };
    const host = mountHost({ ...props, controller: fakeController(), level: [2, 3] });
    const creds = await joinCreds(host, "follow");
    const follower = peer(relay, creds, "follower");
    await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.level).toEqual([2, 3]));
    // A level change rebuilds the deck, and the new level goes out with it.
    mountHost({ ...props, controller: fakeController(), level: 3 });
    await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.level).toBe(3));
  });

  test("says view map only while the presenter is on the map, and entering or leaving it sends a state without a slide change (decision 150)", async () => {
    // A follow screen shows the map while the presenter's state says so. Moving
    // between the map and the slides changes no slide, so the deck's onChange
    // never fires for it: the host must send that state itself.
    const relay = new FakeRelay();
    const controller = fakeController();
    const props = {
      controller,
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    };
    const host = mountHost(props);
    const follower = peer(relay, await joinCreds(host, "follow"), "follower");
    await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 800));
    expect(ofType(follower, "state").at(-1)).not.toHaveProperty("view");
    const before = ofType(follower, "state").length;

    mountHost({ ...props, mapView: true });
    await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(before));
    expect(ofType(follower, "state").at(-1)).toMatchObject({ current: "section-0/1", view: "map" });

    // A slide change while on the map still says map.
    act(() => controller.next());
    await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.current).toBe("section-1/1"));
    expect(ofType(follower, "state").at(-1)?.view).toBe("map");

    const onMap = ofType(follower, "state").length;
    mountHost({ ...props, mapView: false });
    await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(onMap));
    expect(ofType(follower, "state").at(-1)?.current).toBe("section-1/1");
    expect(ofType(follower, "state").at(-1)).not.toHaveProperty("view");
  });

  test("a follower that joins while the presenter is on the map is told so in the state that answers its hello (decision 150)", async () => {
    const relay = new FakeRelay();
    const host = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
      mapView: true,
    });
    const late = peer(relay, await joinCreds(host, "follow"), "follower");
    await vi.waitFor(() => expect(ofType(late, "state").at(-1)?.view).toBe("map"));
  });

  describe("the map's current frame goes out in every state (decision 153)", () => {
    const mapProps = (relay: FakeRelay, controller: DeckController) => ({
      controller,
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
      mapView: true,
    });

    test("a frame change with no deck change sends a state that names the new frame, and every state carries it", async () => {
      // Walking the ### frames of one section moves the map and leaves the deck's
      // slide alone, so the deck's onChange never fires for it: the host must send.
      const relay = new FakeRelay();
      const controller = fakeController();
      const props = mapProps(relay, controller);
      const host = mountHost({ ...props, mapFrame: "section-0-one" });
      const follower = peer(relay, await joinCreds(host, "follow"), "follower");
      await vi.waitFor(() =>
        expect(ofType(follower, "state").at(-1)).toMatchObject({
          current: "section-0/1",
          view: "map",
          frame: "section-0-one",
        }),
      );
      await new Promise((r) => setTimeout(r, 800));
      const before = ofType(follower, "state").length;

      mountHost({ ...props, mapFrame: "section-0-two" });
      await vi.waitFor(() => expect(ofType(follower, "state").length).toBe(before + 1));
      await new Promise((r) => setTimeout(r, 100));
      expect(ofType(follower, "state").length, "one state for one change").toBe(before + 1);
      expect(ofType(follower, "state").at(-1)).toMatchObject({
        current: "section-0/1",
        view: "map",
        frame: "section-0-two",
      });
      expect(controller.next).not.toHaveBeenCalled();
      expect(controller.goTo).toHaveBeenCalledTimes(0);

      // A slide change on the map still names the frame.
      act(() => controller.next());
      await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.current).toBe("section-1/1"));
      expect(ofType(follower, "state").at(-1)?.frame).toBe("section-0-two");

      // A follower that joins late is told the frame in the state that answers its hello.
      const late = peer(relay, await joinCreds(host, "follow"), "follower");
      await vi.waitFor(() => expect(ofType(late, "state").at(-1)?.frame).toBe("section-0-two"));
    });

    test("a move that changes the slide and the frame sends one state, with the new frame", async () => {
      // The map reports its frame and then its section, and the deck moves in that same
      // task, before React has rendered the new frame. A state with the new slide and the
      // old frame would send every follower back to the frame the presenter just left.
      const relay = new FakeRelay();
      const controller = fakeController(3);
      let now: string | null = "section-0-two";
      const props = { ...mapProps(relay, controller), mapNow: () => ({ frame: now, title: null }) };
      const host = mountHost({ ...props, mapFrame: now });
      const follower = peer(relay, await joinCreds(host, "follow"), "follower");
      await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.frame).toBe(now));
      await new Promise((r) => setTimeout(r, 800));
      const before = ofType(follower, "state").length;

      act(() => {
        now = "section-1-one";
        controller.goTo("section-1/1");
      });
      mountHost({ ...props, mapFrame: now });
      await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.current).toBe("section-1/1"));
      await new Promise((r) => setTimeout(r, 300));
      expect(
        ofType(follower, "state")
          .slice(before)
          .map((state) => [state.current, state.frame]),
      ).toEqual([["section-1/1", "section-1-one"]]);

      // On to the next section's first frame, which a state leaves unnamed: the frame
      // just left must not come back in its place.
      act(() => {
        now = null;
        controller.goTo("section-2/1");
      });
      mountHost({ ...props, mapFrame: now });
      await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.current).toBe("section-2/1"));
      await new Promise((r) => setTimeout(r, 300));
      expect(
        ofType(follower, "state")
          .slice(before + 1)
          .map((state) => [state.current, state.frame]),
      ).toEqual([["section-2/1", undefined]]);
    });

    test("on the map the state's title is the current frame's, and the slide's where the frame has none or on the slides (decision 179)", async () => {
      // The phone prints `title`. Walking the ### frames of one section changes no slide,
      // so the slide's title would stand still while the presenter moves.
      const relay = new FakeRelay();
      const controller = fakeController(3);
      let now: { frame: string | null; title: string | null } = {
        frame: "section-0-one",
        title: "Retries in detail",
      };
      const props = { ...mapProps(relay, controller), mapNow: () => now };
      const host = mountHost({ ...props, mapFrame: now.frame });
      const remote = peer(relay, await joinCreds(host, "remote"), "remote");
      await vi.waitFor(() =>
        expect(ofType(remote, "state").at(-1)).toMatchObject({
          current: "section-0/1",
          index: 0,
          title: "Retries in detail",
        }),
      );
      now = { frame: "section-0-two", title: null };
      mountHost({ ...props, mapFrame: now.frame });
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.frame).toBe("section-0-two"));
      expect(ofType(remote, "state").at(-1)?.title, "a frame with no title").toBe("Title 0");
      now = { frame: "section-0-one", title: "Retries in detail" };
      mountHost({ ...props, mapView: false, mapFrame: null });
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)).not.toHaveProperty("view"));
      expect(ofType(remote, "state").at(-1)?.title, "on the slides").toBe("Title 0");
    });

    test("a report that keeps the frame and brings its title sends one state with that title (decisions 159 and 179)", async () => {
      // A reloaded presenter names the link's frame with no title until its map reports
      // (159). The report names the same frame, so only the title tells the phone anything.
      const relay = new FakeRelay();
      const controller = fakeController(3);
      let now: { frame: string | null; title: string | null } = {
        frame: "section-0-one",
        title: null,
      };
      const props = { ...mapProps(relay, controller), mapNow: () => now, mapFrame: now.frame };
      const host = mountHost(props);
      const remote = peer(relay, await joinCreds(host, "remote"), "remote");
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.frame).toBe("section-0-one"));
      expect(ofType(remote, "state").at(-1)?.title).toBe("Title 0");
      await new Promise((r) => setTimeout(r, 800));
      const before = ofType(remote, "state").length;

      now = { frame: "section-0-one", title: "Retries in detail" };
      mountHost(props);
      await vi.waitFor(() => expect(ofType(remote, "state").length).toBe(before + 1));
      await new Promise((r) => setTimeout(r, 100));
      expect(ofType(remote, "state").length, "one state for one report").toBe(before + 1);
      expect(ofType(remote, "state").at(-1)).toMatchObject({
        frame: "section-0-one",
        title: "Retries in detail",
      });
    });

    test("a report whose title the state already carries sends nothing (decision 179)", async () => {
      // Entering the map sends a state before the map reports, so its title is the slide's.
      // The map's first report, on the column's head, brings that same title: a state for
      // it would repeat the last one word for word.
      const relay = new FakeRelay();
      let now: { frame: string | null; title: string | null } = { frame: null, title: null };
      const props = { ...mapProps(relay, fakeController(3)), mapNow: () => now, mapFrame: null };
      const host = mountHost(props);
      const remote = peer(relay, await joinCreds(host, "remote"), "remote");
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.title).toBe("Title 0"));
      await new Promise((r) => setTimeout(r, 800));
      const before = ofType(remote, "state").length;

      now = { frame: null, title: "Title 0" };
      mountHost(props);
      await new Promise((r) => setTimeout(r, 300));
      expect(ofType(remote, "state").length, "no state for the same title").toBe(before);
    });

    test("a phone remote gets the frame too: the state is the same for every receiver", async () => {
      const relay = new FakeRelay();
      const host = mountHost({ ...mapProps(relay, fakeController()), mapFrame: "section-0-one" });
      const remote = peer(relay, await joinCreds(host, "remote"), "remote");
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.frame).toBe("section-0-one"));
    });

    test("no frame is sent on the slides, though the map last had one, and none before the map has reported one", async () => {
      const relay = new FakeRelay();
      const controller = fakeController();
      const props = mapProps(relay, controller);
      const host = mountHost({ ...props, mapFrame: null });
      const follower = peer(relay, await joinCreds(host, "follow"), "follower");
      await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.view).toBe("map"));
      expect(ofType(follower, "state").at(-1)).not.toHaveProperty("frame");
      await new Promise((r) => setTimeout(r, 800));

      mountHost({ ...props, mapFrame: "section-0-one" });
      await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.frame).toBe("section-0-one"));
      const onMap = ofType(follower, "state").length;

      // Back on the slides the app stops passing a frame, but even one left in
      // the prop must not travel: a state says map or it names no frame.
      mountHost({ ...props, mapView: false, mapFrame: "section-0-one" });
      await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(onMap));
      expect(ofType(follower, "state").at(-1)).not.toHaveProperty("view");
      expect(ofType(follower, "state").at(-1)).not.toHaveProperty("frame");
    });
  });

  test("tells followers to wait while the doc link is built, and only says 'too long' when there is none", async () => {
    // A presenter that just turned remote on sends state before its link is
    // ready; a follower shown "too long" then never loaded the real link.
    const relay = new FakeRelay();
    const props = { enabled: true, socketFactory: relay.factory, base: BASE };
    const controller = fakeController();
    const host = mountHost({ ...props, controller, docLink: undefined });
    const creds = await joinCreds(host, "follow");
    const follower = peer(relay, creds, "follower");
    await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(0));
    expect(ofType(follower, "state").at(-1)).toMatchObject({
      docLink: null,
      docLinkTooLong: false,
    });
    expect(host.current!.docLinkTooLong).toBe(false);

    mountHost({ ...props, controller, docLink: "https://docwalk.example/?src=x" });
    await vi.waitFor(() =>
      expect(ofType(follower, "state").at(-1)).toMatchObject({
        docLink: "https://docwalk.example/?src=x",
        docLinkTooLong: false,
      }),
    );
    const none = mountHost({ ...props, controller, docLink: null });
    await vi.waitFor(() =>
      expect(ofType(follower, "state").at(-1)).toMatchObject({
        docLink: null,
        docLinkTooLong: true,
      }),
    );
    await vi.waitFor(() => expect(none.current!.docLinkTooLong).toBe(true));
  });

  test("answers a press that moves nothing, so a remote can tell the presenter is there", async () => {
    const relay = new FakeRelay();
    const controller = fakeController(3);
    controller.goTo("section-2/1");
    // Like reveal.js on its last slide: Next changes nothing and reports nothing.
    controller.next.mockImplementation(() => {});
    const host = mountHost({
      controller,
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const creds = await joinCreds(host, "remote");
    const remote = peer(relay, creds, "remote");
    await vi.waitFor(() => expect(ofType(remote, "state").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    const before = ofType(remote, "state").length;
    await remote.conn.send({ type: "step", direction: 1 });
    await vi.waitFor(() => expect(ofType(remote, "state").length).toBe(before + 1));
    expect(ofType(remote, "state").at(-1)?.current).toBe("section-2/1");
  });

  describe("a step on the map goes to the map, not to the deck (decision 152)", () => {
    test("a step reaches the map's handler with its direction and turns no page of the hidden deck", async () => {
      // The pages of a deck nobody sees are not what the phone's Next is for on the map.
      const onMapStep = vi.fn<(direction: 1 | -1) => boolean>(() => true);
      const { remote, controller } = await onTheMap(onMapStep);
      await remote.conn.send({ type: "step", direction: 1 });
      await vi.waitFor(() => expect(onMapStep).toHaveBeenCalledTimes(1));
      await remote.conn.send({ type: "step", direction: -1 });
      await vi.waitFor(() => expect(onMapStep).toHaveBeenCalledTimes(2));
      expect(onMapStep.mock.calls).toEqual([[1], [-1]]);
      expect(controller.next).not.toHaveBeenCalled();
      expect(controller.prev).not.toHaveBeenCalled();
    });

    test("a step inside one column changes no slide and still gets a state, or the phone reports the presenter away", async () => {
      // Walking the ### frames of one section moves the map and leaves the deck's
      // address alone; a phone that hears nothing for 4 s shows "presenter away".
      const { remote } = await onTheMap(() => true);
      const before = ofType(remote, "state").length;
      await remote.conn.send({ type: "step", direction: 1 });
      await vi.waitFor(() => expect(ofType(remote, "state").length).toBe(before + 1));
      expect(ofType(remote, "state").at(-1)).toMatchObject({ current: "section-0/1", view: "map" });
    });

    test("a step that takes the deck to another section is answered by that move's state alone", async () => {
      // The map reports the new section, the app moves the deck, and the deck's
      // own change announces itself: a second state would say the same again.
      const controller = fakeController(3);
      const { remote } = await onTheMap(() => {
        controller.goTo("section-1/1");
        return true;
      }, controller);
      const before = ofType(remote, "state").length;
      await remote.conn.send({ type: "step", direction: 1 });
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.current).toBe("section-1/1"));
      await new Promise((r) => setTimeout(r, 100));
      expect(ofType(remote, "state").length).toBe(before + 1);
    });

    test("a goto still names a deck address on the map, and the map is told the section, the current one too", async () => {
      // The map follows a goto to that section's frame. A goto to the section the deck is
      // on changes no slide, so the deck's change cannot tell the map: the host does.
      const onMapStep = vi.fn<(direction: 1 | -1) => boolean>(() => true);
      const onMapGoTo = vi.fn<(sectionId: string) => void>();
      const { remote, controller } = await onTheMap(onMapStep, fakeController(3), onMapGoTo);
      await remote.conn.send({ type: "goto", address: "section-2/1" });
      await vi.waitFor(() => expect(controller.goTo).toHaveBeenCalledWith("section-2/1"));
      expect(onMapStep).not.toHaveBeenCalled();
      await remote.conn.send({ type: "goto", address: "section-2/1" });
      await vi.waitFor(() => expect(onMapGoTo.mock.calls).toEqual([["section-2"], ["section-2"]]));
      // An address the deck lacks moves nothing, so the map hears nothing.
      const before = ofType(remote, "state").length;
      await remote.conn.send({ type: "goto", address: "nowhere/1" });
      await vi.waitFor(() => expect(ofType(remote, "state").length).toBeGreaterThan(before));
      expect(onMapGoTo).toHaveBeenCalledTimes(2);
    });

    test("on the slides a step still turns pages, and the map's handler hears nothing", async () => {
      const relay = new FakeRelay();
      const onMapStep = vi.fn<(direction: 1 | -1) => boolean>(() => true);
      const controller = fakeController(3);
      const host = mountHost({
        controller,
        docLink: null,
        enabled: true,
        socketFactory: relay.factory,
        base: BASE,
        mapView: false,
        onMapStep,
      });
      const remote = peer(relay, await joinCreds(host, "remote"), "remote");
      await vi.waitFor(() => expect(ofType(remote, "state").length).toBeGreaterThan(0));
      await remote.conn.send({ type: "step", direction: 1 });
      await vi.waitFor(() => expect(controller.next).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.current).toBe("section-1/1"));
      expect(onMapStep).not.toHaveBeenCalled();
    });

    test("a step the map did not take (its chunk is not loaded, or it has no camera yet) turns the deck's page, so the press is not lost", async () => {
      // The handler answers false until the map can walk its route. Dropping the
      // press then would leave the phone with a presenter that does not move.
      const onMapStep = vi.fn<(direction: 1 | -1) => boolean>(() => false);
      const { remote, controller } = await onTheMap(onMapStep);
      await remote.conn.send({ type: "step", direction: 1 });
      await vi.waitFor(() => expect(controller.next).toHaveBeenCalledTimes(1));
      await remote.conn.send({ type: "step", direction: -1 });
      await vi.waitFor(() => expect(controller.prev).toHaveBeenCalledTimes(1));
      expect(onMapStep.mock.calls).toEqual([[1], [-1]]);
      await vi.waitFor(() => expect(ofType(remote, "state").at(-1)?.current).toBe("section-0/1"));
    });

    test("on the map with no handler (the map's chunk is not loaded yet) a step still turns the deck's pages", async () => {
      // Nothing to hand the step to: the deck keeps its old behaviour rather than dropping the press.
      const relay = new FakeRelay();
      const controller = fakeController(3);
      const host = mountHost({
        controller,
        docLink: null,
        enabled: true,
        socketFactory: relay.factory,
        base: BASE,
        mapView: true,
      });
      const remote = peer(relay, await joinCreds(host, "remote"), "remote");
      await vi.waitFor(() => expect(ofType(remote, "state").length).toBeGreaterThan(0));
      await remote.conn.send({ type: "step", direction: 1 });
      await vi.waitFor(() => expect(controller.next).toHaveBeenCalledTimes(1));
    });
  });

  test("a duplicated tab opens its own room: it must not join the stored one as a second presenter", async () => {
    // Duplicating a tab copies sessionStorage, room included. Two presenters
    // in one room would both obey every press and fight over the followers.
    const stored = await createPresenterCredentials();
    sessionStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify(stored));
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      void navigator.locks.request(
        `docwalk.remote-room:${stored.room}`,
        () =>
          new Promise<void>((r) => {
            release = r;
            resolve();
          }),
      );
    });
    await held; // The original tab holds the room.
    try {
      const relay = new FakeRelay();
      const host = mountHost({
        controller: fakeController(),
        docLink: null,
        enabled: true,
        socketFactory: relay.factory,
        base: BASE,
      });
      await vi.waitFor(() => expect(host.current!.status).toBe("open"));
      const room = (await joinCreds(host, "remote")).room;
      expect(room).not.toBe(stored.room);
      expect(relay.urls.some((u) => u.endsWith(stored.room))).toBe(false);
      expect(JSON.parse(sessionStorage.getItem(ROOM_STORAGE_KEY)!).room).toBe(room);
    } finally {
      release?.();
    }
  });

  test("keeps the room across a reload of the presenter tab, so joined phones stay valid", async () => {
    const relay = new FakeRelay();
    const first = mountHost({
      controller: null,
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const url = await vi.waitFor(() => first.current!.joinUrls!.remote);
    act(() => root?.unmount());
    root = null;
    const second = mountHost({
      controller: null,
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(second.current!.joinUrls?.remote).toBe(url));
    // The follow link too: its state key must survive, or joined followers stop trusting the presenter.
    expect(second.current!.joinUrls!.follow).toBe(first.current!.joinUrls!.follow);
  });

  test("shows no join link until the presenter's socket is open, so nobody reaches the relay first", async () => {
    // Review pass 3: the links showed while the dialog said "Connecting", and
    // an attendee who read the room id off the follow QR code could claim the
    // room's control seats with a made-up token before the presenter.
    // A relay that never answers: the presenter's socket stays "connecting".
    let asked = 0;
    const factory: SocketFactory = () => {
      asked += 1;
      return { send: () => {}, close: () => {} };
    };
    const host = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(asked).toBe(1));
    expect(host.current!.status).toBe("connecting");
    expect(host.current!.joinUrls).toBeNull();
    mount(h(JoinDialog, { isOpen: true, onOpenChange: () => {}, host: host.current! }));
    expect(document.querySelector(".docwalk-join-qr")).toBeNull();
    expect(document.querySelector('[data-testid="join-links-wait"]')?.textContent).toBe(
      "The links appear here once the room is open.",
    );
  });

  test("a room whose seat someone else took is left for a new one, with new keys and links", async () => {
    // A squatter who reached the relay first with a made-up seat token would
    // demote the presenter and its phones to follower seats; the presenter
    // moves instead of running degraded (decision 74).
    const stored = await createPresenterCredentials();
    sessionStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify(stored));
    const relay = new FakeRelay();
    relay.taken.add(`wss://docwalk.example/api/remote/${stored.room}`);
    const host = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    });
    const remote = await joinCreds(host, "remote");
    const follow = await joinCreds(host, "follow");
    expect(remote.room).not.toBe(stored.room);
    expect(remote.key).not.toBe(stored.key);
    expect(follow.view).not.toBe(stored.view);
    expect(follow.verify).not.toBe(stored.verify);
    expect(relay.urls.filter((u) => u.endsWith(stored.room))).toHaveLength(1);
    expect(JSON.parse(sessionStorage.getItem(ROOM_STORAGE_KEY)!).room).toBe(remote.room);
    expect(host.current!.status).toBe("open");
  });

  test("connects nothing while disabled (static mode or remote control off)", () => {
    const relay = new FakeRelay();
    const host = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: false,
      socketFactory: relay.factory,
      base: BASE,
    });
    expect(relay.urls).toHaveLength(0);
    expect(host.current!.status).toBe("closed");
    expect(sessionStorage.length).toBe(0);
  });
});

/** The presenter's reply to an agent's request. */
const agentReply = (p: Peer, request: string) =>
  vi.waitFor(() => {
    const reply = p.received.find((m) => "request" in m && m.request === request);
    if (!reply) throw new Error(`no answer to ${request}`);
    return reply;
  });

describe("presenter host and agents (decision 59)", () => {
  const DOC = "# Deck\n\n## One\n\nA.\n";

  async function mountAgentHost(props: Partial<HostProps> & { controller: DeckController | null }) {
    const relay = new FakeRelay();
    const result: { current: RemoteHost | null } = { current: null };
    const onAgentEdit = vi.fn<(markdown: string, name: string) => void>();
    const onAgentEditRefused = vi.fn<(name: string) => void>();
    let current: HostProps = {
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
      markdown: DOC,
      onAgentEdit,
      onAgentEditRefused,
      ...props,
    };
    const render = (next: Partial<HostProps>) => {
      current = { ...current, ...next };
      mount(h(HostProbe, { ...current, report: (r) => (result.current = r) }));
    };
    render({});
    // The agent joins an open room, as it does when started from the dialog's link.
    await vi.waitFor(() => expect(result.current!.status).toBe("open"));
    const creds = await joinCreds(result, "remote");
    const agent = peer(relay, creds, "agent");
    return { relay, host: result, agent, render, onAgentEdit, onAgentEditRefused };
  }

  test("an agent reads the document, and changes it only after the presenter allows agent edits", async () => {
    const { host, agent, onAgentEdit, onAgentEditRefused } = await mountAgentHost({
      controller: fakeController(),
    });
    await opened(agent);
    await vi.waitFor(() => expect(host.current!.participants.agents).toBe(1));

    await agent.conn.send({ type: "doc-get", request: "GetGetGetGet", from: agent.conn.id });
    expect(await agentReply(agent, "GetGetGetGet")).toMatchObject({ type: "doc", markdown: DOC });

    const write = (request: string) =>
      agent.conn.send({
        type: "doc-write",
        request,
        from: agent.conn.id,
        name: "claude-code",
        markdown: "# Changed\n",
        base: null,
      });
    await write("WriteOneWrit");
    expect(await agentReply(agent, "WriteOneWrit")).toMatchObject({
      ok: false,
      error: "edits-off",
    });
    expect(onAgentEditRefused).toHaveBeenCalledWith("claude-code");
    expect(onAgentEdit).not.toHaveBeenCalled();

    act(() => host.current!.setAllowAgentEdits(true));
    await write("WriteTwoWrit");
    expect(await agentReply(agent, "WriteTwoWrit")).toMatchObject({ ok: true });
    expect(onAgentEdit).toHaveBeenCalledWith("# Changed\n", "claude-code");
    await vi.waitFor(() => expect(host.current!.lastAgentEdit?.name).toBe("claude-code"));
  });

  test("a deck that was there before the room answers at once, not after the wait for a rebuild", async () => {
    // The presenter opens the room with the deck on screen. The host took that deck for one built
    // from an unknown text, so an agent's first list_slides took ten seconds.
    const { agent } = await mountAgentHost({ controller: fakeController(3) });
    await opened(agent);
    await agent.conn.send({ type: "slides-get", request: "SlidesSlides", from: agent.conn.id });
    const reply = await agentReply(agent, "SlidesSlides");
    expect(reply.type === "slides" && reply.slides).toHaveLength(3);
  });

  test("a read-only document refuses an agent's write even with agent edits on (decision 215)", async () => {
    const { host, agent, render, onAgentEdit, onAgentEditRefused } = await mountAgentHost({
      controller: fakeController(),
      readOnly: true,
    });
    await opened(agent);
    act(() => host.current!.setAllowAgentEdits(true));
    const write = (request: string) =>
      agent.conn.send({
        type: "doc-write",
        request,
        from: agent.conn.id,
        name: "claude-code",
        markdown: "# Changed\n",
        base: null,
      });
    await write("WriteOneWrit");
    expect(await agentReply(agent, "WriteOneWrit")).toMatchObject({
      ok: false,
      error: "edits-off",
    });
    expect(onAgentEditRefused).toHaveBeenCalledWith("claude-code");
    expect(onAgentEdit).not.toHaveBeenCalled();
    // The presenter opens one of the files: the switch counts again.
    render({ readOnly: false });
    await write("WriteTwoWrit");
    expect(await agentReply(agent, "WriteTwoWrit")).toMatchObject({ ok: true });
  });

  test("the slide list waits until the deck shows the agent's write, so the agent never reads the old deck", async () => {
    const before = fakeController(2);
    const { host, agent, render } = await mountAgentHost({ controller: before });
    await opened(agent);
    act(() => host.current!.setAllowAgentEdits(true));
    await agent.conn.send({
      type: "doc-write",
      request: "WriteWriteWr",
      from: agent.conn.id,
      name: "codex",
      markdown: "# Changed\n",
      base: null,
    });
    await agentReply(agent, "WriteWriteWr");
    // App passes the new text before the deck has rebuilt from it.
    render({ markdown: "# Changed\n" });
    await agent.conn.send({ type: "slides-get", request: "SlidesSlides", from: agent.conn.id });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(agent.received.some((m) => m.type === "slides")).toBe(false);

    render({ controller: fakeController(5) });
    const reply = await agentReply(agent, "SlidesSlides");
    expect(reply.type === "slides" && reply.slides).toHaveLength(5);
  });

  /** The comments kept under `key`, with one whose text names it; `document` counts what was opened. */
  const commentsOf = (key: string | null, document = 1): AgentComments => ({
    key,
    document,
    index: { headings: [], bySlug: new Map(), diagrams: [] },
    list: () => [{ place: { heading: "one" }, orphaned: false, text: `About ${key}` }],
    propose: () => null,
  });
  /** An agent of its own in the room: its keys, its questions, and what it does with the answers. */
  async function joinAgent(relay: FakeRelay, host: { current: RemoteHost | null }) {
    const creds = await joinCreds(host, "remote");
    const self = peer(relay, creds, "agent");
    await opened(self);
    const keys = await createConsentKeys();
    /** Asks where the question stands; the code and the keys come from the answer. */
    const ask = async (name = "codex", key = keys.publicKey) => {
      const request = randomId();
      await self.conn.send({ type: "consent-ask", request, from: self.conn.id, name, key });
      const reply = await agentReply(self, request);
      if (reply.type !== "consent") return { reply, code: "", channel: null };
      const terms = { ...reply, room: creds.room };
      const { code, channel } = await deriveConsent(terms, "agent", keys.privateKey);
      self.conn.listen(channel);
      return { reply, code, channel };
    };
    const read = async (channel: PrivateChannel) => {
      const request = randomId();
      await self.conn.send({ type: "comments-get", request, from: self.conn.id }, channel);
      return agentReply(self, request);
    };
    return { ...self, creds, ask, read };
  }
  /** Asks until the presenter's side lists the question, then answers it. */
  const answerFor = (host: { current: RemoteHost | null }, code: string, allow: boolean) =>
    act(() => {
      const question = host.current!.consents.find((c) => c.code === code)!;
      host.current!.answerConsent(question.id, allow ? "allowed" : "refused");
    });
  const about = (key: string) => ({ type: "comments", comments: [{ text: `About ${key}` }] });
  const off = { type: "result", ok: false, error: "comments-off" };

  test("each agent asks for itself, and only the one the presenter allows can read the comments (decision 212)", async () => {
    // Every holder of the phone remote link can ask, under any name. The code is what tells
    // the presenter's own agent from the others.
    const { relay, host } = await mountAgentHost({
      controller: fakeController(),
      agentComments: commentsOf("ledger"),
    });
    act(() => host.current!.setAllowAgentEdits(true));
    const mine = await joinAgent(relay, host);
    const stranger = await joinAgent(relay, host);
    const listener = peer(relay, mine.creds, "remote");
    const follower = peer(relay, await joinCreds(host, "follow"), "follower");
    for (const p of [listener, follower]) await opened(p);

    const first = await mine.ask("claude-code");
    const second = await stranger.ask("claude-code");
    expect(first.reply).toMatchObject({ state: "waiting" });
    expect(second.code).not.toBe(first.code);
    expect(host.current!.consents.map(({ name, code, state }) => [name, code, state])).toEqual([
      ["claude-code", first.code, "waiting"],
      ["claude-code", second.code, "waiting"],
    ]);
    // Nobody has a yes, whatever they do with their keys.
    expect(await mine.read(first.channel!)).toMatchObject(off);

    answerFor(host, first.code, true);
    answerFor(host, second.code, false);
    expect((await mine.ask("claude-code")).reply).toMatchObject({ state: "allowed" });
    expect((await stranger.ask("claude-code")).reply).toMatchObject({ state: "refused" });
    expect(await mine.read(first.channel!)).toMatchObject(about("ledger"));
    expect(await stranger.read(second.channel!)).toMatchObject(off);

    // Neither key of the room opens the frames, so a listener with changed code reads nothing.
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const p of [listener, follower, stranger]) expect(ofType(p, "comments")).toEqual([]);
    const control = await importKey(mine.creds.key!);
    const view = await importKey((await joinCreds(host, "follow")).view!);
    for (const key of [control, view]) {
      for (const frame of relay.wire) {
        const sealed = await decrypt(key, JSON.parse(frame));
        expect(JSON.stringify(sealed)).not.toContain("About ledger");
        expect(sealed?.message.type).not.toBe("comments-get");
      }
    }
  });

  test("a yes holds for the opened document until the presenter takes it back (decision 212)", async () => {
    // Comments of an opened file are kept by its name, and those of a `?src=` URL without its
    // query, so two documents can share a key. A yes for one must not open the other's.
    const { relay, host, render } = await mountAgentHost({
      controller: fakeController(),
      agentComments: commentsOf("file:README.md", 1),
    });
    const agent = await joinAgent(relay, host);
    const first = await agent.ask();
    answerFor(host, first.code, true);
    expect(await agent.read(first.channel!)).toMatchObject(about("file:README.md"));

    render({ agentComments: commentsOf("file:README.md", 2) });
    expect(host.current!.consents).toEqual([]);
    expect(await agent.read(first.channel!)).toMatchObject(off);
    // The same agent asks again, with a new code: the old one says nothing about this document.
    const second = await agent.ask();
    expect(second.reply).toMatchObject({ state: "waiting" });
    expect(second.code).not.toBe(first.code);
    answerFor(host, second.code, true);
    expect(await agent.read(second.channel!)).toMatchObject({ type: "comments" });

    answerFor(host, second.code, false);
    expect((await agent.ask()).reply).toMatchObject({ state: "refused" });
    expect(await agent.read(second.channel!)).toMatchObject(off);
    // While a document's comments load there is nothing to ask about.
    render({ agentComments: commentsOf(null, 3) });
    expect((await agent.ask()).reply).toMatchObject({ ok: false, error: "no-document" });
  });

  test("a yes ends with the room: in the next one nobody is listed and the old keys open nothing (decision 212)", async () => {
    const { relay, host } = await mountAgentHost({
      controller: fakeController(),
      agentComments: commentsOf("ledger"),
    });
    const agent = await joinAgent(relay, host);
    const first = await agent.ask();
    answerFor(host, first.code, true);
    expect(host.current!.consents).toHaveLength(1);

    // Someone else's key takes the seats: the presenter moves to a new room (decision 74).
    relay.taken.add(relay.urls[0]!);
    relay.drop(0);
    await vi.waitFor(
      async () => expect((await joinCreds(host, "remote")).room).not.toBe(agent.creds.room),
      { timeout: 5000 },
    );
    expect(host.current!.consents).toEqual([]);
    const next = await joinAgent(relay, host);
    next.conn.listen(first.channel!);
    await next.conn.send(
      { type: "comments-get", request: "OldKeysOldKe", from: next.conn.id },
      first.channel!,
    );
    expect((await next.ask()).reply).toMatchObject({ state: "waiting" });
    expect(next.received.some((m) => "request" in m && m.request === "OldKeysOldKe")).toBe(false);
  });

  test("at most three questions wait, a repeated one waits once, and twenty agents may ask in all (decision 212)", async () => {
    // Each question is one chance in a million to show another agent's code, and one more
    // thing on the presenter's screen: a sender in a loop gets neither for free.
    const { relay, host } = await mountAgentHost({
      controller: fakeController(),
      agentComments: commentsOf("ledger"),
    });
    const agent = await joinAgent(relay, host);
    const key = async () => (await createConsentKeys()).publicKey;
    const same = await agent.ask();
    expect((await agent.ask()).code).toBe(same.code);
    for (let i = 0; i < MAX_WAITING - 1; i++) await agent.ask("loop", await key());
    expect((await agent.ask("loop", await key())).reply).toMatchObject({
      error: "questions-waiting",
    });
    expect(host.current!.consents).toHaveLength(MAX_WAITING);
    expect((await agent.ask()).reply).toMatchObject({ state: "waiting" });
    for (let i = 0; i < MAX_ASKED + 5; i++) {
      for (const c of host.current!.consents) {
        if (c.state === "waiting") act(() => host.current!.answerConsent(c.id, "refused"));
      }
      await agent.ask("loop", await key());
    }
    expect(host.current!.consents).toHaveLength(MAX_ASKED);
  });
});

/** A state with an attacker's document link, as a forging follower would send it. */
const forgedState = (current: string): RemoteMessage => ({
  type: "state",
  current,
  index: 0,
  total: 1,
  title: "Forged",
  docLink: "https://docwalk.example/app/#doc=forged",
  docLinkTooLong: false,
  level: "auto",
});

const presenterState = (current: string): RemoteMessage => ({
  type: "state",
  current,
  index: 0,
  total: 1,
  title: "Real",
  docLink: "https://docwalk.example/app/?src=real",
  docLinkTooLong: false,
  level: "auto",
});

describe("follower", () => {
  test("says hello and goes to each slide the presenter announces", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const controller = fakeController();
    const { result } = mountFollower({
      creds,
      controller,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() =>
      expect(ofType(presenter, "hello")).toEqual([expect.objectContaining({ role: "follower" })]),
    );
    await presenter.conn.send({
      type: "state",
      current: "section-4/1",
      index: 4,
      total: 10,
      title: "Title 4",
      docLink: null,
      docLinkTooLong: false,
      level: "auto",
    });
    await vi.waitFor(() => expect(controller.goTo).toHaveBeenLastCalledWith("section-4/1"));
    await presenter.conn.send({
      type: "state",
      current: "section-5/1",
      index: 5,
      total: 10,
      title: "Title 5",
      docLink: null,
      docLinkTooLong: false,
      level: "auto",
    });
    await vi.waitFor(() => expect(controller.goTo).toHaveBeenLastCalledWith("section-5/1"));
    expect(result.current!.status).toBe("open");
  });

  test("tells onSlide the address of every signed state, so a board for another page can be dropped (decision 110)", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const onSlide = vi.fn<(address: string) => void>();
    mountFollower({
      creds,
      controller: fakeController(),
      socketFactory: relay.factory,
      base: BASE,
      onSlide,
    });
    await vi.waitFor(() => expect(ofType(presenter, "hello")).toHaveLength(1));
    await presenter.conn.send(presenterState("section-2/1"));
    await presenter.conn.send(presenterState("section-3/1"));
    await vi.waitFor(() => expect(onSlide).toHaveBeenCalledTimes(2));
    expect(onSlide.mock.calls).toEqual([["section-2/1"], ["section-3/1"]]);
  });

  test("catches up once its deck is ready, since state can arrive before the document loads", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const { result, rerender } = mountFollower({
      creds,
      controller: null,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(ofType(presenter, "hello")).toHaveLength(1));
    await presenter.conn.send({
      type: "state",
      current: "section-3/1",
      index: 3,
      total: 10,
      title: "T",
      docLink: "https://docwalk.example/?src=a",
      docLinkTooLong: false,
      level: "auto",
    });
    await vi.waitFor(() =>
      expect(result.current!.state?.docLink).toBe("https://docwalk.example/?src=a"),
    );
    const controller = fakeController();
    rerender({ creds, controller, socketFactory: relay.factory, base: BASE });
    expect(controller.goTo).toHaveBeenCalledWith("section-3/1");
  });

  test("on a screen that paginates a section into fewer pages, shows that section's last page", async () => {
    // Pagination is measured per viewport (decision 21): the presenter's
    // "intro/3" may not exist on a smaller follower screen, and staying on the
    // previous slide would silently show the audience the wrong content.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const controller = fakeController(0, [
      ["intro", 1],
      ["intro", 2],
      ["retries", 1],
    ]);
    mountFollower({ creds, controller, socketFactory: relay.factory, base: BASE });
    await vi.waitFor(() => expect(ofType(presenter, "hello")).toHaveLength(1));
    await presenter.conn.send({
      type: "state",
      current: "intro/3",
      index: 2,
      total: 6,
      title: "Intro",
      docLink: null,
      docLinkTooLong: false,
      level: "auto",
    });
    await vi.waitFor(() => expect(controller.goTo).toHaveBeenLastCalledWith("intro/2"));
    expect(controller.current()?.address).toBe("intro/2");
  });

  test("ignores a doc link to another site: a key holder must not steer followers off docwalk", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const { result } = mountFollower({
      creds,
      controller: null,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(ofType(presenter, "hello")).toHaveLength(1));
    await presenter.conn.send({
      type: "state",
      current: "a/1",
      index: 0,
      total: 1,
      title: "A",
      docLink: "https://phish.example/?src=a",
      docLinkTooLong: false,
      level: "auto",
    });
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("a/1"));
    expect(result.current!.state?.docLink).toBeNull();
    // Dropped, not pending: the follower says it has no document instead of waiting forever.
    expect(result.current!.state?.docLinkTooLong).toBe(true);
  });

  test("a state another follower forged is dropped: only the presenter's signature counts", async () => {
    // Review pass 3: every follower holds the view key, so before state was
    // signed one attendee could seal {docLink: "#doc=<their markdown>"} and
    // every other follower's screen loaded it as the presenter's document.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const { sign: _sign, ...followLink } = creds;
    const forger = peer(relay, { ...followLink, key: null }, "follower");
    // The forger even holds a signing key of its own; it is not the room's.
    const own = await createPresenterCredentials();
    const forgerWithKey = peer(
      relay,
      { room: creds.room, key: own.key, view: creds.view, sign: own.sign },
      "presenter",
    );
    const { result } = mountFollower({
      creds: { ...followLink, key: null },
      controller: null,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(ofType(presenter, "hello").length).toBeGreaterThan(0));
    await opened(forger);
    await forger.conn.send(forgedState("forged/1"));
    await forgerWithKey.conn.send(forgedState("forged/2"));
    await presenter.conn.send({
      type: "state",
      current: "real/1",
      index: 0,
      total: 1,
      title: "Real",
      docLink: "https://docwalk.example/app/?src=real",
      docLinkTooLong: false,
      level: "auto",
    });
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("real/1"));
    await forger.conn.send(forgedState("forged/3"));
    await new Promise((r) => setTimeout(r, 100));
    expect(result.current!.state).toMatchObject({
      current: "real/1",
      docLink: "https://docwalk.example/app/?src=real",
    });
  });

  test("an unsigned frame under the presenter's sender id cannot freeze followers on a slide", async () => {
    // Security review before the first public release: followers recorded a
    // view-key frame's counter before checking that it was signed state. Any
    // follower could seal a hello with the presenter's sender id and the
    // largest counter, and every other follower then dropped the presenter's
    // real states as replays until the presenter reconnected.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const { sign: _sign, ...followLink } = creds;
    const { result } = mountFollower({
      creds: { ...followLink, key: null },
      controller: null,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(ofType(presenter, "hello").length).toBeGreaterThan(0));
    await presenter.conn.send(presenterState("real/1"));
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("real/1"));

    // What a follower can do with the view key alone: read the presenter's
    // sender id off a state frame and seal anything under it, unsigned.
    const viewKey = await importKey(creds.view!);
    let presenterSender: string | null = null;
    for (const frame of relay.wire) {
      const sealed = await decrypt(viewKey, JSON.parse(frame));
      if (sealed?.message.type === "state") presenterSender = sealed.sender;
    }
    expect(presenterSender).not.toBeNull();
    const poison = await encrypt(
      viewKey,
      { type: "hello", role: "follower", id: "AAAAAAAAAAAA" },
      { sender: presenterSender!, counter: Number.MAX_SAFE_INTEGER },
    );
    relay.replay(JSON.stringify(poison));
    await new Promise((r) => setTimeout(r, 50));

    await presenter.conn.send(presenterState("real/2"));
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("real/2"));
  });

  test("exposes the presenter's view from its latest signed state, and an old-shape state returns it to slides (decision 150)", async () => {
    // The follow screen renders the map from `state.view`; a state without the
    // field (a presenter that left the map, or a page built before 150) means slides.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const { sign: _sign, ...followLink } = creds;
    const { result } = mountFollower({
      creds: { ...followLink, key: null },
      controller: fakeController(),
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(ofType(presenter, "hello").length).toBeGreaterThan(0));
    await presenter.conn.send({ ...presenterState("section-2/1"), view: "map" } as RemoteMessage);
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("section-2/1"));
    expect(result.current!.state?.view).toBe("map");

    await presenter.conn.send(presenterState("section-3/1"));
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("section-3/1"));
    expect(result.current!.state?.view).toBeUndefined();
  });

  test("a follower cannot put another follower on the map: an unsigned state that says map is dropped (decision 150)", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const { sign: _sign, ...followLink } = creds;
    const forger = peer(relay, { ...followLink, key: null }, "follower");
    const { result } = mountFollower({
      creds: { ...followLink, key: null },
      controller: null,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(ofType(presenter, "hello").length).toBeGreaterThan(0));
    await opened(forger);
    await presenter.conn.send(presenterState("real/1"));
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("real/1"));
    await forger.conn.send({ ...presenterState("real/1"), view: "map" } as RemoteMessage);
    await new Promise((r) => setTimeout(r, 100));
    expect(result.current!.state?.view).toBeUndefined();
  });

  test("a follow link without the state key connects nothing: such a follower could trust no state", () => {
    const relay = new FakeRelay();
    const { room, view } = createRoomCredentials();
    const { result } = mountFollower({
      creds: { room, key: null, view },
      controller: null,
      socketFactory: relay.factory,
      base: BASE,
    });
    expect(result.current!.status).toBe("closed");
    expect(relay.urls).toHaveLength(0);
  });

  test("names the document to load: each new link, none while the link is built, a notice when there is none", () => {
    const state: FollowState = {
      current: "a/1",
      index: 0,
      total: 1,
      title: "A",
      docLink: null,
      docLinkTooLong: false,
      level: "auto",
    };
    expect(followedDocument(state)).toBeNull();
    expect(followedDocument({ ...state, docLink: "https://docwalk.example/#doc=x" })).toBe(
      "https://docwalk.example/#doc=x",
    );
    expect(followedDocument({ ...state, docLinkTooLong: true })).toBe(NO_DOC_LINK);
  });
});

/** A room with a minimal presenter that answers the first hello with state, like useRemoteHost. */
async function setupRemoteView() {
  const relay = new FakeRelay();
  // Presenter credentials: the countdown counts only with the presenter's signature (decision 117).
  const creds = await createPresenterCredentials();
  const presenter = peer(relay, creds, "presenter");
  await opened(presenter);
  // A minimal presenter: answer every hello with state, like useRemoteHost.
  const answer = setInterval(() => {
    if (ofType(presenter, "hello").length > 0) {
      clearInterval(answer);
      void presenter.conn.send({
        type: "state",
        current: "retries/1",
        index: 2,
        total: 10,
        title: "Retries",
        docLink: null,
        docLinkTooLong: false,
        level: "auto",
      });
    }
  }, 5);
  mount(h(RemoteView, { creds, socketFactory: relay.factory, base: BASE }));
  await vi.waitFor(() => expect(document.querySelector("h1")?.textContent).toBe("Retries"));
  return presenter;
}

const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(name))!;

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;

const status = () => document.querySelector('[role="status"]')?.textContent;

describe("phone remote view", () => {
  test("shows the slide title, position and connection without loading the document", async () => {
    await setupRemoteView();
    expect(document.body.textContent).toContain("3 / 10");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Connected");
  });

  test("announces the slide position in words, so a screen reader confirms each press", async () => {
    await setupRemoteView();
    const count = document.querySelector<HTMLElement>(".docwalk-remote-count")!;
    expect(count.getAttribute("aria-live")).toBe("polite");
    // The visual "3 / 10" is hidden from assistive tech; the words are not drawn.
    expect(count.querySelector('[aria-hidden="true"]')?.textContent).toBe("3 / 10");
    const words = count.querySelector<HTMLElement>(".docwalk-remote-sr")!;
    expect(words.textContent).toBe("Slide 3 of 10");
    expect(words.getBoundingClientRect().width).toBeLessThanOrEqual(1);
  });

  test("Previous and Next are big thumb targets that send step messages", async () => {
    const presenter = await setupRemoteView();
    for (const name of ["Previous", "Next"]) {
      const box = button(name).getBoundingClientRect();
      expect(box.height).toBeGreaterThanOrEqual(52);
    }
    await userEvent.click(button("Next"));
    await vi.waitFor(() => expect(ofType(presenter, "step").map((m) => m.direction)).toEqual([1]));
    await userEvent.click(button("Previous"));
    await vi.waitFor(() =>
      expect(ofType(presenter, "step").map((m) => m.direction)).toEqual([1, -1]),
    );
  });

  test("the laser pad maps a touch to slide coordinates and hides the laser on release", async () => {
    const presenter = await setupRemoteView();
    const pad = document.querySelector<HTMLElement>(".docwalk-remote-pad")!;
    const box = pad.getBoundingClientRect();
    const at = (type: string, fx: number, fy: number) =>
      act(() => {
        pad.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            clientX: box.left + box.width * fx,
            clientY: box.top + box.height * fy,
          }),
        );
      });
    at("pointerdown", 0.25, 0.5);
    await vi.waitFor(() => expect(ofType(presenter, "laser")).toHaveLength(1));
    const first = ofType(presenter, "laser")[0]!;
    expect(first.x).toBeCloseTo(0.25, 2);
    expect(first.y).toBeCloseTo(0.5, 2);
    at("pointerup", 0.25, 0.5);
    await vi.waitFor(() => expect(ofType(presenter, "laser-off")).toHaveLength(1));
  });

  test(
    "when the presenter stops answering, the remote says so and stops offering presses that go nowhere",
    { timeout: PRESENTER_REPLY_MS + 5000 },
    async () => {
      // The relay reports no departures: after the presenter's tab closed, the
      // phone showed "Connected" and silently dropped every press.
      const presenter = await setupRemoteView();
      await userEvent.click(button("Next"));
      await vi.waitFor(() => expect(status()).toBe(PRESENTER_AWAY()), {
        timeout: PRESENTER_REPLY_MS + 2000,
      });
      expect(button("Next").disabled).toBe(true);
      expect(document.querySelector("h1")?.textContent).toBe("Waiting for the presenter…");

      // The presenter is back: its state brings the controls back.
      await presenter.conn.send({
        type: "state",
        current: "retries/1",
        index: 2,
        total: 10,
        title: "Retries",
        docLink: null,
        docLinkTooLong: false,
        level: "auto",
      });
      await vi.waitFor(() => expect(status()).toBe("Connected"));
      expect(button("Next").disabled).toBe(false);
    },
  );

  test("an incomplete link says so instead of spinning forever", () => {
    mount(h(RemoteView, { creds: null }));
    expect(document.querySelector("h1")?.textContent).toBe("This remote link is incomplete");
  });

  test("a follow link opened as a remote says the link is incomplete: it has no control key", () => {
    const { room, view } = createRoomCredentials();
    mount(h(RemoteView, { creds: { room, key: null, view } }));
    expect(document.querySelector("h1")?.textContent).toBe("This remote link is incomplete");
  });
});

const COUNTDOWN_MIN = 60_000;
const PAUSED_COUNTDOWN: Countdown = {
  targetMs: 20 * COUNTDOWN_MIN,
  spentMs: 5 * COUNTDOWN_MIN,
  startedAt: null,
};
const countdownsOf = (p: Peer) => ofType(p, "countdown");
const settle = () => new Promise((r) => setTimeout(r, 300));

/**
 * A phone that has joined and been answered, for tests that count what it receives from
 * then on. A join costs two hellos (decision 111): one on open, and one again after the
 * first state, which the presenter answers at the end of its window (103). Each answer is
 * the state, then the countdown. A fixed pause after the first state let the second answer
 * land after the count began, and the test then took it for a message of its own.
 */
async function answeredPhone(relay: FakeRelay, creds: RoomCredentials) {
  // The presenter also announces itself when its socket opens. A phone that joined before
  // that announce went out would get it as a third answer, so it joins after.
  const key = await importKey(creds.key!);
  await vi.waitFor(async () => {
    for (const frame of relay.wire) {
      if ((await decrypt(key, JSON.parse(frame)))?.message.type === "countdown") return;
    }
    throw new Error("the presenter's countdown is not on the wire yet");
  });
  const phone = peer(relay, creds, "remote");
  await vi.waitFor(() => {
    expect(ofType(phone, "state")).toHaveLength(2);
    expect(countdownsOf(phone)).toHaveLength(2);
  });
  return phone;
}

async function hostWithCountdown(countdown?: Countdown | null) {
  const relay = new FakeRelay();
  const props: HostProps = {
    controller: fakeController(),
    docLink: null,
    enabled: true,
    socketFactory: relay.factory,
    base: BASE,
    ...(countdown === undefined ? {} : { countdown }),
  };
  const host = mountHost(props);
  const change = (next: Countdown | null) =>
    mount(h(HostProbe, { ...props, countdown: next, report: (r) => (host.current = r) }));
  return {
    relay,
    host,
    change,
    remote: await joinCreds(host, "remote"),
    follow: await joinCreds(host, "follow"),
  };
}

// The minimal presenter of setupRemoteView sends the state; these send the countdown.
const sendCountdown = (
  presenter: Peer,
  next: { targetMs: number; spentMs: number; running: boolean } | null,
) => presenter.conn.send({ type: "countdown", countdown: next });
const clockEl = () => document.querySelector<HTMLElement>(".docwalk-remote-clock");
const timerEl = () => document.querySelector<HTMLElement>('[role="timer"]');

describe("the countdown on the phone remote (decision 112)", () => {
  const MIN = COUNTDOWN_MIN;
  const PAUSED = PAUSED_COUNTDOWN;
  const SLOW = { timeout: 4000 };

  test("the host sends the countdown to a phone and never to a follower", async () => {
    const { relay, remote, follow } = await hostWithCountdown(PAUSED);
    const phone = peer(relay, remote, "remote");
    const follower = peer(relay, follow, "follower");
    await vi.waitFor(() => expect(countdownsOf(phone).length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(0));
    await settle();
    // Durations, not instants: the phone's clock is not the laptop's.
    expect(countdownsOf(phone).at(-1)).toEqual({
      type: "countdown",
      countdown: { targetMs: 20 * MIN, spentMs: 5 * MIN, running: false },
    });
    expect(countdownsOf(follower)).toEqual([]);
    // Nor can a follower read it off the wire: the view key opens the states and nothing else.
    const viewKey = await importKey(follow.view!);
    const readable: string[] = [];
    for (const frame of relay.wire) {
      const sealed = await decrypt(viewKey, JSON.parse(frame));
      if (sealed) readable.push(sealed.message.type);
    }
    expect(readable).toContain("state");
    expect(readable).not.toContain("countdown");
  });

  test("a phone's hello gets the state and then the countdown", async () => {
    const { relay, remote } = await hostWithCountdown(PAUSED);
    const phone = peer(relay, remote, "remote");
    await vi.waitFor(() => expect(countdownsOf(phone).length).toBeGreaterThan(0));
    const order = phone.received
      .map((m) => m.type)
      .filter((type) => type === "state" || type === "countdown");
    expect(order.slice(0, 2)).toEqual(["state", "countdown"]);
  });

  test("a change goes out at once: start, pause, resume and Reset", async () => {
    const { relay, remote, change } = await hostWithCountdown(null);
    const phone = await answeredPhone(relay, remote);
    // Both hellos were answered with "none", which is what the phone should hold; count from here.
    expect(countdownsOf(phone).every((m) => m.countdown === null)).toBe(true);
    const base = countdownsOf(phone).length;

    const startedAt = Date.now() - 1000;
    change({ targetMs: 20 * MIN, spentMs: 5 * MIN, startedAt });
    await vi.waitFor(() => expect(countdownsOf(phone)).toHaveLength(base + 1));
    const running = countdownsOf(phone)[base]!.countdown!;
    expect(running.running).toBe(true);
    // The time spent so far travels, not the instant it started.
    expect(running.spentMs).toBeGreaterThanOrEqual(5 * MIN + 1000);
    expect(running.spentMs).toBeLessThan(5 * MIN + 5000);
    expect(Object.keys(running).toSorted()).toEqual(["running", "spentMs", "targetMs"]);

    change(PAUSED);
    await vi.waitFor(() => expect(countdownsOf(phone)).toHaveLength(base + 2));
    expect(countdownsOf(phone)[base + 1]!.countdown).toEqual({
      targetMs: 20 * MIN,
      spentMs: 5 * MIN,
      running: false,
    });

    change(null);
    await vi.waitFor(() => expect(countdownsOf(phone)).toHaveLength(base + 3));
    expect(countdownsOf(phone)[base + 2]).toEqual({ type: "countdown", countdown: null });

    // The same values in a new object say nothing new.
    change(null);
    change({ ...PAUSED });
    change({ ...PAUSED });
    await vi.waitFor(() => expect(countdownsOf(phone)).toHaveLength(base + 4));
    await settle();
    expect(countdownsOf(phone)).toHaveLength(base + 4);
  });

  test("a host with no countdown tells each phone so at its hello", async () => {
    const { relay, remote } = await hostWithCountdown();
    const phone = peer(relay, remote, "remote");
    await vi.waitFor(() => expect(countdownsOf(phone).length).toBeGreaterThan(0));
    await settle();
    expect(countdownsOf(phone).every((m) => m.countdown === null)).toBe(true);
  });

  test("a phone that missed the end of the countdown while its socket was down is told at its next hello", async () => {
    const { relay, remote, change } = await hostWithCountdown(PAUSED);
    const phone = peer(relay, remote, "remote");
    await vi.waitFor(() => expect(countdownsOf(phone).length).toBeGreaterThan(0));
    expect(countdownsOf(phone).at(-1)?.countdown).not.toBeNull();
    await settle();
    // Sockets in order: the presenter's, then the phone's.
    relay.drop(1);
    change(null);
    await vi.waitFor(() => expect(phone.statuses).toContain("reconnecting"));
    await vi.waitFor(() => expect(phone.statuses.at(-1)).toBe("open"), SLOW);
    await vi.waitFor(() => expect(countdownsOf(phone).at(-1)?.countdown).toBeNull(), SLOW);
  });

  test("a presenter tab that reloads with no countdown tells the phones that stayed connected", async () => {
    const relay = new FakeRelay();
    const first = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
      countdown: PAUSED,
    });
    const phone = peer(relay, await joinCreds(first, "remote"), "remote");
    await vi.waitFor(() => expect(countdownsOf(phone).length).toBeGreaterThan(0));
    expect(countdownsOf(phone).at(-1)?.countdown).not.toBeNull();
    // The reload loses the countdown: the new host is built with none (a reloaded tab has not
    // asked for the presenter window again).
    act(() => root?.unmount());
    root = null;
    mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
      countdown: null,
    });
    await vi.waitFor(() => expect(countdownsOf(phone).at(-1)?.countdown).toBeNull(), SLOW);
  });

  test("when the socket reopens the phone gets the state and the countdown again", async () => {
    const { relay, remote } = await hostWithCountdown(PAUSED);
    const phone = peer(relay, remote, "remote");
    await vi.waitFor(() => expect(countdownsOf(phone).length).toBeGreaterThan(0));
    await settle();
    const before = countdownsOf(phone).length;
    relay.drop(0);
    await vi.waitFor(() => expect(countdownsOf(phone).length).toBeGreaterThan(before), SLOW);
  });

  test("a countdown that someone else sends changes nothing on the host", async () => {
    const { relay, remote, host } = await hostWithCountdown(PAUSED);
    const phone = await answeredPhone(relay, remote);
    const before = ofType(phone, "state").length;
    await phone.conn.send({
      type: "countdown",
      countdown: { targetMs: MIN, spentMs: 0, running: true },
    });
    await settle();
    expect(host.current!.status).toBe("open");
    expect(ofType(phone, "state").length).toBe(before);
  });

  test("a phone takes only the countdown the presenter signed, so another key holder cannot set its clock (decision 117)", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    await opened(presenter);
    const link = parseJoinFragment(new URL(formatJoinUrl(BASE, "remote", creds)).hash)!;
    const phone = peer(relay, link, "remote");
    const forger = peer(relay, link, "remote");
    await Promise.all([opened(phone), opened(forger)]);

    await sendCountdown(forger, { targetMs: MIN, spentMs: 0, running: true });
    await settle();
    expect(countdownsOf(phone)).toEqual([]);

    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 5 * MIN, running: false });
    await vi.waitFor(() => expect(countdownsOf(phone)).toHaveLength(1));
    expect(countdownsOf(forger)).toHaveLength(1);
  });

  test("a remote link without the state key shows no countdown, since it cannot check one", async () => {
    // A link made before decision 117 carries no `p=`.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    await opened(presenter);
    const phone = peer(
      relay,
      { room: creds.room, key: creds.key, view: null, verify: null },
      "remote",
    );
    await opened(phone);
    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 5 * MIN, running: false });
    await sendCountdown(presenter, null);
    await settle();
    expect(countdownsOf(phone)).toEqual([]);
  });

  test("RemoteView shows the time left and the verdict in words", async () => {
    // Slide 3 of 10 is 25% of the talk.
    const presenter = await setupRemoteView();
    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 5 * MIN, running: false });
    await vi.waitFor(() => expect(timerEl()?.textContent).toBe("15:00"));
    expect(clockEl()!.textContent).toContain("Time left");
    expect(clockEl()!.textContent).toContain("On pace");
    expect(clockEl()!.getAttribute("data-pace")).toBe("on-pace");
    expect(timerEl()!.getAttribute("aria-label")).toBe("Time left");

    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 15 * MIN, running: false });
    await vi.waitFor(() => expect(clockEl()!.textContent).toContain("Behind schedule"));
    expect(clockEl()!.getAttribute("data-pace")).toBe("behind");
    expect(timerEl()!.textContent).toBe("5:00");

    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 1 * MIN, running: false });
    await vi.waitFor(() => expect(clockEl()!.textContent).toContain("Ahead of schedule"));
    expect(clockEl()!.getAttribute("data-pace")).toBe("ahead");
  });

  test("the verdict follows the slide: the same clock is behind on slide 3 and ahead on slide 10", async () => {
    const presenter = await setupRemoteView();
    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 15 * MIN, running: false });
    await vi.waitFor(() => expect(clockEl()!.textContent).toContain("Behind schedule"));
    await presenter.conn.send({
      type: "state",
      current: "end/1",
      index: 9,
      total: 10,
      title: "End",
      docLink: null,
      docLinkTooLong: false,
      level: "auto",
    });
    await vi.waitFor(() => expect(clockEl()!.textContent).toContain("Ahead of schedule"));
  });

  test("past zero it says Over time with a warning icon, so colour is never the only signal", async () => {
    const presenter = await setupRemoteView();
    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 21 * MIN, running: false });
    await vi.waitFor(() => expect(timerEl()?.textContent).toBe("−1:00"));
    expect(clockEl()!.getAttribute("data-over")).toBe("true");
    expect(clockEl()!.textContent).toContain("Over time");
    expect(clockEl()!.querySelector("svg")).not.toBeNull();
    expect(timerEl()!.getAttribute("aria-label")).toBe("Over time");
  });

  test("it says Paused while paused and counts on while running", async () => {
    const presenter = await setupRemoteView();
    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 5 * MIN, running: true });
    await vi.waitFor(() => expect(timerEl()).not.toBeNull());
    expect(clockEl()!.textContent).not.toContain("Paused");
    // Counts on from the moment the message arrived, by the phone's own clock.
    const first = timerEl()!.textContent;
    expect(first).toMatch(/^(15:00|14:5\d)$/);
    await vi.waitFor(() => expect(timerEl()!.textContent).not.toBe(first), SLOW);

    await sendCountdown(presenter, {
      targetMs: 20 * MIN,
      spentMs: 5 * MIN + 30_000,
      running: false,
    });
    await vi.waitFor(() => expect(clockEl()!.textContent).toContain("Paused"));
    expect(timerEl()!.textContent).toBe("14:30");
    await new Promise((r) => setTimeout(r, 1300));
    expect(timerEl()!.textContent).toBe("14:30");

    await sendCountdown(presenter, {
      targetMs: 20 * MIN,
      spentMs: 5 * MIN + 30_000,
      running: true,
    });
    await vi.waitFor(() => expect(clockEl()!.textContent).not.toContain("Paused"));
  });

  test("it is a read-only timer outside the slide-count live region, with no controls", async () => {
    const presenter = await setupRemoteView();
    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 5 * MIN, running: false });
    await vi.waitFor(() => expect(timerEl()).not.toBeNull());
    expect(timerEl()!.closest("[aria-live]")).toBeNull();
    expect(clockEl()!.querySelector("button, input, a, [tabindex]")).toBeNull();
    // The count line stays the only live region.
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
    // And it leaves the pad its height: a few lines, not a panel.
    expect(clockEl()!.getBoundingClientRect().height).toBeLessThan(120);
  });

  test("Reset in the presenter window takes the clock off the phone", async () => {
    const presenter = await setupRemoteView();
    await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 5 * MIN, running: false });
    await vi.waitFor(() => expect(timerEl()).not.toBeNull());
    await sendCountdown(presenter, null);
    await vi.waitFor(() => expect(timerEl()).toBeNull());
    expect(clockEl()).toBeNull();
  });

  test("a phone that never gets a countdown shows no timer", async () => {
    await setupRemoteView();
    await settle();
    expect(timerEl()).toBeNull();
    expect(clockEl()).toBeNull();
  });

  test(
    "when the presenter is away the clock goes with it, and comes back with the presenter",
    { timeout: PRESENTER_REPLY_MS + 6000 },
    async () => {
      const presenter = await setupRemoteView();
      await sendCountdown(presenter, { targetMs: 20 * MIN, spentMs: 5 * MIN, running: false });
      await vi.waitFor(() => expect(timerEl()).not.toBeNull());
      await userEvent.click(button("Next"));
      await vi.waitFor(() => expect(status()).toBe(PRESENTER_AWAY()), {
        timeout: PRESENTER_REPLY_MS + 2000,
      });
      expect(timerEl()).toBeNull();

      // Back: the state brings the controls and the countdown it sent last comes back.
      await presenter.conn.send({
        type: "state",
        current: "retries/1",
        index: 2,
        total: 10,
        title: "Retries",
        docLink: null,
        docLinkTooLong: false,
        level: "auto",
      });
      await vi.waitFor(() => expect(timerEl()?.textContent).toBe("15:00"));
    },
  );
});

describe("join dialog", () => {
  const host = {
    joinUrls: {
      remote: `${BASE}?view=remote#room=${"r".repeat(22)}&k=${"k".repeat(43)}`,
      follow: `${BASE}?view=follow#room=${"r".repeat(22)}&v=${"v".repeat(43)}&p=${"p".repeat(87)}`,
    },
    participants: { remotes: 1, followers: 2, agents: 0 },
    status: "open" as const,
    docLinkTooLong: false,
    allowAgentEdits: false,
    setAllowAgentEdits: () => {},
    consents: [] as AgentConsent[],
    answerConsent: vi.fn<RemoteHost["answerConsent"]>(),
    lastAgentEdit: null,
  };

  test("is a named dialog with both QR codes, the key warning and 44px targets", () => {
    mount(h(JoinDialog, { isOpen: true, onOpenChange: () => {}, host }));
    const titleId = dialog().getAttribute("aria-labelledby")!;
    expect(document.getElementById(titleId)?.textContent).toBe("Remote control");
    const qrs = [...dialog().querySelectorAll('svg[role="img"]')].map((s) =>
      s.getAttribute("aria-label"),
    );
    expect(qrs).toEqual(["QR code for the phone remote link", "QR code for the follow along link"]);
    expect(dialog().textContent).toContain(KEY_NOTE());
    expect(dialog().textContent).toContain("1 remote and 2 followers joined");
    expect(dialog().textContent).not.toContain(DOC_LINK_TOO_LONG());
    for (const b of dialog().querySelectorAll("button")) {
      const box = b.getBoundingClientRect();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
  });

  test("copy puts the exact join link on the clipboard", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
    mount(h(JoinDialog, { isOpen: true, onOpenChange: () => {}, host }));
    const copy = [...dialog().querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Copy phone remote link"),
    )!;
    await userEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(host.joinUrls.remote);
  });

  test("tells the presenter when followers will not get the document", () => {
    mount(
      h(JoinDialog, {
        isOpen: true,
        onOpenChange: () => {},
        host: { ...host, docLinkTooLong: true },
      }),
    );
    expect(dialog().textContent).toContain(DOC_LINK_TOO_LONG());
  });

  test("the QR code draws exactly the encoder's modules with a quiet zone, not transposed", () => {
    const value = host.joinUrls.remote;
    mount(h(QrCode, { value, label: "QR" }));
    const svg = document.querySelector("svg")!;
    const qr = qrcodeGenerator(0, "M");
    qr.addData(value, "Byte");
    qr.make();
    const n = qr.getModuleCount();
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${n + 8} ${n + 8}`);
    const drawn = new Set(
      [
        ...svg
          .querySelector("path")!
          .getAttribute("d")!
          .matchAll(/M(\d+) (\d+)/g),
      ].map(([, x, y]) => `${Number(y) - 4},${Number(x) - 4}`),
    );
    const expected = new Set<string>();
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) if (qr.isDark(r, c)) expected.add(`${r},${c}`);
    expect(drawn).toEqual(expected);
  });
});

describe("join dialog: agents", () => {
  const host = {
    joinUrls: {
      remote: `${BASE}?view=remote#room=${"r".repeat(22)}&k=${"k".repeat(43)}`,
      follow: `${BASE}?view=follow#room=${"r".repeat(22)}&v=${"v".repeat(43)}&p=${"p".repeat(87)}`,
    },
    participants: { remotes: 0, followers: 0, agents: 1 },
    status: "open" as const,
    docLinkTooLong: false,
    allowAgentEdits: false,
    setAllowAgentEdits: vi.fn<(allow: boolean) => void>(),
    consents: [] as AgentConsent[],
    answerConsent: vi.fn<RemoteHost["answerConsent"]>(),
    lastAgentEdit: null,
  };

  test("a named switch, off by default, with a 44px target, says what turning it on allows", async () => {
    mount(h(JoinDialog, { isOpen: true, onOpenChange: () => {}, host }));
    const toggle = dialog().querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(toggle.checked).toBe(false);
    const label = toggle.closest("label")!;
    expect(label.textContent).toBe("Allow agent edits");
    expect(label.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(document.getElementById(toggle.getAttribute("aria-describedby")!)?.textContent).toBe(
      AGENT_NOTE(),
    );
    expect(dialog().textContent).toContain("1 agent connected");
    await userEvent.click(label);
    expect(host.setAllowAgentEdits).toHaveBeenCalledWith(true);
  });

  const consent = (over: Partial<AgentConsent> = {}): AgentConsent => ({
    id: "q1",
    name: "claude-code",
    code: "482 913",
    state: "waiting",
    document: 1,
    ...over,
  });
  const show = (consents: AgentConsent[], presenting = false) =>
    mount(
      h(JoinDialog, {
        isOpen: true,
        onOpenChange: () => {},
        host: { ...host, consents },
        presenting,
      }),
    );
  const named = (name: string) =>
    [...dialog().querySelectorAll("button")].filter((b) => b.textContent === name);

  test("an agent's question says who asks, shows the code, then who could read what (decision 212)", async () => {
    show([consent({ name: "<b>claude</b>" })]);
    const question = dialog().querySelector(".docwalk-join-ask")!;
    // The name is the sender's: text, in quotation marks.
    expect(question.querySelector("h3")!.textContent).toBe(
      "“<b>claude</b>” asks to read your comments",
    );
    expect(question.querySelector(".docwalk-join-code")!.textContent).toBe("Code 482 913");
    const words = question.textContent;
    expect(words).toContain("only if your agent shows this same code");
    expect(words.indexOf("Only this agent")).toBeLessThan(words.indexOf("the text of the open"));
    for (const part of [
      "may send that text to its AI service",
      "Names and resolved comments stay here",
      "A document you open later is not shared",
    ]) {
      expect(words).toContain(part);
    }
    // Before the links: the presenter came here to answer.
    const links = dialog().querySelector(".docwalk-join-cards")!;
    expect(question.compareDocumentPosition(links)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    for (const b of question.querySelectorAll("button")) {
      expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      const says = b.getAttribute("aria-describedby")!.split(" ");
      expect(says.map((id) => document.getElementById(id)!.textContent).join(" ")).toContain(
        "482 913",
      );
    }
    await expect.poll(() => named("Allow")[0]!.disabled, { timeout: 5000 }).toBe(false);
    await userEvent.click(named("Allow")[0]!);
    expect(host.answerConsent).toHaveBeenLastCalledWith("q1", "allowed");
    expect(document.activeElement?.textContent).toBe("Agents");
    await userEvent.click(named("Refuse")[0]!);
    expect(host.answerConsent).toHaveBeenLastCalledWith("q1", "refused");
  });

  test("a question that lands under the pointer takes no press meant for something else", () => {
    show([]);
    show([consent()]);
    expect(named("Allow")[0]!.disabled).toBe(true);
    // Nor does Refuse: an agent refused by accident looks like one the presenter turned down.
    expect(named("Refuse")[0]!.disabled).toBe(true);
  });

  test("an answer can be changed, and nobody reads the comments by default (decision 212)", async () => {
    show([]);
    expect(dialog().textContent).toContain("No agent can read your comments until you allow it");
    expect(dialog().querySelectorAll('input[role="switch"]')).toHaveLength(1);
    show([consent({ id: "a", state: "allowed" }), consent({ id: "r", state: "refused" })]);
    expect(dialog().querySelector(".docwalk-join-ask")).toBeNull();
    await userEvent.click(named("Stop sharing")[0]!);
    expect(host.answerConsent).toHaveBeenLastCalledWith("a", "refused");
    // The way back for a refused agent is its question, to be read again, and no Allow beside it.
    expect(named("Allow")).toEqual([]);
    await expect.poll(() => named("Ask again")[0]!.disabled, { timeout: 5000 }).toBe(false);
    await userEvent.click(named("Ask again")[0]!);
    expect(host.answerConsent).toHaveBeenLastCalledWith("r", "waiting");
  });

  test("one question shows at a time, and nothing that lets an agent in is awake right after a change", async () => {
    // Two questions under one name look alike, and the second lands where the first was.
    const [mine, stranger] = [consent(), consent({ id: "q2", code: "111 222" })];
    const awake = () => ["Allow", "Ask again"].flatMap(named).filter((b) => !b.disabled).length;
    show([mine, stranger]);
    expect(dialog().querySelectorAll(".docwalk-join-ask")).toHaveLength(1);
    expect(dialog().querySelector(".docwalk-join-ask")!.textContent).toContain(mine.code);
    await expect.poll(awake, { timeout: 5000 }).toBe(1);
    show([{ ...mine, state: "allowed" }, stranger]);
    expect(dialog().querySelector(".docwalk-join-ask")!.textContent).toContain(stranger.code);
    expect(awake()).toBe(0);
    await expect.poll(awake, { timeout: 5000 }).toBe(1);
    show([{ ...mine, state: "refused" }, stranger]);
    expect(awake()).toBe(0);
    await expect.poll(awake, { timeout: 5000 }).toBe(2);
    // One more agent that asks changes the list too.
    show([{ ...mine, state: "refused" }, stranger, consent({ id: "q3" })]);
    expect(awake()).toBe(0);
  });

  test("a question that arrives while the dialog is open is said, the next one under the same name too", () => {
    show([]);
    const said = () =>
      [...dialog().querySelectorAll('[role="status"]')].map((s) => s.textContent).filter(Boolean);
    expect(said()).toEqual([]);
    show([consent()]);
    expect(said()).toEqual(["“claude-code” asks to read your comments. Code 482 913"]);
    show([consent({ state: "refused" }), consent({ id: "q2", code: "111 222" })]);
    expect(said()).toEqual(["“claude-code” asks to read your comments. Code 111 222"]);
    show([consent()], true);
    expect(said()).toEqual([]);
  });

  test("while presenting, the dialog shows no agent's name or question: the audience sees it (decision 212)", () => {
    const edited = { name: "claude-code", at: 0 };
    mount(
      h(JoinDialog, {
        isOpen: true,
        onOpenChange: () => {},
        host: {
          ...host,
          consents: [consent(), consent({ id: "a", state: "allowed" })],
          lastAgentEdit: edited,
        },
        presenting: true,
      }),
    );
    expect(dialog().textContent).not.toContain("claude-code");
    expect(dialog().textContent).toContain("until you stop presenting");
  });

  test("shows which agent changed the document last", () => {
    const at = new Date(2026, 10, 5, 14, 3).getTime();
    mount(
      h(JoinDialog, {
        isOpen: true,
        onOpenChange: () => {},
        host: { ...host, allowAgentEdits: true, lastAgentEdit: { name: "claude-code", at } },
      }),
    );
    expect(dialog().querySelector('input[role="switch"]')).toHaveProperty("checked", true);
    expect(dialog().textContent).toContain(describeAgentEdit({ name: "claude-code", at }));
    expect(describeAgentEdit({ name: "claude-code", at })).toMatch(
      /^Last changed by “claude-code” at .*03/,
    );
  });
});

describe("mirror messages (decision 88)", () => {
  // The presenter's laser, marks and focus view reach followers inside the
  // same encrypted, signed room as its state, and nowhere else.
  const mirrors = (p: Peer) => ofType(p, "mirror");
  const laser = (p: Peer) => mirrors(p).filter((m) => m.op === "laser");
  const stroke = (id: number, n = 3): MarkStroke => ({
    id,
    tool: "pen",
    color: "primary",
    points: Array.from({ length: n * 2 }, (_, i) => (id * 100 + i) % 4097),
  });
  const quiet = () => new Promise((r) => setTimeout(r, 120));
  // A hello makes the presenter resync once, 150 ms on or up to 2 s later.
  const SETTLE = { timeout: 4000 };
  const settled = (p: Peer) =>
    vi.waitFor(() => expect(mirrors(p).some((m) => m.op === "focus-close")).toBe(true), SETTLE);

  async function hostWithFeed() {
    const relay = new FakeRelay();
    const feed = new MirrorFeed();
    const host = mountHost({
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
      mirror: feed,
    });
    const follow = await joinCreds(host, "follow");
    const remote = await joinCreds(host, "remote");
    return { relay, feed, host, follow, remote };
  }

  test("a mark the presenter makes reaches a follower and never a phone remote", async () => {
    const { relay, feed, follow, remote } = await hostWithFeed();
    const follower = peer(relay, follow, "follower");
    const phone = peer(relay, remote, "remote");
    await opened(follower);
    await opened(phone);
    feed.ingest({ kind: "laser", x: 0.25, y: 0.75 });
    await vi.waitFor(() =>
      expect(laser(follower)).toEqual([{ type: "mirror", op: "laser", x: 0.25, y: 0.75 }]),
    );
    await quiet();
    expect(mirrors(phone)).toEqual([]);
  });

  test("a phone's laser reaches followers as the presenter's own", async () => {
    const { relay, follow, remote } = await hostWithFeed();
    const follower = peer(relay, follow, "follower");
    const phone = peer(relay, remote, "remote");
    await opened(follower);
    await opened(phone);
    await settled(follower);
    await phone.conn.send({ type: "laser", x: 0.5, y: 0.25 });
    await vi.waitFor(() => expect(laser(follower)).toHaveLength(1));
    expect(laser(follower)[0]).toMatchObject({ x: 0.5, y: 0.25 });
    await phone.conn.send({ type: "laser-off" });
    await vi.waitFor(() =>
      expect(mirrors(follower).at(-1)).toEqual({ type: "mirror", op: "laser-off" }),
    );
  });

  test("a follower cannot make another follower show anything: only the presenter's signature counts", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const presenter = peer(relay, creds, "presenter");
    const { sign: _sign, ...followLink } = creds;
    const forger = peer(relay, { ...followLink, key: null }, "follower");
    const watcher = peer(relay, { ...followLink, key: null }, "follower");
    await opened(presenter);
    await opened(forger);
    await opened(watcher);
    const forged: RemoteMessage = { type: "mirror", op: "laser", x: 0.9, y: 0.9 };
    await forger.conn.send(forged);
    // Even a forger with a signing key of its own: it is not the room's.
    const own = await createPresenterCredentials();
    const impostor = peer(
      relay,
      { room: creds.room, key: own.key, view: creds.view, sign: own.sign },
      "presenter",
    );
    await opened(impostor);
    await impostor.conn.send(forged);
    await quiet();
    expect(mirrors(watcher)).toEqual([]);
    await presenter.conn.send({ type: "mirror", op: "laser", x: 0.1, y: 0.2 });
    await vi.waitFor(() => expect(laser(watcher)).toHaveLength(1));
    expect(laser(watcher)[0]).toMatchObject({ x: 0.1, y: 0.2 });
    // The presenter takes nothing but a follower's hello under the view key.
    expect(mirrors(presenter)).toEqual([]);
  });

  test("a relay that repeats a mirror frame cannot show it twice", async () => {
    const { relay, feed, follow } = await hostWithFeed();
    const follower = peer(relay, follow, "follower");
    await opened(follower);
    await settled(follower);
    feed.ingest({ kind: "laser", x: 0.4, y: 0.4 });
    await vi.waitFor(() => expect(laser(follower)).toHaveLength(1));
    const frame = relay.wire.at(-1)!;
    relay.replay(frame);
    relay.replay(frame);
    await quiet();
    expect(laser(follower)).toHaveLength(1);
  });

  test("a follower that joins late gets the open code view, its zoom and scroll and its marked lines, signed (decision 106)", async () => {
    const { relay, feed, follow, remote } = await hostWithFeed();
    feed.ingest({ kind: "marks", slide: "section-0/1", strokes: [], reset: true });
    feed.focus({ kind: "open", slide: "section-0/1", block: "code", n: 2 });
    feed.focus({ kind: "view", scale: 1.5, x: 0, y: 0.25 });
    feed.focus({ kind: "lines", lines: [2, 7] });
    const follower = peer(relay, follow, "follower");
    const phone = peer(relay, remote, "remote");
    await opened(follower);
    await opened(phone);
    const focusOps = () => mirrors(follower).filter((m) => m.op.startsWith("focus"));
    await vi.waitFor(() => expect(focusOps()).toHaveLength(3), SETTLE);
    expect(focusOps()).toEqual([
      { type: "mirror", op: "focus-open", slide: "section-0/1", code: 2 },
      { type: "mirror", op: "focus-view", scale: 1.5, x: 0, y: 0.25 },
      { type: "mirror", op: "focus-lines", lines: [2, 7] },
    ]);
    // A change of marks goes to followers alone, like every mirror op.
    feed.focus({ kind: "lines", lines: [7] });
    await vi.waitFor(() =>
      expect(mirrors(follower).at(-1)).toEqual({ type: "mirror", op: "focus-lines", lines: [7] }),
    );
    await quiet();
    expect(mirrors(phone)).toEqual([]);
  });

  test("a follower that joins late gets the current slide's marks apart from the state", async () => {
    const { relay, feed, follow } = await hostWithFeed();
    const slide = "section-0/1";
    feed.ingest({ kind: "marks", slide, strokes: [stroke(1), stroke(2)], reset: true });
    const follower = peer(relay, follow, "follower");
    await opened(follower);
    await vi.waitFor(
      () => expect(mirrors(follower).filter((m) => m.op === "stroke")).toHaveLength(2),
      SETTLE,
    );
    // The resync names what to keep and never empties the slide first (decision 103).
    expect(mirrors(follower).map((m) => m.op)).toContain("keep");
    expect(mirrors(follower).map((m) => m.op)).not.toContain("clear");
    // The state is the size it was: no marks ride in it.
    const state = ofType(follower, "state")[0]!;
    expect(Object.keys(state).toSorted()).toEqual(
      [
        "current",
        "docLink",
        "docLinkTooLong",
        "index",
        "level",
        "title",
        "total",
        "type",
      ].toSorted(),
    );
  });

  test("a follower that says hello again and again gets one resync, not one for each", async () => {
    const { relay, feed, follow } = await hostWithFeed();
    feed.ingest({ kind: "marks", slide: "section-0/1", strokes: [stroke(1)], reset: true });
    const follower = peer(relay, follow, "follower");
    await opened(follower);
    const keeps = () => mirrors(follower).filter((m) => m.op === "keep");
    await vi.waitFor(() => expect(keeps()).toHaveLength(1), SETTLE);
    for (let i = 0; i < 6; i++) {
      await follower.conn.send({ type: "hello", role: "follower", id: `HelloHello${i}x` });
    }
    await quiet();
    await quiet();
    expect(keeps()).toHaveLength(1);
  });

  test("a heavy resync is not repeated until its frames are paid for at 64 KB/s (decision 103)", async () => {
    // Twelve full strokes are about 270 KB of signed frames: however often a
    // follower says hello, the next resync waits about 4 s, not the 2 s floor,
    // and it still comes.
    const { relay, feed, follow } = await hostWithFeed();
    const heavy = Array.from({ length: 12 }, (_, i) => stroke(i + 1, MAX_STROKE_POINTS));
    feed.ingest({ kind: "marks", slide: "section-0/1", strokes: heavy, reset: true });
    let cost = 0;
    feed.resync((op) => (cost += mirrorFrameBytes(op)));
    const gap = resyncGapMs(cost);
    expect(gap).toBeGreaterThan(3500);
    const follower = peer(relay, follow, "follower");
    await opened(follower);
    const keeps = () => mirrors(follower).filter((m) => m.op === "keep").length;
    const arrivals: number[] = [];
    const deadline = performance.now() + 3 * gap;
    while (arrivals.length < 2 && performance.now() < deadline) {
      await follower.conn.send({ type: "hello", role: "follower", id: "HeavyHeavy01" });
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 50));
        while (keeps() > arrivals.length) arrivals.push(performance.now());
      }
    }
    expect(arrivals).toHaveLength(2);
    expect(arrivals[1]! - arrivals[0]!).toBeGreaterThan(gap - 500);
    expect(arrivals[1]! - arrivals[0]!).toBeLessThan(gap + 2000);
  }, 20_000);

  test("a long stroke goes out in frames the relay accepts, and arrives whole", async () => {
    const { relay, feed, follow } = await hostWithFeed();
    const follower = peer(relay, follow, "follower");
    await opened(follower);
    await settled(follower);
    const long = stroke(7, 1500);
    feed.ingest({ kind: "marks", slide: "section-0/1", strokes: [], reset: true });
    feed.ingest({ kind: "stroke", slide: "section-0/1", end: true, ...long });
    await vi.waitFor(() =>
      expect(mirrors(follower).some((m) => m.op === "stroke" && m.end)).toBe(true),
    );
    const chunks = mirrors(follower).flatMap((m) => (m.op === "stroke" ? [m] : []));
    expect(chunks.flatMap((c) => c.points)).toEqual(long.points);
    expect(Math.max(...relay.wire.map((frame) => frame.length))).toBeLessThanOrEqual(
      API_LIMITS.maxFrameBytes,
    );
  });
});

const stateAt = (current: string, view?: "map"): RemoteMessage =>
  ({ ...presenterState(current), ...(view ? { view } : {}) }) as RemoteMessage;

/** What the relay carried while `send` ran: a recording anyone on the wire could keep. */
async function record(relay: FakeRelay, send: () => Promise<unknown>) {
  const from = relay.wire.length;
  await send();
  return relay.wire.slice(from);
}

/** The presenter's tab before and after a reload: one room and its stored keys, two connections. */
async function reloadedPresenter(relay: FakeRelay, creds: RoomCredentials) {
  const earlier = peer(relay, creds, "presenter");
  await opened(earlier);
  return {
    earlier,
    reload: async () => {
      earlier.conn.close();
      const current = peer(relay, creds, "presenter");
      await opened(current);
      return current;
    },
  };
}

describe("presenter connections in order (decision 170)", () => {
  // The replay guard drops a counter it has seen from the same sender id, and
  // each presenter connection (a reload of the tab, remote control off and
  // on) seals with a new one. Anyone with the view key who recorded the
  // presenter's signed frames, or the relay, could feed them to a follower
  // later: an old slide, old marks, a whiteboard, or a switch between the map
  // and the slides that remounts the map. Once a later connection's frame has
  // reached a client, a signed frame from an earlier one must not pass.

  test("a follower that joins after the presenter reloaded drops what the earlier tab signed: an old slide, or a switch to the map", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const { sign: _sign, ...followLink } = creds;
    const { earlier, reload } = await reloadedPresenter(relay, creds);
    const recorded = await record(relay, () => earlier.conn.send(stateAt("old/1", "map")));
    const current = await reload();

    const { result } = mountFollower({
      creds: { ...followLink, key: null },
      controller: null,
      socketFactory: relay.factory,
      base: BASE,
    });
    await vi.waitFor(() => expect(ofType(current, "hello").length).toBeGreaterThan(0));
    await current.conn.send(stateAt("new/1"));
    await vi.waitFor(() => expect(result.current!.state?.current).toBe("new/1"));

    for (const frame of recorded) relay.replay(frame);
    await settle();
    expect(result.current!.state?.current).toBe("new/1");
    expect(result.current!.state?.view).toBeUndefined();
  });

  test("a follower that saw the earlier tab drops the frames of it that it missed while its socket was down", async () => {
    // The guard knew that sender id but not those counters, so the frames
    // passed whenever someone sent them, after the presenter had moved on.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const { sign: _sign, ...followLink } = creds;
    const { earlier, reload } = await reloadedPresenter(relay, creds);
    const follower = peer(relay, { ...followLink, key: null }, "follower");
    await opened(follower);
    await earlier.conn.send(stateAt("old/1"));
    await vi.waitFor(() => expect(ofType(follower, "state")).toHaveLength(1));

    // Sockets in order: the earlier presenter's, then the follower's.
    relay.drop(1);
    await vi.waitFor(() => expect(follower.statuses.at(-1)).toBe("reconnecting"));
    const missed = await record(relay, () => earlier.conn.send(stateAt("old/2", "map")));
    const current = await reload();
    await opened(follower);
    await current.conn.send(stateAt("new/1"));
    await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.current).toBe("new/1"));

    for (const frame of missed) relay.replay(frame);
    await settle();
    expect(ofType(follower, "state").map((m) => m.current)).toEqual(["old/1", "new/1"]);
  });

  test("marks, a laser and a whiteboard the earlier tab signed are dropped too", async () => {
    // Decision 110 left a replayed board-open from an earlier tab open: it
    // hides the follower's slide under a blank board until the next resync.
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const { sign: _sign, ...followLink } = creds;
    const { earlier, reload } = await reloadedPresenter(relay, creds);
    const recorded = await record(relay, async () => {
      await earlier.conn.send({ type: "mirror", op: "board-open", slide: "new/1" });
      await earlier.conn.send({ type: "mirror", op: "laser", x: 0.5, y: 0.5 });
      await earlier.conn.send({
        type: "mirror",
        op: "stroke",
        slide: "new/1",
        id: 1,
        tool: "arrow",
        color: "primary",
        from: 0,
        points: [0, 0, 4096, 4096],
        end: true,
      });
    });
    const current = await reload();
    const follower = peer(relay, { ...followLink, key: null }, "follower");
    await opened(follower);
    await current.conn.send(stateAt("new/1"));
    await vi.waitFor(() => expect(ofType(follower, "state")).toHaveLength(1));

    for (const frame of recorded) relay.replay(frame);
    await settle();
    expect(ofType(follower, "mirror")).toEqual([]);
  });

  test("a phone drops a state and a countdown the earlier tab signed: the relay cannot set its slide or clock back", async () => {
    const relay = new FakeRelay();
    const creds = await createPresenterCredentials();
    const link = parseJoinFragment(new URL(formatJoinUrl(BASE, "remote", creds)).hash)!;
    const { earlier, reload } = await reloadedPresenter(relay, creds);
    const recorded = await record(relay, async () => {
      await earlier.conn.send(stateAt("old/1"));
      await sendCountdown(earlier, { targetMs: 20 * COUNTDOWN_MIN, spentMs: 0, running: true });
    });
    const current = await reload();
    const phone = peer(relay, link, "remote");
    await opened(phone);
    await current.conn.send(stateAt("new/1"));
    await sendCountdown(current, null);
    await vi.waitFor(() => expect(countdownsOf(phone)).toHaveLength(1));

    for (const frame of recorded) relay.replay(frame);
    await settle();
    expect(ofType(phone, "state").map((m) => m.current)).toEqual(["new/1"]);
    expect(countdownsOf(phone)).toEqual([{ type: "countdown", countdown: null }]);
  });

  test("a follower that reloads after the presenter's tab did is not moved back onto the map by the earlier tab's states", async () => {
    // The real host: the reload keeps the room and its keys in sessionStorage.
    // A reloaded follower starts with an empty replay guard.
    const relay = new FakeRelay();
    const hostProps = {
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    };
    const first = mountHost({ ...hostProps, mapView: true });
    const follow = await joinCreds(first, "follow");
    const before = peer(relay, follow, "follower");
    await vi.waitFor(() => expect(ofType(before, "state").at(-1)?.view).toBe("map"));
    const recorded = relay.wire.slice();

    act(() => root?.unmount());
    root = null;
    mountHost({ ...hostProps, mapView: false });
    await vi.waitFor(() => expect(ofType(before, "state").at(-1)).not.toHaveProperty("view"));
    before.conn.close();
    const follower = peer(relay, follow, "follower");
    await vi.waitFor(() => expect(ofType(follower, "state").length).toBeGreaterThan(0));
    const seen = ofType(follower, "state").length;

    for (const frame of recorded) relay.replay(frame);
    await settle();
    // The replayed hellos make the new tab answer with fresh states; none says map.
    expect(ofType(follower, "state").slice(seen)).not.toContainEqual(
      expect.objectContaining({ view: "map" }),
    );
  });

  test("a presenter tab that reloads after its clock was set back still reaches the followers that stayed", async () => {
    // Guards the rule's own failure: a connection that looked older than the
    // last one would be dropped by every follower until it reloaded.
    const relay = new FakeRelay();
    const hostProps = {
      controller: fakeController(),
      docLink: null,
      enabled: true,
      socketFactory: relay.factory,
      base: BASE,
    };
    const first = mountHost({ ...hostProps, mapView: true });
    const follower = peer(relay, await joinCreds(first, "follow"), "follower");
    await vi.waitFor(() => expect(ofType(follower, "state").at(-1)?.view).toBe("map"));

    act(() => root?.unmount());
    root = null;
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() - 60 * 60_000);
    mountHost({ ...hostProps, mapView: false });
    await vi.waitFor(() => expect(ofType(follower, "state").at(-1)).not.toHaveProperty("view"));
  });
});
