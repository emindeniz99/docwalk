import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as v from "valibot";
import type { MirrorFeed } from "../annotate/mirrorFeed";
import { mirrorFrameBytes, resyncGapMs, type MirrorOp } from "../annotate/mirrorTypes";
import type { DeckController } from "../deck/controller";
import { sameCountdown, toRemoteCountdown, type Countdown } from "../presenter/pacing";
import type { LevelOption } from "../sectioning/sectionize";
import type { AgentComments } from "../comments/forAgents";
import { agentLimits, answerAgent, isAgentRequest, type AgentHostContext } from "./agent";
import { connectRoom, type RemoteStatus, type RoomConnection, type SocketFactory } from "./client";
import type { PrivateChannel } from "./consent";
import { CommentConsents, type AgentConsent } from "./consents";
import {
  createPresenterCredentials,
  formatJoinUrl,
  MAX_TITLE_CHARS,
  RoomCredentialsSchema,
  type PresenterCredentials,
} from "./crypto";
import { MAX_EPOCH } from "./replay";
import type { ConsentState, RemoteMessage } from "./types";

/**
 * The presenter's side of remote control (decision 8). The presenter's deck
 * stays the source of truth: it announces its state on join, on every slide
 * change and in answer to every step or goto (so a remote can tell that a
 * presenter is there), and applies navigation that remotes ask for.
 *
 * Agents (decision 59) may read the document and the slide list; they may
 * change the document only while the presenter has "Allow agent edits" on.
 * Both, and every step or goto, need the control key of the phone remote
 * link; the follow link carries only the view key (decision 68).
 * The switch belongs to the room and starts off, also after a reload. The
 * comments go to one agent at a time, once the presenter has allowed that
 * agent for the open document (decision 212, consents.ts).
 *
 * The countdown of the presenter window (decision 112) goes to remotes as a
 * message of its own under the control key: on every change, after the state
 * that answers a hello or opens the socket, and as null once it is gone.
 * Followers never get it. The client signs it, so a remote takes it only from
 * this tab (decision 117).
 *
 * The join links stay hidden until the presenter's socket has opened, so
 * the presenter's seat token is the first the relay sees (decision 71).
 * When the relay refuses the token anyway, the room's control seats belong
 * to someone else's key, and the presenter moves to a new room with new
 * keys instead of staying on as a follower (decision 74).
 */

/** sessionStorage key: the room survives a reload of the presenter tab, so phones stay joined. */
export const ROOM_STORAGE_KEY = "docwalk.remote-room";
/** sessionStorage key: the epoch of this tab's last connection to its room (decision 170). */
const EPOCH_STORAGE_KEY = "docwalk.remote-epoch";
/** A remote laser point disappears after this long without an update (a phone that dropped out). */
const LASER_IDLE_MS = 3000;
/** Distinct participant ids remembered per role; a hostile key holder cannot grow this without bound. */
const MAX_TRACKED = 1000;
/** An agent asking for the slide list waits at most this long for the deck to catch up with the document. */
const DECK_WAIT_MS = 10_000;
/**
 * A follower's hello (and the room reopening) makes the presenter resend the
 * mirrored marks of the current slide, this long after the state has gone
 * out (decision 88), and never before the gap the last resync earned: at
 * least 2 s, longer the more its frames cost (`resyncGapMs`, decision 103).
 */
const RESYNC_DELAY_MS = 150;
/**
 * A hello gets the state at once; the hellos that follow within this long
 * share one more state at its end, read from the deck as it is then
 * (decision 103). A change of slide still sends its state at once.
 */
const HELLO_STATE_GAP_MS = 250;

/** The title a state carries: on the map the frame's, a ### frame's too, else the slide's (decision 179). */
const stateTitle = (mapTitle: string | null | undefined, slide: { title: string }) =>
  (mapTitle || slide.title).slice(0, MAX_TITLE_CHARS);

const NO_CONSENTS: readonly AgentConsent[] = [];

interface RemoteHostOptions {
  controller: DeckController | null;
  /**
   * Share link for followers (`?src=`, `?repo=` or `#doc=`); null when the
   * document has none (too long for a link), undefined while it is being built.
   */
  docLink: string | null | undefined;
  /** The deck's slide level; followers need it to have the same section ids. Defaults to "auto". */
  level?: LevelOption;
  /** True when the Worker offers "remote" and the presenter turned remote control on. */
  enabled: boolean;
  socketFactory?: SocketFactory;
  /** The app URL join links start from; defaults to the current location. */
  base?: string;
  /** The document agents read and write; null while it loads. */
  markdown?: string | null;
  /** True for a document nothing may write (decision 215): an agent's write is refused as with edits off. */
  readOnly?: boolean;
  /** An agent's write was applied: replace the document and say who changed it. */
  onAgentEdit?: (markdown: string, name: string) => void;
  /** An agent tried to write while agent edits are off. */
  onAgentEditRefused?: (name: string) => void;
  /** The document's comments and where agents propose one (decision 212); null when there are none to share. */
  agentComments?: AgentComments | null;
  /** Boxes the place an agent points at on the current slide (decision 212). */
  onAgentPoint?: AgentHostContext["point"];
  /**
   * What the presenter mirrors to followers (decisions 88 and 106): the
   * laser, marks and the diagram, code, table and image focus views. The
   * host sends its ops to the room signed, relays a phone's laser through
   * it, and resyncs a follower that joins late.
   */
  mirror?: MirrorFeed | null;
  /**
   * The presenter window's countdown, which phone remotes show (decision
   * 112); null or undefined when there is none. The host sends durations on
   * every change and never to followers.
   */
  countdown?: Countdown | null;
  /**
   * True while the presenter is in the map view: states then say `view: "map"`,
   * and entering or leaving the map sends one (decision 150). Defaults to false.
   */
  mapView?: boolean;
  /**
   * The map's current frame id while the presenter is in the map view, null
   * until the map has reported one or while it is the column's first frame,
   * which a state leaves unnamed (decision 153). Every state says it while
   * `mapView` is true, and a change of it sends a state of its own, as a change
   * of slide does, since a step inside one column changes no slide.
   */
  mapFrame?: string | null;
  /**
   * The map's current frame and its title as they are now, read when a state is
   * built. `mapFrame` is the same frame one render later, which is too late for
   * the state a deck change sends in the task that changed both: that state
   * would name the new slide and the old frame. Without it a state reads
   * `mapFrame`.
   */
  mapNow?: () => { frame: string | null; title: string | null };
  /**
   * Takes a remote's `step` while the presenter is in the map view, in place of
   * the deck's pages: the map walks its route, and the deck follows at section
   * level (decision 152). It returns whether the map took the step; when it did
   * not (the map is not loaded or not open yet), and without a handler, the
   * step turns the deck's pages, so no press is lost.
   */
  onMapStep?: (direction: 1 | -1) => boolean;
  /**
   * A remote's `goto` took the deck to this section while the presenter is in
   * the map view: the map follows to that section's frame (decision 152). The
   * deck's own change cannot say so when it was on that section already.
   */
  onMapGoTo?: (sectionId: string) => void;
}

export interface RemoteHost {
  /** Null until the presenter's socket has opened in this room: nobody may join before it. */
  joinUrls: { remote: string; follow: string } | null;
  /** Devices that joined this session, counted once each. Departures are not reported by the relay. */
  participants: { remotes: number; followers: number; agents: number };
  /** "closed" while disabled. */
  status: RemoteStatus;
  /** The latest laser point from a remote in slide coordinates (0..1), or null when hidden. */
  laser: { x: number; y: number } | null;
  /** True when followers get no document link: too long for a link, or for the relay's frame. */
  docLinkTooLong: boolean;
  /** "Allow agent edits" for this room; off until the presenter turns it on. */
  allowAgentEdits: boolean;
  setAllowAgentEdits: (allow: boolean) => void;
  /** The agents that asked for this document's comments, and where each question stands (decision 212). */
  consents: readonly AgentConsent[];
  answerConsent: (id: string, state: ConsentState) => void;
  /** The last write an agent made in this room, for "changed by". */
  lastAgentEdit: { name: string; at: number } | null;
}

/**
 * Takes the room for this tab with a Web Lock held until the page closes.
 * A duplicated tab copies sessionStorage, room included; without the lock it
 * would join the same room as a second presenter, and every remote press
 * would move both decks. False when another tab already holds the room.
 * Memoized per room, so React's rehearsal remount in development, which asks
 * twice, gets the same answer. Without the Locks API (an insecure context)
 * the room is taken unchecked.
 */
const claims = new Map<string, Promise<boolean>>();
function claimRoom(room: string): Promise<boolean> {
  let claim = claims.get(room);
  if (!claim) {
    const locks = globalThis.navigator?.locks;
    claim = locks
      ? new Promise<boolean>((resolve) => {
          void locks
            .request(`docwalk.remote-room:${room}`, { ifAvailable: true }, (lock) => {
              resolve(lock !== null);
              // Held for the page's lifetime; a closed or reloaded tab releases it.
              return lock ? new Promise<never>(() => {}) : undefined;
            })
            .catch(() => resolve(true));
        })
      : Promise.resolve(true);
    claims.set(room, claim);
  }
  return claim;
}

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function readStoredCredentials(): PresenterCredentials | null {
  try {
    const raw = storage()?.getItem(ROOM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = v.safeParse(RoomCredentialsSchema, JSON.parse(raw));
    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
}

function storeCredentials(creds: PresenterCredentials) {
  try {
    storage()?.setItem(ROOM_STORAGE_KEY, JSON.stringify(creds));
  } catch {
    // Storage blocked: the room lasts until this tab reloads.
  }
}

const StoredEpochSchema = v.object({
  room: v.string(),
  epoch: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(MAX_EPOCH - 1)),
});

/**
 * The epoch of a new connection to `room` (decision 170): the clock, but
 * above the last epoch this tab used for the room. Followers drop signed
 * frames from an older connection than one they took, so a clock set back
 * between two connections must not make the new one look older. Storage
 * blocked: the clock alone, and the room ends with the page anyway.
 */
function nextEpoch(room: string): number {
  let floor = 0;
  try {
    const parsed = v.safeParse(
      StoredEpochSchema,
      JSON.parse(storage()?.getItem(EPOCH_STORAGE_KEY) ?? "null"),
    );
    if (parsed.success && parsed.output.room === room) floor = parsed.output.epoch + 1;
  } catch {
    // Unreadable: the clock alone.
  }
  const epoch = Math.max(Date.now(), floor);
  try {
    storage()?.setItem(EPOCH_STORAGE_KEY, JSON.stringify({ room, epoch }));
  } catch {
    // Storage blocked: see above.
  }
  return epoch;
}

export function useRemoteHost({
  controller,
  docLink,
  level = "auto",
  enabled,
  socketFactory,
  base,
  markdown = null,
  readOnly = false,
  onAgentEdit,
  onAgentEditRefused,
  agentComments = null,
  onAgentPoint,
  mirror = null,
  countdown = null,
  mapView = false,
  mapFrame = null,
  mapNow,
  onMapStep,
  onMapGoTo,
}: RemoteHostOptions): RemoteHost {
  /** Null while a new room's keys are generated (none stored, a duplicated tab, a taken seat). */
  const [creds, setCreds] = useState(readStoredCredentials);
  /** The room this tab holds (see claimRoom); nothing connects before that. */
  const [claimed, setClaimed] = useState<string | null>(null);
  /** The room whose socket has opened at least once; its join links show from then on. */
  const [opened, setOpened] = useState<string | null>(null);
  const [status, setStatus] = useState<RemoteStatus>("connecting");
  const [participants, setParticipants] = useState({ remotes: 0, followers: 0, agents: 0 });
  // Keyed by room, so a new room (a duplicated tab) starts with edits off.
  const [agentEdits, setAgentEdits] = useState<{ room: string; allow: boolean } | null>(null);
  const allowAgentEdits = creds !== null && agentEdits?.room === creds.room && agentEdits.allow;
  // Kept with the connection. Another document's comments were not agreed to (decision 212).
  const [allConsents, setAllConsents] = useState<readonly AgentConsent[]>(NO_CONSENTS);
  const openedDocument = agentComments?.document ?? 0;
  const consents = useMemo(
    () => allConsents.filter((c) => c.document === openedDocument),
    [allConsents, openedDocument],
  );
  const consentsRef = useRef<CommentConsents | null>(null);
  const [lastAgentEdit, setLastAgentEdit] = useState<RemoteHost["lastAgentEdit"]>(null);
  const [laser, setLaser] = useState<{ x: number; y: number } | null>(null);
  const [docLinkTooLong, setDocLinkTooLong] = useState(false);

  const connection = useRef<RoomConnection | null>(null);
  const controllerRef = useRef(controller);
  const docLinkRef = useRef(docLink);
  const levelRef = useRef(level);
  const mapViewRef = useRef(mapView);
  const mapFrameRef = useRef(mapFrame);
  /**
   * The frame and the title the last state begun carried, so what the deck's change
   * already sent is not sent again, and a title that comes after its frame still goes out.
   */
  const sentMapRef = useRef<{ frame: string | null; title: string | null }>({
    frame: null,
    title: null,
  });
  /** True while a remote's step or goto is applied: its one state goes out after the map and the deck have both moved. */
  const quietRef = useRef(false);
  const markdownRef = useRef(markdown);
  /** The document the current deck was built from; the slide list is stale while it differs. */
  const builtForRef = useRef(controller ? markdown : null);
  const deckWaiters = useRef(new Set<() => void>());
  const allowRef = useRef(allowAgentEdits && !readOnly);
  const commentsRef = useRef(agentComments);
  const countdownRef = useRef(countdown);
  /** What the phones were last sent: null for nothing or a cleared clock, undefined when a send did not go out. */
  const sentCountdownRef = useRef<Countdown | null | undefined>(null);
  const callbacks = useRef({
    onAgentEdit,
    onAgentEditRefused,
    onAgentPoint,
    onMapStep,
    onMapGoTo,
    mapNow,
  });
  useLayoutEffect(() => {
    if (controller !== controllerRef.current) builtForRef.current = controller ? markdown : null;
    controllerRef.current = controller;
    levelRef.current = level;
    // An applied write sets the ref at once; the prop catches up a render later.
    markdownRef.current = markdown;
    allowRef.current = allowAgentEdits && !readOnly;
    commentsRef.current = agentComments;
    countdownRef.current = countdown;
    callbacks.current = {
      onAgentEdit,
      onAgentEditRefused,
      onAgentPoint,
      onMapStep,
      onMapGoTo,
      mapNow,
    };
  });
  useEffect(() => {
    if (!controller || builtForRef.current !== markdownRef.current) return;
    for (const wake of deckWaiters.current) wake();
  });

  // Reads everything through refs, so it is stable and the connection is never restarted for it.
  const sendState = useCallback(async () => {
    const conn = connection.current;
    const deck = controllerRef.current;
    const slide = deck?.current();
    if (!conn || !deck || !slide) return;
    const link = docLinkRef.current;
    const lvl = levelRef.current;
    const map = mapViewRef.current ? callbacks.current.mapNow?.() : undefined;
    // The report as it is now wins, a null too: the prop may still hold the frame just left.
    const frame = !mapViewRef.current ? null : map ? map.frame : mapFrameRef.current;
    const title = stateTitle(map?.title, slide);
    sentMapRef.current = { frame, title };
    const state: Extract<RemoteMessage, { type: "state" }> = {
      type: "state",
      current: slide.address,
      index: slide.index,
      total: deck.slides().length,
      title,
      docLink: link ?? null,
      docLinkTooLong: link === null,
      level: typeof lvl === "object" ? [...lvl] : lvl,
      ...(mapViewRef.current ? { view: "map" as const, ...(frame === null ? {} : { frame }) } : {}),
    };
    const result = await conn.send(state);
    if (result === "too-large" && state.docLink) {
      // Navigation still works without the link, and the frame stays (decision 179);
      // the join dialog says followers need the document.
      const fallback = { ...state, docLink: null, docLinkTooLong: true };
      if ((await conn.send(fallback)) === "sent") setDocLinkTooLong(true);
    } else if (result === "sent") {
      setDocLinkTooLong(state.docLinkTooLong);
    }
  }, []);

  /**
   * Sends the countdown to the phones. A change goes out when it differs from
   * what they were sent; `again` (a hello, a reopened socket) sends it whatever
   * was sent, null included, because a phone that missed the end of a countdown
   * would keep showing it.
   */
  const sendCountdown = useCallback(async (now: Countdown | null, again: boolean) => {
    const conn = connection.current;
    if (!conn) return;
    const sent = sentCountdownRef.current;
    if (!again && sent !== undefined && sameCountdown(now, sent)) return;
    sentCountdownRef.current = now;
    const result = await conn.send({
      type: "countdown",
      countdown: now ? toRemoteCountdown(now, Date.now()) : null,
    });
    // The socket was not open: the next change or hello sends it again.
    if (result !== "sent" && sentCountdownRef.current === now) sentCountdownRef.current = undefined;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    if (!creds) {
      void createPresenterCredentials().then((fresh) => {
        if (active) setCreds(fresh);
      });
    } else if (claimed !== creds.room) {
      storeCredentials(creds);
      void claimRoom(creds.room).then((ok) => {
        if (!active) return;
        if (ok) setClaimed(creds.room);
        else setCreds(null);
      });
    }
    return () => {
      active = false;
    };
  }, [enabled, claimed, creds]);
  const room = enabled && creds !== null && claimed === creds.room ? creds : null;

  useEffect(() => {
    if (!room) return;
    const seen = {
      remote: new Set<string>(),
      follower: new Set<string>(),
      agent: new Set<string>(),
    };
    let laserTimer: ReturnType<typeof setTimeout> | undefined;
    let active = true;

    // The mirror's ops reach the room as signed `mirror` messages, under the view key only.
    const sendOp = (op: MirrorOp) => void conn.send({ type: "mirror", ...op });
    let resyncTimer: ReturnType<typeof setTimeout> | undefined;
    /** When the next resync may start: the last one's start plus the gap its frames earned. */
    let nextResyncAt = Number.NEGATIVE_INFINITY;
    const scheduleResync = () => {
      if (!mirror || resyncTimer !== undefined) return;
      const wait = Math.max(RESYNC_DELAY_MS, nextResyncAt - Date.now());
      resyncTimer = setTimeout(() => {
        resyncTimer = undefined;
        if (!active) return;
        const startedAt = Date.now();
        let cost = 0;
        mirror.resync((op) => {
          cost += mirrorFrameBytes(op);
          sendOp(op);
        });
        nextResyncAt = startedAt + resyncGapMs(cost);
      }, wait);
    };

    /** The state, then the countdown the phones may have missed (decision 112). */
    const announce = async () => {
      await sendState();
      if (active) await sendCountdown(countdownRef.current, true);
    };
    let helloStateTimer: ReturnType<typeof setTimeout> | undefined;
    let lastHelloState = Number.NEGATIVE_INFINITY;
    const answerHello = () => {
      if (helloStateTimer !== undefined) return;
      const send = () => {
        helloStateTimer = undefined;
        lastHelloState = Date.now();
        if (active) void announce();
      };
      const wait = lastHelloState + HELLO_STATE_GAP_MS - Date.now();
      if (wait > 0) helloStateTimer = setTimeout(send, wait);
      else send();
    };

    const settled = () =>
      new Promise<void>((resolve) => {
        const answer = () => {
          clearTimeout(timer);
          deckWaiters.current.delete(answer);
          resolve();
        };
        // Past the wait, the agent gets the deck as it is rather than nothing.
        const timer = setTimeout(answer, DECK_WAIT_MS);
        deckWaiters.current.add(answer);
        if (controllerRef.current && builtForRef.current === markdownRef.current) answer();
      });
    const epoch = nextEpoch(room.room);
    const openDocument = () => commentsRef.current?.document ?? 0;
    const agentContext = (channel: PrivateChannel | null): AgentHostContext => ({
      markdown: () => markdownRef.current,
      settled,
      slides: async () => {
        await settled();
        const deck = controllerRef.current;
        return { current: deck?.current()?.address ?? null, slides: deck?.slides() ?? [] };
      },
      allowEdits: () => allowRef.current,
      apply: (next, name) => {
        markdownRef.current = next;
        setLastAgentEdit({ name, at: Date.now() });
        callbacks.current.onAgentEdit?.(next, name);
      },
      refused: (name) => callbacks.current.onAgentEditRefused?.(name),
      ask: (request) => agents.ask(request, openDocument()),
      reader: () => agents.reader(channel, openDocument()),
      hasComments: () => (commentsRef.current?.key ?? null) !== null,
      comments: () => commentsRef.current?.list() ?? [],
      propose: (place, text, name) => commentsRef.current?.propose(place, text, name) ?? null,
      point: (place, name) =>
        callbacks.current.onAgentPoint
          ? callbacks.current.onAgentPoint(place, name)
          : { error: "not-shown" },
      limits,
    });
    const limits = agentLimits();
    // One request at a time: a write checks its base revision against the
    // document the previous write left, not one that is about to change.
    let agentQueue: Promise<unknown> = Promise.resolve();

    const handle = (message: RemoteMessage, channel: PrivateChannel | null) => {
      if (isAgentRequest(message)) {
        agentQueue = agentQueue
          .then(async () => {
            const reply = await answerAgent(message, agentContext(channel));
            if (!active) return;
            if ((await conn.send(reply, channel ?? undefined)) === "too-large") {
              await conn.send(
                {
                  type: "result",
                  request: message.request,
                  to: message.from,
                  ok: false,
                  error: "too-large",
                },
                channel ?? undefined,
              );
            }
          })
          .catch((error: unknown) => globalThis.reportError(error));
        return;
      }
      const deck = controllerRef.current;
      switch (message.type) {
        case "hello": {
          const ids = seen[message.role];
          if (!ids.has(message.id) && ids.size < MAX_TRACKED) {
            ids.add(message.id);
            setParticipants({
              remotes: seen.remote.size,
              followers: seen.follower.size,
              agents: seen.agent.size,
            });
          }
          answerHello();
          if (message.role === "follower") scheduleResync();
          break;
        }
        case "step":
        case "goto": {
          const mapStep = callbacks.current.onMapStep;
          // The deck's own announcement waits: on the map one press may move the frame
          // and the slide, and a state sent between the two would name the old frame.
          quietRef.current = true;
          try {
            if (message.type === "goto") {
              // On the map the map follows to the section's frame (decision 152).
              const section = deck?.goTo(message.address) ? deck.current()?.sectionId : undefined;
              if (mapViewRef.current && section !== undefined)
                callbacks.current.onMapGoTo?.(section);
            }
            // On the map the map takes the step, if it can (decision 152).
            else if (!(mapViewRef.current && mapStep?.(message.direction))) {
              if (message.direction === 1) deck?.next();
              else deck?.prev();
            }
          } finally {
            quietRef.current = false;
          }
          // One state answers every press, also one that moved nothing (the last slide,
          // an unknown address), so a remote can tell the presenter is there.
          void sendState();
          break;
        }
        case "laser":
          setLaser({ x: message.x, y: message.y });
          // A phone's laser is the presenter's laser: followers and the presenter window see it too.
          mirror?.laser(message.x, message.y);
          clearTimeout(laserTimer);
          laserTimer = setTimeout(() => {
            setLaser(null);
            mirror?.laserOff();
          }, LASER_IDLE_MS);
          break;
        case "laser-off":
          clearTimeout(laserTimer);
          setLaser(null);
          mirror?.laserOff();
          break;
        case "state":
        case "countdown":
        case "doc":
        case "slides":
        case "result":
        case "consent":
        case "comments":
        case "done":
        case "part":
        case "mirror":
          // Only the presenter announces state and answers agents; another tab claiming to is ignored.
          break;
      }
    };

    const conn = connectRoom({
      creds: room,
      role: "presenter",
      epoch,
      onMessage: (message, channel) => {
        if (active) handle(message, channel);
      },
      onStatus: (next) => {
        if (!active) return;
        setStatus(next);
        if (next === "open") {
          setOpened(room.room);
          void announce();
          // Followers that stayed may have missed marks while the socket was down.
          scheduleResync();
        }
      },
      // Someone reached the relay with a seat token first. Their room is not
      // worth keeping: a new one, with new keys and links, is.
      onSeatTaken: () => {
        if (active) setCreds(null);
      },
      ...(socketFactory ? { socketFactory } : {}),
      ...(base ? { base } : {}),
    });
    connection.current = conn;
    const agents = new CommentConsents(room.room, epoch, conn.listen, (all) => {
      if (active) setAllConsents(all);
    });
    consentsRef.current = agents;
    const stopMirror = mirror?.addSink(sendOp);
    return () => {
      active = false;
      clearTimeout(laserTimer);
      clearTimeout(resyncTimer);
      clearTimeout(helloStateTimer);
      sentCountdownRef.current = null;
      stopMirror?.();
      conn.close();
      connection.current = null;
      consentsRef.current = null;
      setAllConsents(NO_CONSENTS);
      setStatus("connecting");
      setLaser(null);
    };
  }, [room, socketFactory, base, sendState, sendCountdown, mirror]);

  // Subscribing announces the current slide at once, and again on every change,
  // including after the deck is rebuilt, the doc link changes or the presenter
  // enters or leaves the map, which changes no slide (decision 150).
  const ready = room !== null;
  useEffect(() => {
    if (!ready || !controller) return;
    docLinkRef.current = docLink;
    mapViewRef.current = mapView;
    return controller.onChange(() => {
      if (!quietRef.current) void sendState();
    });
  }, [ready, controller, docLink, mapView, sendState]);

  // Another frame of the map may change no slide and still sends a state (decision 153), and
  // so does a report that keeps the frame and brings its title (decisions 159 and 179). What
  // came with a slide change went out in that change's state already. Checked after every
  // render: `mapNow` reads a report the props may not show, such as a title alone.
  useEffect(() => {
    mapFrameRef.current = mapFrame;
    const slide = controllerRef.current?.current();
    if (!ready || !mapView || !slide) return;
    const now = callbacks.current.mapNow?.() ?? { frame: mapFrame, title: null };
    const sent = sentMapRef.current;
    // Compared as the state carries it: a frame's title equal to the slide's changes nothing.
    if (now.frame !== sent.frame || stateTitle(now.title, slide) !== sent.title) void sendState();
  });

  // A change of the countdown reaches the phones at once, also the one that ends it.
  useEffect(() => {
    if (ready) void sendCountdown(countdown, false);
  }, [ready, countdown, sendCountdown]);

  const roomId = creds?.room ?? null;
  const setAllowAgentEdits = useCallback(
    (allow: boolean) => {
      if (roomId !== null) setAgentEdits({ room: roomId, allow });
    },
    [roomId],
  );

  const answerConsent = useCallback(
    (id: string, state: ConsentState) => consentsRef.current?.answer(id, state),
    [],
  );

  const joinBase = base ?? globalThis.location.href;
  return {
    joinUrls:
      enabled && creds !== null && opened === creds.room
        ? {
            remote: formatJoinUrl(joinBase, "remote", creds),
            follow: formatJoinUrl(joinBase, "follow", creds),
          }
        : null,
    participants,
    status: enabled ? status : "closed",
    laser: enabled ? laser : null,
    docLinkTooLong,
    allowAgentEdits,
    setAllowAgentEdits,
    consents,
    answerConsent,
    lastAgentEdit,
  };
}
