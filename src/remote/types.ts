/**
 * Remote control and followers (decision 8, moved into v1 on 2026-11-05).
 *
 * A presenter opens a room; phones join as remotes, other devices as
 * followers, by QR code or link: `<origin>/?view=remote#room=<id>&k=<key>&p=<state key>` or
 * `?view=follow#room=<id>&v=<key>&p=<state key>`. The keys never reach the server: they live
 * in the URL fragment. The control key (`k`) steers the deck and reads and
 * writes the document; the view key (`v`) only follows (decision 68). Every
 * frame on the wire is an `EncryptedFrame`; the
 * relay (worker/) only forwards bytes. The document itself is never sent:
 * followers load it from the share link (`?src=`, `?repo=` or `#doc=`), which
 * the presenter includes in its `hello`.
 *
 * The presenter also sends the countdown of its presenter window to remotes
 * (decision 112), under the control key only, signed like `state` (decision 117).
 *
 * The presenter also mirrors its laser, pen marks and diagram focus view to
 * followers (decision 88): `mirror` messages, signed like `state`.
 *
 * Agents (decision 59) are the exception: a local MCP server (`mcp/`) joins
 * with a room's link and asks the presenter for the document, the slide list,
 * or a document write. Those messages are addressed (`from` on a request,
 * `to` on its answer) and can be larger than a relay frame, so they travel as
 * encrypted `part`s (src/remote/parts.ts). The presenter applies a write only
 * while "Allow agent edits" is on. The comments go to the agents the presenter
 * allows one by one: those requests and answers travel under a key that one
 * agent and the presenter share, not under the control key (decision 212).
 */

import type { MirrorOp } from "../annotate/mirrorTypes";
import type { RemoteCountdown } from "../presenter/pacing";
import type { HeadingDepth } from "../sectioning/sectionize";

/** Plaintext messages, encrypted before sending. */
export type RemoteMessage =
  /** Presenter -> all: where the deck is. Sent on join and on every change. */
  | {
      type: "state";
      current: string;
      index: number;
      total: number;
      title: string;
      /** Share link a follower opens to load the same document; null while it is being built. */
      docLink: string | null;
      /** True when the presenter has no link to send: the document is too long for a link or for the relay. */
      docLinkTooLong: boolean;
      /** The presenter's slide level: section ids, and so addresses, depend on it. */
      level: "auto" | HeadingDepth | HeadingDepth[];
      /**
       * "map" while the presenter is in the map view; absent on slides, which is
       * also how a page built before the field reads every state (decision 150).
       * `current` stays the slide address either way. A later build may send
       * another short lowercase name; a follower that does not know it shows
       * slides and says so (decision 172).
       */
      view?: string;
      /**
       * The presenter's current frame on the map: its id, the heading anchor of
       * the map's plan (decision 153). Present only while `view` is "map" and
       * the map has reported one that is not the frame `current`'s
       * section opens on its own (a column's first frame names none, so its
       * state reads as before); `current` stays the slide address. A
       * receiver reads it only while the state says map, compares it only with
       * its own frame ids, and drops one that does not parse while keeping the
       * rest of the state. A page built before the field strips it.
       */
      frame?: string;
    }
  /**
   * Presenter -> remotes and agents: the presenter window's countdown, or null
   * once it is gone (decision 112). Durations only, under the control key: a
   * follow link never receives it, and a phone counts on from its own clock.
   * Signed by the presenter; a remote drops one that does not verify (decision 117).
   */
  | { type: "countdown"; countdown: RemoteCountdown | null }
  /** Remote -> presenter: next/previous slide. */
  | { type: "step"; direction: 1 | -1 }
  /** Remote -> presenter: jump to an address. */
  | { type: "goto"; address: string }
  /** Remote -> presenter: laser position in slide coordinates (0..1), or null to hide. */
  | { type: "laser"; x: number; y: number }
  | { type: "laser-off" }
  /**
   * Any -> presenter: announce a participant and ask for state. Sent on every
   * (re)connect; `id` is random per page load, so the presenter can count
   * devices without a reconnect counting twice.
   */
  | { type: "hello"; role: "remote" | "follower" | "agent"; id: string }
  /** Agent -> presenter: send me the document. `from` is the agent's hello id. */
  | { type: "doc-get"; request: string; from: string }
  /** Presenter -> one agent: the document and its revision (a hash of the text). */
  | { type: "doc"; request: string; to: string; markdown: string; revision: string }
  /**
   * Agent -> presenter: replace the document. `name` is shown to the presenter
   * as the author; `base`, when set, is the revision the agent edited, and the
   * write is refused when the document changed since.
   */
  | {
      type: "doc-write";
      request: string;
      from: string;
      name: string;
      markdown: string;
      base: string | null;
    }
  /** Agent -> presenter: send me the slide list. */
  | { type: "slides-get"; request: string; from: string }
  /** Presenter -> one agent: the deck as it is rendered now, notes included. */
  | {
      type: "slides";
      request: string;
      to: string;
      current: string | null;
      slides: AgentSlide[];
    }
  /** Presenter -> one agent: the outcome of a `doc-write`, or why a request failed. */
  | { type: "result"; request: string; to: string; ok: true; revision: string }
  | {
      type: "result";
      request: string;
      to: string;
      ok: false;
      error: AgentError;
      /** With `elsewhere`: the address of the slide that shows the place. */
      at?: string;
    }
  /**
   * Agent -> presenter: may I use the comments (decision 212)? `key` is the agent's
   * public key for this run and `name` is shown to the presenter. Asked again before
   * every request about comments: the answer says where the question stands.
   */
  | { type: "consent-ask"; request: string; from: string; name: string; key: string }
  /**
   * Presenter -> one agent: where its question stands, and what both derive their
   * keys and the code from (consent.ts). Signed; an agent drops an unsigned one.
   */
  | {
      type: "consent";
      request: string;
      to: string;
      /** The agent's key, given back: the answer to another key is not this agent's. */
      agent: string;
      /** The agent's name as the question shows it, given back for the same reason. */
      name: string;
      /** The presenter's key, made for this question once the agent's was known. */
      presenter: string;
      /** The question's id: one agent, one opened document. */
      consent: string;
      /** The epoch of the presenter's connection (decision 170). */
      epoch: number;
      state: ConsentState;
    }
  /** Agent -> presenter, private: send me the open comments (decision 212). */
  | { type: "comments-get"; request: string; from: string }
  /** Presenter -> one agent, private: the open comments. */
  | { type: "comments"; request: string; to: string; comments: AgentComment[] }
  /** Agent -> presenter, private: offer this comment; it waits until the presenter adds or drops it. */
  | {
      type: "comment-add";
      request: string;
      from: string;
      place: AgentPlace;
      text: string;
    }
  /** Agent -> presenter: box this place on the current slide for a moment. */
  | { type: "point"; request: string; from: string; name: string; place: AgentPlace }
  /** Presenter -> one agent: the proposal waits, or the place is boxed. */
  | { type: "done"; request: string; to: string }
  /** One piece of a message too large for a relay frame, for one participant (parts.ts). */
  | { type: "part"; to: string; id: string; seq: number; total: number; data: string }
  /**
   * Presenter -> followers: the presenter's laser, pen marks or diagram focus
   * view (decision 88). Sent under the view key, signed like `state`; a
   * follower takes it only with a valid signature.
   */
  | ({ type: "mirror" } & MirrorOp);

/** An agent's question about the comments: unanswered, allowed, or refused (also after a yes was taken back). */
export const CONSENT_STATES = ["waiting", "allowed", "refused"] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];

/** One slide as an agent sees it. `note` is the slide's diagnostic (overflow, diagram error). */
export interface AgentSlide {
  address: string;
  title: string;
  note: string | null;
}

/**
 * A place in the document as an agent names it (decision 212), readable from
 * the Markdown: a heading's anchor (`""` above the first heading), the
 * number of a diagram or code block under that heading, a node id from the
 * Mermaid source, a line of the code block. Numbers start at 1.
 */
export interface AgentPlace {
  heading: string;
  diagram?: number;
  node?: string;
  code?: number;
  line?: number;
  /** The words a comment is about, when it is on selected words (decision 208). */
  quote?: string;
}

/** An open comment as an agent sees it: no name, no time, no id. */
export interface AgentComment {
  place: AgentPlace;
  /** True when the place is no longer in the document. */
  orphaned: boolean;
  text: string;
}

/**
 * Why the presenter refused an agent's request:
 * - `edits-off`: "Allow agent edits" is off in the remote dialog.
 * - `conflict`: the document changed since the revision the agent edited.
 * - `no-document`: the presenter's document is still loading.
 * - `too-large`: the answer or the write is over the size limits.
 * - `comments-off`: the presenter does not let this agent use the comments of this document (now).
 * - `no-place`: the document has no such place, or a comment cannot attach to it.
 * - `elsewhere`: the place is on another slide than the one showing.
 * - `not-shown`: no slide is showing (the map, the document view, a whiteboard, a focus view).
 * - `too-many`: over the rate limit, or too many proposals wait already.
 * - `questions-waiting`: as many agents ask about the comments as may at once; an answer to one makes room.
 * - `questions-spent`: as many asked about this opened document as ever may.
 * - `declined`: the presenter dropped this proposal before.
 */
export const AGENT_ERRORS = [
  "edits-off",
  "conflict",
  "no-document",
  "too-large",
  "comments-off",
  "no-place",
  "elsewhere",
  "not-shown",
  "too-many",
  "questions-waiting",
  "questions-spent",
  "declined",
] as const;
export type AgentError = (typeof AGENT_ERRORS)[number];

/**
 * The frame id the room's state names (decision 153): the map's current frame
 * unless it is the one its section's address alone opens (`head`), which a
 * state reads as it does without a frame. Null before the map has reported. Here, not in `src/map/`, so the shell does not load the map's code for it.
 */
export function roomFrame(report: { frame: string; head: boolean } | null): string | null {
  return report === null || report.head ? null : report.frame;
}

/** The recipient id of messages for the presenter, which sends no hello. */
export const PRESENTER_ID = "presenter";

/**
 * The close code the relay (worker/room.ts) ends a socket with when its seat
 * token is not the room's: someone else's key holds the control seats
 * (decision 74). In the 4000-4999 range the WebSocket protocol leaves to applications.
 */
export const SEAT_TAKEN_CLOSE = 4409;

/** What travels over the WebSocket: AES-GCM ciphertext and its IV, base64url. */
export interface EncryptedFrame {
  v: 2;
  iv: string;
  data: string;
}

/**
 * A room and the keys a participant holds, each a raw 256-bit AES-GCM key,
 * base64url. The presenter holds both; a remote link carries only `key`, a
 * follow link `view` and `verify`.
 */
export interface RoomCredentials {
  room: string;
  /** Control key: steer the deck, read and write the document (`k=`). */
  key: string | null;
  /** View key: receive the presenter's state and say hello as a follower (`v=`). */
  view: string | null;
  /** Public state key (`p=`): a follower takes only state signed with its private half (decision 73). */
  verify?: string | null;
  /** Private state key: only the presenter holds it, to sign its state. */
  sign?: string | null;
}
