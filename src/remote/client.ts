import { API_LIMITS, REMOTE_PATH } from "../api/types";
import type { PrivateChannel } from "./consent";
import {
  decrypt,
  encrypt,
  fromBase64Url,
  importKey,
  importSigningKey,
  importVerifyKey,
  randomId,
  toBase64Url,
  type RoomKey,
  type Sealed,
  type StateKey,
} from "./crypto";
import { PartAssembler, splitMessage } from "./parts";
import { EpochGuard, presenterSender, ReplayGuard } from "./replay";
import { PRESENTER_ID, SEAT_TAKEN_CLOSE, type RemoteMessage, type RoomCredentials } from "./types";

/**
 * One participant's connection to a remote-control room (decision 8). The
 * relay forwards frames to every other socket in the room; this client
 * encrypts what it sends, decrypts and validates what it receives, and
 * reconnects on its own. Navigation events are ephemeral: nothing is queued
 * while the socket is down. Instead, remotes, followers and agents send
 * `hello` on every (re)connect and the presenter answers with its current
 * state. They also say hello again when they accept a state from a presenter
 * sender id they have not seen (decision 111): a hello sent while the
 * presenter's socket was down reached nobody, and a reloaded presenter tab
 * starts with no count. Only a state the presenter signed counts, so another
 * key holder cannot make them say hello (decision 118).
 *
 * Keys by role (decision 68): the presenter holds both, remotes and agents
 * the control key, followers the view key. Everything is sent under the
 * control key except a follower's hello (view key) and the presenter's
 * state, which goes out under both so followers and remotes each get it.
 * The presenter accepts nothing under the view key but a follower's hello,
 * so a follow link can neither steer the deck nor talk to agents. Every
 * frame is sealed with this connection's id and counter, and a frame whose
 * counter a receiver has seen from that sender is dropped (replay.ts). The
 * presenter's id starts with its connection's epoch, and a signed frame
 * from an older presenter connection than one already taken is dropped too
 * (decision 170).
 *
 * Followers share the view key, so it cannot tell them apart from the
 * presenter. The presenter signs every state it sends with the room's
 * private state key, and a follower takes nothing but state that verifies
 * under the public key from its link (decision 73). Every remote and agent
 * holds the control key, so the presenter signs its countdown too, and a
 * remote or agent takes a countdown only when it verifies under the public
 * key its own link carries (decision 117). An agent's tools hand on what the
 * room says to a model and its user, so an agent takes nothing the presenter
 * says without that signature, and the presenter signs all it sends (212).
 * A link without the public key cannot check, and works as before.
 *
 * The comments go to one agent at a time (decision 212), so they travel under
 * the keys of a `PrivateChannel` (consent.ts) that the presenter and that
 * agent hold, never under the control key. The answer that sets the channel up
 * is signed, and so is all the presenter sends in it, each part of a long
 * answer included; an agent takes nothing else there.
 *
 * The client runs in Node too (the `docwalk-mcp` agent, decision 59), so it
 * uses no DOM API beyond what Node 22 also has.
 */

export type RemoteStatus = "connecting" | "open" | "reconnecting" | "closed";
export type RemoteRole = "presenter" | "remote" | "follower" | "agent";

/**
 * - `sent`: handed to the socket.
 * - `queued`: a laser point inside the throttle window; the latest one goes out when it ends.
 * - `not-open`: the socket is down; the message is dropped.
 * - `too-large`: the encrypted frame is over the relay's cap and the message
 *   cannot be split into parts (parts.ts); it is dropped.
 */
type SendResult = "sent" | "queued" | "not-open" | "too-large";

export interface SocketHandlers {
  open(): void;
  message(data: unknown): void;
  /** Called once when the socket closes or fails to connect, with the close code when there is one. */
  close(code?: number): void;
}

/** The part of a WebSocket the client uses, so tests can pass a fake relay. */
interface SocketLike {
  send(data: string): void;
  close(): void;
}

/**
 * Opens a socket to `url`. `seat` is the control seat token (`seatToken`),
 * or null for a follower; the browser socket sends it as `?seat=`.
 */
export type SocketFactory = (
  url: string,
  handlers: SocketHandlers,
  seat?: string | null,
) => SocketLike;

export interface RoomConnection {
  /** This participant's id: the hello id, or PRESENTER_ID. Messages with another `to` are not delivered. */
  readonly id: string;
  /** With `channel`, only the other end of it can read the message. */
  send(message: RemoteMessage, channel?: PrivateChannel): Promise<SendResult>;
  /** Also takes frames sealed for `channel`, until the returned function is called. */
  listen(channel: PrivateChannel): () => void;
  /** Closes the socket for good: no reconnect, no further callbacks. */
  close(): void;
}

interface ConnectOptions {
  /** The presenter needs both keys, a remote or an agent `key`, a follower `view`; without it the status goes to "closed". */
  creds: RoomCredentials;
  role: RemoteRole;
  /** Called with every message that decrypts and validates, in arrival order, and the channel it came in. */
  onMessage: (message: RemoteMessage, channel: PrivateChannel | null) => void;
  /** Called on every status change. The status starts as "connecting". */
  onStatus: (status: RemoteStatus) => void;
  /**
   * The relay refused this socket's seat token: the room's control seats
   * belong to another key (worker/room.ts, decision 74). With this set, the
   * client closes for good and calls it; without it, it keeps retrying.
   */
  onSeatTaken?: () => void;
  /** An agent only: an answer or a state for it came without the presenter's signature and was dropped. */
  onUnsigned?: () => void;
  socketFactory?: SocketFactory;
  /** The page the room URL is resolved against; defaults to the current location. */
  base?: string;
  /**
   * The presenter only: this connection's epoch, above every earlier
   * connection of the room (decision 170; host.ts keeps it rising across
   * reloads). Defaults to the clock.
   */
  epoch?: number;
}

/**
 * What an agent takes under the control key only with the presenter's signature. Any phone
 * could answer its requests first otherwise, and put the code of its own question into a
 * tool's result (decision 212).
 */
const PRESENTER_ONLY: ReadonlySet<RemoteMessage["type"]> = new Set([
  "state",
  "doc",
  "slides",
  "result",
  "done",
  "part",
]);
/** What never travels under the control key, which every phone and agent holds (decision 212). */
const PRIVATE: ReadonlySet<RemoteMessage["type"]> = new Set([
  "comments-get",
  "comment-add",
  "comments",
]);

/** Laser points go out at most this often (about 30 per second). */
export const LASER_INTERVAL_MS = 33;

/** A phone's laser point, or the presenter's mirrored one (decision 88): both share the throttle. */
const isLaser = (message: RemoteMessage) =>
  message.type === "laser" || (message.type === "mirror" && message.op === "laser");
const isLaserOff = (message: RemoteMessage) =>
  message.type === "laser-off" || (message.type === "mirror" && message.op === "laser-off");
export const MAX_RECONNECT_DELAY_MS = 10_000;

/**
 * A client says hello again when it accepts a presenter state from a sender
 * id it has not seen (decision 111), at most this often.
 */
export const HELLO_AGAIN_GAP_MS = 1000;

/** How many presenter sender ids a client remembers, so a replay of an earlier tab's states costs no hello. */
const STATE_SENDERS_KEPT = 8;

/** Wait before reconnect attempt `attempt` (0-based): 0.5 s doubling, capped at 10 s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(MAX_RECONNECT_DELAY_MS, 500 * 2 ** attempt);
}

/** `wss://<host>/api/remote/<room>`, or `ws:` when the page is served over plain http. */
function roomUrl(room: string, base: string): string {
  const url = new URL(REMOTE_PATH + encodeURIComponent(room), base);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  url.search = "";
  url.hash = "";
  return url.href;
}

/**
 * Proof that a socket holds the control key, so the relay seats it in one of
 * the places a follower can never fill (worker/room.ts): HMAC-SHA-256 of the
 * room id under the control key. A follow link carries only the view key and
 * cannot make it; the relay learns nothing about either key from it. Null
 * when `creds` has no control key.
 */
export async function seatToken(creds: RoomCredentials): Promise<string | null> {
  const raw = creds.key === null ? null : fromBase64Url(creds.key);
  if (!raw) return null;
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const label = new TextEncoder().encode(`docwalk seat ${creds.room}`);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, label)));
}

const browserSocket: SocketFactory = (url, handlers, seat) => {
  const socket = new WebSocket(seat ? `${url}?seat=${seat}` : url);
  socket.addEventListener("open", () => handlers.open());
  socket.addEventListener("message", (event) => handlers.message(event.data));
  // An `error` is always followed by `close`, so `close` alone drives reconnects.
  socket.addEventListener("close", (event) => handlers.close(event.code));
  return { send: (data) => socket.send(data), close: () => socket.close(1000) };
};

/** What one key brings in: its own replay table and its own open transfers. */
interface Lane {
  guard: ReplayGuard;
  parts: PartAssembler;
  channel: PrivateChannel | null;
}

/** A frame this role takes, and the lane it came in. */
interface Taken {
  message: RemoteMessage;
  sender: string;
  signed: boolean;
  lane: Lane;
}

interface RoleKeys {
  control: RoomKey | null;
  view: RoomKey | null;
  /** The presenter's private state key, when it has one: its states are signed with it. */
  sign: StateKey | null;
  /** The public state key: a follower takes only state that verifies under it, a remote or agent only such a countdown. */
  verify: StateKey | null;
}

/** Imports the keys `role` uses; rejects when the link lacks one (a follow link opened as a remote). */
async function importRoleKeys(creds: RoomCredentials, role: RemoteRole): Promise<RoleKeys> {
  const control = role === "follower" ? null : creds.key;
  const view = role === "presenter" || role === "follower" ? creds.view : null;
  const sign = role === "presenter" ? (creds.sign ?? null) : null;
  const verify = role === "presenter" ? null : (creds.verify ?? null);
  if (
    (role !== "follower" && control === null) ||
    (role !== "remote" && role !== "agent" && view === null) ||
    (role === "follower" && verify === null)
  ) {
    throw new Error(`This join link has no key for a ${role}.`);
  }
  const stateKey = async (key: Promise<RoomKey>) => ({ room: creds.room, key: await key });
  const [controlKey, viewKey, signKey, verifyKey] = await Promise.all([
    control === null ? null : importKey(control),
    view === null ? null : importKey(view),
    sign === null ? null : stateKey(importSigningKey(sign)),
    verify === null ? null : stateKey(importVerifyKey(verify)),
  ]);
  return { control: controlKey, view: viewKey, sign: signKey, verify: verifyKey };
}

/** The browser's reportError; Node has none, so the agent logs to stderr instead. */
function reportError(error: unknown) {
  const report = (globalThis as { reportError?: (error: unknown) => void }).reportError;
  if (report) report(error);
  else console.error(error);
}

export function connectRoom({
  creds,
  role,
  onMessage,
  onStatus,
  onSeatTaken,
  onUnsigned,
  socketFactory = browserSocket,
  // Node has no location: the agent (mcp/) always passes the join link as `base`.
  base = (globalThis as { location?: { href: string } }).location?.href ?? "",
  epoch = Date.now(),
}: ConnectOptions): RoomConnection {
  const url = roomUrl(creds.room, base);
  const helloId = randomId();
  const self = role === "presenter" ? PRESENTER_ID : helloId;
  const keysPromise = importRoleKeys(creds, role);
  const seatPromise = role === "follower" ? Promise.resolve(null) : seatToken(creds);
  let seat: string | null = null;
  // This connection's seal (crypto.ts): a random sender id and a counter. The
  // presenter's id leads with the connection's epoch, which it signs (decision 170).
  const sender = role === "presenter" ? presenterSender(epoch) : randomId();
  let counter = 0;
  // One guard per key: a view-key holder must not be able to push a
  // control-key sender's counter forward and get its frames dropped. The parts
  // go by key too, so a control-key holder can neither join nor spoil a private transfer.
  const lane = (): Lane => ({
    guard: new ReplayGuard(),
    parts: new PartAssembler(self),
    channel: null,
  });
  const lanes = { control: lane(), view: lane() };
  const privateLanes = new Set<Lane & { channel: PrivateChannel }>();
  // One for both keys: only the presenter signs, whichever key it seals under.
  const epochs = new EpochGuard();

  let status: RemoteStatus = "connecting";
  let socket: SocketLike | null = null;
  let closed = false;
  let attempt = 0;
  // Events from a socket this client already replaced or closed are ignored.
  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let laserTimer: ReturnType<typeof setTimeout> | undefined;
  let lastLaserAt = Number.NEGATIVE_INFINITY;
  let pendingLaser: RemoteMessage | null = null;
  // Hello again (decision 111): the sender ids of the last presenter states taken, oldest first.
  const stateSenders: string[] = [];
  let lastAgainAt = Number.NEGATIVE_INFINITY;
  let againTimer: ReturnType<typeof setTimeout> | undefined;
  // Encryption and decryption are async; chaining keeps both directions in order.
  let inbound: Promise<void> = Promise.resolve();
  let outbound: Promise<unknown> = Promise.resolve();

  const setStatus = (next: RemoteStatus) => {
    if (status === next) return;
    status = next;
    onStatus(next);
  };

  const scheduleReconnect = () => {
    socket = null;
    setStatus("reconnecting");
    retryTimer = setTimeout(open, reconnectDelay(attempt++));
  };

  function open() {
    if (closed) return;
    const gen = ++generation;
    const current = () => gen === generation && !closed;
    try {
      socket = socketFactory(
        url,
        {
          open: () => {
            if (!current()) return;
            attempt = 0;
            setStatus("open");
            if (role !== "presenter") void transmit({ type: "hello", role, id: helloId });
          },
          message: (data) => {
            if (current()) receive(data);
          },
          close: (code) => {
            if (!current()) return;
            if (code === SEAT_TAKEN_CLOSE && onSeatTaken) {
              stop();
              onSeatTaken();
            } else {
              scheduleReconnect();
            }
          },
        },
        seat,
      );
    } catch {
      scheduleReconnect();
    }
  }

  function receive(data: unknown) {
    if (typeof data !== "string" || data.length > API_LIMITS.maxFrameBytes) return;
    inbound = inbound
      .then(async () => {
        let frame: unknown;
        try {
          frame = JSON.parse(data);
        } catch {
          return;
        }
        const taken = await unseal(await keysPromise, frame);
        if (!taken) return;
        const { channel } = taken.lane;
        let message: RemoteMessage | null = taken.message;
        if (message.type === "part") message = await taken.lane.parts.add(message);
        // Any key holder could have sealed these under the control key.
        if (message && PRIVATE.has(message.type) && !channel) return;
        // An answer for another agent is not this participant's business.
        if (message && "to" in message && message.to !== self) return;
        if (!message || closed) return;
        if (taken.signed && role !== "presenter" && message.type === "state") {
          noteStateSender(taken.sender);
        }
        onMessage(message, channel);
      })
      // A handler that throws (a deck torn down mid-rebuild) must not reject
      // the chain: every later frame would be skipped until a reload. The
      // error is still reported, not swallowed.
      .catch(reportError);
  }

  /** The message in `frame`, if it decrypts under a key this role holds, is new, and that key may carry it. */
  async function unseal(keys: RoleKeys, frame: unknown): Promise<Taken | null> {
    if (keys.control) {
      const sealed = await decrypt(keys.control, frame, keys.verify ?? undefined);
      if (sealed) {
        // Any remote or agent could have sealed a countdown: only the presenter's signature
        // makes it the presenter window's (decision 117).
        // The same goes for the presenter's side of an agent's keys (decision 212).
        const { type } = sealed.message;
        if (
          (type === "countdown" || type === "consent") &&
          role !== "presenter" &&
          !sealed.signed
        ) {
          return null;
        }
        // An old link has no state key to check with.
        if (role === "agent" && keys.verify && !sealed.signed && PRESENTER_ONLY.has(type)) {
          const { message } = sealed;
          if (!("to" in message) || message.to === self) onUnsigned?.();
          return null;
        }
        // A signed frame from an earlier presenter connection (decision 170).
        if (sealed.signed && !epochs.accept(sealed.sender)) return null;
        return admit(lanes.control, sealed);
      }
    }
    for (const added of privateLanes) {
      const sealed = await decrypt(added.channel.open, frame, keys.verify ?? undefined);
      if (!sealed) continue;
      // The keys already say who sealed it; the signature is the rule for all the presenter answers.
      if (role !== "presenter" && !sealed.signed) return null;
      if (sealed.signed && !epochs.accept(sealed.sender)) return null;
      return admit(added, sealed);
    }
    if (!keys.view) return null;
    const sealed = await decrypt(keys.view, frame, keys.verify ?? undefined);
    if (!sealed) return null;
    // A follow link only follows: the presenter takes nothing else under the view key.
    const { message } = sealed;
    if (role === "presenter" && !(message.type === "hello" && message.role === "follower")) {
      return null;
    }
    // Any follower could have sealed it: only the presenter's signature makes a state, or the
    // laser, marks and focus view it mirrors (decision 88), true.
    if (
      role === "follower" &&
      !((message.type === "state" || message.type === "mirror") && sealed.signed)
    ) {
      return null;
    }
    // A new sender id passes the guard below, so an earlier presenter
    // connection's frames did too, at any time (decision 170).
    if (sealed.signed && !epochs.accept(sealed.sender)) return null;
    // Counters are recorded only for frames this role takes. Recording one
    // first let any view-key holder seal a frame under the presenter's sender
    // id with the largest counter, so followers dropped every real state, or
    // flood the table until the presenter's entry was evicted.
    return admit(lanes.view, sealed);
  }

  function admit(from: Lane, { message, sender, counter, signed }: Sealed): Taken | null {
    return from.guard.accept(sender, counter) ? { message, sender, signed, lane: from } : null;
  }

  /** A signed state from a sender id not among the last few: say hello again. */
  function noteStateSender(from: string) {
    if (stateSenders.includes(from)) return;
    stateSenders.push(from);
    if (stateSenders.length > STATE_SENDERS_KEPT) stateSenders.shift();
    const wait = lastAgainAt + HELLO_AGAIN_GAP_MS - Date.now();
    if (wait <= 0) sendHelloAgain();
    else againTimer ??= setTimeout(sendHelloAgain, wait);
  }

  function sendHelloAgain() {
    againTimer = undefined;
    if (closed || status !== "open" || role === "presenter") return;
    lastAgainAt = Date.now();
    void transmit({ type: "hello", role, id: helloId });
  }

  /** `message` encrypted under `key` with the next counter, as wire text; signed when this is the presenter. */
  async function seal(keys: RoleKeys, key: RoomKey, message: RemoteMessage): Promise<string> {
    const signer = keys.sign ?? undefined;
    return JSON.stringify(await encrypt(key, message, { sender, counter: ++counter }, signer));
  }

  function transmit(message: RemoteMessage, channel?: PrivateChannel): Promise<SendResult> {
    if (PRIVATE.has(message.type) && !channel) {
      return Promise.reject(new Error(`${message.type} needs a private channel.`));
    }
    const result = outbound.then(async (): Promise<SendResult> => {
      if (status !== "open" || !socket) return "not-open";
      const keys = await keysPromise;
      // State goes to followers (view key) and remotes and agents (control key). What the
      // presenter mirrors goes to followers alone: remotes and agents never receive it.
      const targets = (
        channel
          ? [channel.seal]
          : message.type === "state"
            ? [keys.view, keys.control]
            : message.type === "mirror"
              ? [keys.view]
              : [keys.control ?? keys.view]
      ).filter((key): key is RoomKey => key !== null);
      if (targets.length === 0) return "not-open";
      const frames: string[] = [];
      for (const key of targets) frames.push(await seal(keys, key, message));
      // Base64url and JSON are ASCII, so length equals bytes.
      if (frames.every((frame) => frame.length <= API_LIMITS.maxFrameBytes)) {
        if (status !== "open" || !socket) return "not-open";
        for (const frame of frames) socket.send(frame);
        return "sent";
      }
      const [key] = targets;
      const parts = await splitMessage(message, "to" in message ? message.to : PRESENTER_ID);
      if (!parts || !key || targets.length !== 1) return "too-large";
      for (const part of parts) {
        const partFrame = await seal(keys, key, part);
        if (partFrame.length > API_LIMITS.maxFrameBytes) return "too-large";
        if (status !== "open" || !socket) return "not-open";
        socket.send(partFrame);
      }
      return "sent";
    });
    outbound = result.catch(() => undefined);
    return result;
  }

  function stop() {
    if (closed) return;
    closed = true;
    generation++;
    // Guarded: the Workers runtime types (worker/room.test.ts runs this client) take no undefined.
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    if (laserTimer !== undefined) clearTimeout(laserTimer);
    if (againTimer !== undefined) clearTimeout(againTimer);
    socket?.close();
    socket = null;
    setStatus("closed");
  }

  function flushLaser() {
    laserTimer = undefined;
    if (!pendingLaser) return;
    const message = pendingLaser;
    pendingLaser = null;
    lastLaserAt = Date.now();
    void transmit(message);
  }

  Promise.all([keysPromise, seatPromise]).then(
    ([, token]) => {
      seat = token;
      open();
    },
    () => {
      closed = true;
      setStatus("closed");
    },
  );

  return {
    id: self,
    send(message, channel) {
      if (closed) return Promise.resolve("not-open");
      if (isLaser(message)) {
        const wait = lastLaserAt + LASER_INTERVAL_MS - Date.now();
        if (wait > 0) {
          pendingLaser = message;
          laserTimer ??= setTimeout(flushLaser, wait);
          return Promise.resolve("queued");
        }
        lastLaserAt = Date.now();
      } else if (isLaserOff(message)) {
        // A point still waiting would bring the laser back after it was hidden.
        if (laserTimer !== undefined) clearTimeout(laserTimer);
        laserTimer = undefined;
        pendingLaser = null;
      }
      return transmit(message, channel);
    },
    listen(channel) {
      const added = { ...lane(), channel };
      privateLanes.add(added);
      return () => privateLanes.delete(added);
    },
    close: stop,
  };
}
