import { MAX_NOTE_CHARS, MAX_TITLE_CHARS, toBase64Url } from "./crypto";
import type { AgentComment, AgentError, AgentPlace, AgentSlide, RemoteMessage } from "./types";

/**
 * The presenter's answers to an agent (decision 59): the document, the slide
 * list and document writes. Kept apart from the React hook (host.ts) so the
 * rules are tested without a deck: a write is applied only while the
 * presenter allows agent edits, and only onto the revision the agent read
 * when it names one. Comments are given to, and a proposed one taken from,
 * an agent the presenter allowed (consents.ts); pointing needs no question,
 * like moving the slide (decision 212).
 */

const REQUESTS = [
  "doc-get",
  "doc-write",
  "slides-get",
  "consent-ask",
  "comments-get",
  "comment-add",
  "point",
] as const;
type AgentRequest = Extract<RemoteMessage, { type: (typeof REQUESTS)[number] }>;

/** Agents in a loop: proposals a minute, and the least time between two boxes on the slide. */
export const MAX_PROPOSALS_PER_MINUTE = 10;
export const POINT_GAP_MS = 1000;
/** Looking a place up reads the whole deck, also when the answer is no. */
export const MAX_POINT_LOOKUPS_PER_SECOND = 5;
/** One notice about refused edits in this long: more would only push other notices away. */
export const REFUSED_NOTICE_GAP_MS = 10_000;

/** Runs `work` unless `max` runs that did something fell within the last `perMs`. */
class RateLimit {
  private times: number[] = [];
  constructor(
    private readonly max: number,
    private readonly perMs: number,
    private readonly now: () => number,
  ) {}
  /** A refused request shows the presenter nothing, so it does not count. */
  run(work: () => PointRefusal | null): PointRefusal | null {
    const now = this.now();
    this.times = this.times.filter((at) => at > now - this.perMs);
    if (this.times.length >= this.max) return { error: "too-many" };
    const refusal = work();
    if (!refusal) this.times.push(now);
    return refusal;
  }
}

/** The room's limits: every agent shares them, since a `from` can be made up. */
export const agentLimits = (now: () => number = Date.now) => ({
  proposals: new RateLimit(MAX_PROPOSALS_PER_MINUTE, 60_000, now),
  points: new RateLimit(1, POINT_GAP_MS, now),
  lookups: new RateLimit(MAX_POINT_LOOKUPS_PER_SECOND, 1000, now),
  notices: new RateLimit(1, REFUSED_NOTICE_GAP_MS, now),
});

/** Why the presenter's tab did not box a place, and with `elsewhere` the slide that shows it. */
export interface PointRefusal {
  error: AgentError;
  at?: string;
}

export interface AgentHostContext {
  /** The presenter's document, or null while it loads. */
  markdown(): string | null;
  /** The rendered deck; resolves once the deck shows the current document. */
  slides(): Promise<{ current: string | null; slides: AgentSlide[] }>;
  /** The "Allow agent edits" switch for this room. */
  allowEdits(): boolean;
  /** Replaces the document; `name` is the agent the presenter is told about. */
  apply(markdown: string, name: string): void;
  /** A write arrived while edits are off. */
  refused(name: string): void;
  /** Resolves once the deck shows the current document, or after a wait. */
  settled(): Promise<void>;
  /** Puts an agent's question about the comments to the presenter, or says where it stands. */
  ask(request: Extract<RemoteMessage, { type: "consent-ask" }>): Promise<RemoteMessage>;
  /** The name of the agent this request came from while the presenter lets it use the comments, else null. */
  reader(): string | null;
  /** False while the document can have no comments: they load, or this browser cannot keep any. */
  hasComments(): boolean;
  comments(): AgentComment[];
  /** Holds a proposed comment for the presenter; null when it waits now. */
  propose(place: AgentPlace, text: string, name: string): AgentError | null;
  /** Boxes a place on the current slide; null when it shows now. */
  point(place: AgentPlace, name: string): PointRefusal | null;
  limits: ReturnType<typeof agentLimits>;
}

const encoder = new TextEncoder();

/**
 * The document's revision: 16 bytes of its SHA-256, base64url. A hash, not a
 * counter, so an agent and a reloaded presenter tab agree on it without
 * either remembering anything.
 */
export async function revisionOf(markdown: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(markdown));
  return toBase64Url(new Uint8Array(digest, 0, 16));
}

export function isAgentRequest(message: RemoteMessage): message is AgentRequest {
  return (REQUESTS as readonly string[]).includes(message.type);
}

/** The presenter's reply to `request`. */
export async function answerAgent(
  request: AgentRequest,
  ctx: AgentHostContext,
): Promise<RemoteMessage> {
  const reply = { request: request.request, to: request.from };
  const refuse = (refusal: PointRefusal): RemoteMessage => ({
    type: "result",
    ...reply,
    ok: false,
    ...refusal,
  });
  switch (request.type) {
    case "doc-get": {
      const markdown = ctx.markdown();
      if (markdown === null) return { type: "result", ...reply, ok: false, error: "no-document" };
      return { type: "doc", ...reply, markdown, revision: await revisionOf(markdown) };
    }
    case "slides-get": {
      const { current, slides } = await ctx.slides();
      return {
        type: "slides",
        ...reply,
        current,
        slides: slides.map((s) => ({
          address: s.address,
          title: s.title.slice(0, MAX_TITLE_CHARS),
          note: s.note === null ? null : s.note.slice(0, MAX_NOTE_CHARS),
        })),
      };
    }
    case "doc-write": {
      const off = (): RemoteMessage => {
        ctx.limits.notices.run(() => {
          ctx.refused(request.name);
          return null;
        });
        return { type: "result", ...reply, ok: false, error: "edits-off" };
      };
      if (!ctx.allowEdits()) return off();
      const markdown = ctx.markdown();
      if (markdown === null) return { type: "result", ...reply, ok: false, error: "no-document" };
      const seen = request.base === null || request.base === (await revisionOf(markdown));
      // The presenter may have opened something else while the hash was computed.
      if (!ctx.allowEdits()) return off();
      if (!seen || ctx.markdown() !== markdown) {
        return { type: "result", ...reply, ok: false, error: "conflict" };
      }
      ctx.apply(request.markdown, request.name);
      return { type: "result", ...reply, ok: true, revision: await revisionOf(request.markdown) };
    }
    case "consent-ask":
      return ctx.hasComments() ? ctx.ask(request) : refuse({ error: "no-document" });
    case "comments-get":
    case "comment-add": {
      // The answer is read after the wait, so a yes taken back meanwhile shares nothing.
      await ctx.settled();
      const name = ctx.reader();
      if (name === null) return refuse({ error: "comments-off" });
      if (!ctx.hasComments()) return refuse({ error: "no-document" });
      if (request.type === "comments-get") {
        return { type: "comments", ...reply, comments: ctx.comments() };
      }
      const refusal = ctx.limits.proposals.run(() => {
        const error = ctx.propose(request.place, request.text, name);
        return error && { error };
      });
      return refusal ? refuse(refusal) : { type: "done", ...reply };
    }
    case "point": {
      await ctx.settled();
      const refusal =
        ctx.limits.lookups.run(() => null) ??
        ctx.limits.points.run(() => ctx.point(request.place, request.name));
      return refusal ? refuse(refusal) : { type: "done", ...reply };
    }
  }
}
