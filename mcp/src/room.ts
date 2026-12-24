import { connectRoom, type RemoteStatus, type SocketFactory } from "../../src/remote/client.ts";
import { createConsentKeys, deriveConsent, type PrivateChannel } from "../../src/remote/consent.ts";
import { parseJoinFragment, randomId } from "../../src/remote/crypto.ts";
import type {
  AgentComment,
  AgentError,
  AgentPlace,
  AgentSlide,
  RemoteMessage,
  RoomCredentials,
} from "../../src/remote/types.ts";
import { SECTION_ID } from "../../src/url/sectionId.ts";

/**
 * The agent's seat in a docwalk room (decision 59). It joins with the phone
 * remote link, so it uses the same client, control key and checks as the
 * app (../../src/remote): the relay sees ciphertext only. The follow link
 * holds only the view key, which reads no document and steers nothing
 * (decision 68), so it is refused up front. Requests are
 * matched to answers by a random id; nothing is queued while the socket is
 * down, so a request made then fails with a message the agent can act on.
 *
 * The comments need the presenter's yes for this very process (decision 212):
 * it holds a key pair of its own, and before each request about comments it
 * asks where its question stands. The first answer has the code to show the
 * user; after a yes, request and answer travel under keys that only the
 * presenter's tab and this process hold.
 */

export type RoomState = Extract<RemoteMessage, { type: "state" }>;

/** How long a request waits for the room to open and the presenter to answer. */
export const REQUEST_TIMEOUT_MS = 15_000;
/**
 * How long a goto keeps listening after a state that is not at its target.
 * The presenter broadcasts state on every slide change and every hello, so a
 * state already on its way can arrive before the answer to the goto.
 */
export const GOTO_SETTLE_MS = 1000;

/** True when `state` shows `address`: that slide, or a page of that section. */
export function isAt(state: RoomState, address: string): boolean {
  return state.current === address || state.current.startsWith(`${address}/`);
}

const ERROR_TEXT: Record<AgentError, string> = {
  "edits-off":
    'The presenter has not allowed agent edits. Ask them to switch on "Allow agent edits" in docwalk\'s Remote control dialog, then try again.',
  conflict:
    "The document changed since you read it. Call get_document again and make your edit on the new text.",
  "no-document":
    "The presenter's document is still loading. Try again in a moment. If it stays so for the comments, the presenter's browser cannot keep any for this document, or the presenter shows a folder's files as one deck, whose comments belong to the files.",
  "too-large": "The document is over docwalk's 2 MB limit, or the comments are too long to send.",
  "comments-off":
    "The presenter stopped sharing the comments with you, or opened another document. Call this tool again to ask for the document that is open now.",
  "no-place":
    "The document has no such place. A heading's id is its GitHub anchor (`## Retry budget` is retry-budget, a second one retry-budget-1), a node's id is the one written in the Mermaid source, and diagrams and code blocks are counted from 1 under their heading. Comments attach to a heading or a node only.",
  elsewhere: "That place is on another slide than the one the presenter shows.",
  "not-shown":
    "The presenter is not showing the slide now: the map, the document view, a whiteboard or a zoomed-in block is up. Nothing was pointed at.",
  "too-many":
    "Too many at once. Pointing works once a second; at most ten comments a minute can be proposed and twenty can wait for the presenter.",
  "questions-waiting":
    "docwalk did not ask the presenter: three questions about the comments wait already, which is as many as may. Some can be from earlier runs of this agent, since each run asks anew. Ask the presenter to open Remote control in docwalk and to press Refuse on every question whose code no agent of theirs shows. Then call this tool again.",
  "questions-spent":
    "docwalk did not ask the presenter: twenty questions about the comments of this document were put already, and it takes no more, also after they are refused. Ask the presenter to open the document again, or to reload the page and open Remote control again: that starts over, and ends every yes given so far. If strangers used the questions up, a new tab has a new room and a new phone remote link, which you then need.",
  declined: "The presenter dropped this comment before. Do not propose it again.",
};

/** What the tools of decision 212 add when nobody answers: an older app drops their requests. */
const MAYBE_OLD = " It may also be older than this tool: ask the presenter to reload docwalk.";

/** A failure the agent should read: the presenter refused, or nobody answered. */
export class RoomError extends Error {
  constructor(
    message: string,
    readonly code: AgentError | "timeout" | "unsigned" | "waiting" | "refused",
  ) {
    super(message);
    this.name = "RoomError";
  }
}

/** Everything the presenter sends an agent is signed: an older app's answer looks like a stranger's. */
const UNSIGNED_TEXT =
  "An answer came without the presenter's signature, so it was dropped. The presenter's docwalk may be older than this tool: ask them to reload docwalk and open Remote control again. If it goes on after that, someone else who has the phone remote link is answering: ask the presenter to open docwalk in a new tab and to give you the new link.";

/** What the agent passes on to its user: who is asking, the code, and what each answer means. */
const waitingText = (name: string, code: string) =>
  `Code: ${code}

The presenter has not allowed this yet, so nothing was read or sent. Show your user the code exactly as it is here, and this:

docwalk asks whether “${name}” may read the comments of the open document. Press Allow in docwalk only if it shows this same code. If it shows another code for this name, press Refuse: an earlier run of this agent is asking, or someone else who has the phone remote link.
docwalk asks in its Remote control dialog, and not while slides are presented.

Call this tool again once your user has answered.`;

const REFUSED_TEXT =
  "The presenter does not let you use the comments of this document. Do not ask again; they can still allow it in docwalk's Remote control dialog.";

/** The room in a join link (`…#room=<id>&k=<key>&p=<state key>` or `…&v=<key>`) and the origin its relay lives on. */
export function parseJoinLink(link: string): { creds: RoomCredentials; base: string } | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const creds = parseJoinFragment(url.hash);
  return creds ? { creds, base: url.href } : null;
}

export interface RoomAgentOptions {
  link: string;
  socketFactory?: SocketFactory;
  timeoutMs?: number;
  /** Overrides GOTO_SETTLE_MS, for tests. */
  gotoSettleMs?: number;
  /** Called on every connection status change, for logging. */
  onStatus?: (status: RemoteStatus) => void;
}

interface Pending {
  /** An answer for this agent came unsigned while this waited. */
  unsigned: boolean;
  /** True when `message` is the answer; `answer` settles the wait with another message later. */
  accept: (message: RemoteMessage, answer: (reply: RemoteMessage) => void) => boolean;
  resolve: (message: RemoteMessage) => void;
}

export class RoomAgent {
  /** The presenter's latest announced slide, or null before the first. */
  state: RoomState | null = null;
  private status: RemoteStatus = "connecting";
  private readonly pending = new Set<Pending>();
  private readonly opened = new Set<() => void>();
  private readonly conn;
  /** This process's own keys for the comments; the private one never leaves it. */
  private readonly keys = createConsentKeys();
  /** What this agent asked last: the key and the name an answer must give back. */
  private asked = { key: "", name: "" };
  /** The keys and the code of the question asked last, by its id. */
  private consent: {
    id: string;
    ready: Promise<{ channel: PrivateChannel; code: string }>;
    stop: () => void;
  } | null = null;
  /** False for a link without the state key, which cannot check the presenter's signature. */
  private readonly verifies: boolean;
  private readonly room: string;
  private readonly timeoutMs: number;
  private readonly gotoSettleMs: number;

  constructor({
    link,
    socketFactory,
    timeoutMs = REQUEST_TIMEOUT_MS,
    gotoSettleMs = GOTO_SETTLE_MS,
    onStatus,
  }: RoomAgentOptions) {
    const parsed = parseJoinLink(link);
    if (!parsed) {
      throw new Error(
        "That is not a docwalk join link. Copy the phone remote link from the Remote control dialog: it ends in #room=…&k=….",
      );
    }
    if (parsed.creds.key === null) {
      throw new Error(
        "That is the follow along link, which can only watch the deck. Copy the phone remote link from the Remote control dialog: it ends in #room=…&k=….",
      );
    }
    this.verifies = parsed.creds.verify != null;
    this.room = parsed.creds.room;
    this.timeoutMs = timeoutMs;
    this.gotoSettleMs = gotoSettleMs;
    this.conn = connectRoom({
      // The link's public state key lets the agent tell the presenter's states apart (decision 118).
      creds: {
        room: parsed.creds.room,
        key: parsed.creds.key,
        view: null,
        verify: parsed.creds.verify ?? null,
      },
      role: "agent",
      base: parsed.base,
      ...(socketFactory ? { socketFactory } : {}),
      onStatus: (status) => {
        this.status = status;
        onStatus?.(status);
        if (status === "open") for (const wake of this.opened) wake();
      },
      onMessage: (message) => this.receive(message),
      onUnsigned: () => {
        for (const entry of this.pending) entry.unsigned = true;
      },
    });
  }

  async getDocument(): Promise<{ markdown: string; revision: string }> {
    const reply = await this.request((request) => ({
      type: "doc-get",
      request,
      from: this.conn.id,
    }));
    if (reply.type !== "doc") throw failure(reply);
    return { markdown: reply.markdown, revision: reply.revision };
  }

  /** Replaces the document; `base` is the revision the edit started from, when known. */
  async writeDocument(
    markdown: string,
    { name, base }: { name: string; base: string | null },
  ): Promise<{ revision: string }> {
    const reply = await this.request((request) => ({
      type: "doc-write",
      request,
      from: this.conn.id,
      name,
      markdown,
      base,
    }));
    if (reply.type !== "result" || !reply.ok) throw failure(reply);
    return { revision: reply.revision };
  }

  async listSlides(): Promise<{ current: string | null; slides: AgentSlide[] }> {
    const reply = await this.request((request) => ({
      type: "slides-get",
      request,
      from: this.conn.id,
    }));
    if (reply.type !== "slides") throw failure(reply);
    return { current: reply.current, slides: reply.slides };
  }

  /** The open comments, once the presenter allowed this agent (decision 212); `name` is what they are asked about. */
  async listComments(name: string): Promise<AgentComment[]> {
    const channel = await this.allowed(name);
    const reply = await this.request(
      (request) => ({ type: "comments-get", request, from: this.conn.id }),
      { channel },
    );
    if (reply.type !== "comments") throw failure(reply);
    return reply.comments;
  }

  /** Offers the presenter a comment. Resolves once it waits in their panel, not once they answer. */
  async proposeComment(place: AgentPlace, text: string, name: string): Promise<void> {
    const channel = await this.allowed(name);
    const reply = await this.request(
      (request) => ({ type: "comment-add", request, from: this.conn.id, place, text }),
      { channel },
    );
    if (reply.type !== "done") throw failure(reply);
  }

  /**
   * The keys for the comments, when the presenter allowed this agent for the open document;
   * else throws what the agent tells its user. Asked every time: after a reload or in another
   * document the presenter's tab has a new question, with a new code.
   */
  private async allowed(name: string): Promise<PrivateChannel> {
    if (!this.verifies) {
      throw new Error(
        "This join link is too old to check who answers about the comments. Copy the phone remote link again: it ends in &p=….",
      );
    }
    const { publicKey, privateKey } = await this.keys;
    this.asked = { key: publicKey, name };
    const reply = await this.request(
      (request) => ({ type: "consent-ask", request, from: this.conn.id, name, key: publicKey }),
      { unanswered: MAYBE_OLD },
    );
    if (reply.type !== "consent") throw failure(reply);
    if (this.consent?.id !== reply.consent) {
      this.consent?.stop();
      const ready = deriveConsent({ ...reply, room: this.room }, "agent", privateKey);
      const consent = { id: reply.consent, ready, stop: () => {} };
      this.consent = consent;
      await ready.then(({ channel }) => (consent.stop = this.conn.listen(channel)));
    }
    const { channel, code } = await this.consent.ready;
    if (reply.state === "waiting") throw new RoomError(waitingText(name, code), "waiting");
    if (reply.state === "refused") throw new RoomError(REFUSED_TEXT, "refused");
    return channel;
  }

  /** Boxes a place on the slide the presenter shows, for a few seconds. */
  async pointAt(place: AgentPlace, name: string): Promise<void> {
    const reply = await this.request(
      (request) => ({ type: "point", request, from: this.conn.id, name, place }),
      { unanswered: MAYBE_OLD },
    );
    if (reply.type !== "done") throw failure(reply);
  }

  /**
   * Asks the presenter to show `address`; resolves with the slide it shows
   * afterwards. The presenter answers every goto with its state, moved or
   * not, but the state is not matched to the request: a broadcast already in
   * flight can arrive first. So a state at the target answers at once, and a
   * state elsewhere answers only when no other state follows it for
   * `gotoSettleMs` (an address the deck does not have).
   */
  goTo(address: string): Promise<RoomState> {
    return this.move({ type: "goto", address }, (state) => isAt(state, address));
  }

  /**
   * The phone remote's Next (1) or Previous (-1), which the presenter takes
   * from any holder of the control key (decisions 152 and 179): the next or
   * previous page on the slides, or frame while the presenter shows the map.
   * Resolves with the state afterwards, by goTo's rule: a state at another
   * slide or frame than before answers at once, and one at the same place
   * (a step at either end, or a broadcast in flight) only when no other
   * follows it. The first state an agent ever hears counts as "before".
   */
  step(direction: 1 | -1): Promise<RoomState> {
    let from = this.state;
    return this.move({ type: "step", direction }, (state) => {
      if (from) return state.current !== from.current || state.frame !== from.frame;
      from = state;
      return false;
    });
  }

  /** Sends a goto or a step; resolves with the first state that `arrived` accepts, or the last one once `gotoSettleMs` pass with no other. */
  private async move(
    message: Extract<RemoteMessage, { type: "goto" | "step" }>,
    arrived: (state: RoomState) => boolean,
  ): Promise<RoomState> {
    await this.whenOpen();
    let settle: ReturnType<typeof setTimeout> | undefined;
    const answer = this.wait((m, settleWith) => {
      if (m.type !== "state") return false;
      clearTimeout(settle);
      if (arrived(m)) return true;
      settle = setTimeout(() => settleWith(m), this.gotoSettleMs);
      return false;
    });
    try {
      await this.conn.send(message);
      return (await answer) as RoomState;
    } finally {
      clearTimeout(settle);
    }
  }

  close() {
    this.conn.close();
  }

  private receive(message: RemoteMessage) {
    if (message.type === "state") this.state = message;
    // The presenter answered another key or name: a stranger asked with this agent's ids.
    if (
      message.type === "consent" &&
      (message.agent !== this.asked.key || message.name !== this.asked.name)
    ) {
      return;
    }
    for (const entry of this.pending) {
      if (entry.accept(message, entry.resolve)) entry.resolve(message);
    }
  }

  private async request(
    build: (request: string) => RemoteMessage,
    { unanswered = "", channel }: { unanswered?: string; channel?: PrivateChannel } = {},
  ): Promise<RemoteMessage> {
    await this.whenOpen();
    const id = randomId();
    const answer = this.wait((m) => "request" in m && m.request === id && "to" in m, unanswered);
    const sent = await this.conn.send(build(id), channel);
    if (sent === "too-large") throw new RoomError(ERROR_TEXT["too-large"], "too-large");
    return answer;
  }

  private wait(accept: Pending["accept"], unanswered = ""): Promise<RemoteMessage> {
    return new Promise((resolve, reject) => {
      const entry: Pending = {
        unsigned: false,
        accept,
        resolve: (message) => {
          clearTimeout(timer);
          this.pending.delete(entry);
          resolve(message);
        },
      };
      const timer = setTimeout(() => {
        this.pending.delete(entry);
        if (entry.unsigned) return reject(new RoomError(UNSIGNED_TEXT, "unsigned"));
        reject(
          new RoomError(
            `The presenter did not answer. Check that the docwalk tab that opened the room is still open and its Remote control is on.${unanswered}`,
            "timeout",
          ),
        );
      }, this.timeoutMs);
      this.pending.add(entry);
    });
  }

  private whenOpen(): Promise<void> {
    if (this.status === "open") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const wake = () => {
        clearTimeout(timer);
        this.opened.delete(wake);
        resolve();
      };
      const timer = setTimeout(() => {
        this.opened.delete(wake);
        reject(
          new RoomError(
            "Could not reach the docwalk room. Check the join link and the network; the presenter may have closed the room.",
            "timeout",
          ),
        );
      }, this.timeoutMs);
      this.opened.add(wake);
    });
  }
}

/** `<section id>/<page>`, as list_slides writes it. */
function isSlideAddress(at: string | undefined): at is string {
  const [section, page, ...rest] = (at ?? "").split("/");
  return rest.length === 0 && SECTION_ID.test(section ?? "") && /^\d{1,5}$/.test(page ?? "");
}

function failure(reply: RemoteMessage): RoomError {
  if (reply.type === "result" && !reply.ok) {
    // Any holder of the link can send this answer, so only an address goes on to the model.
    const go =
      reply.error !== "elsewhere"
        ? ""
        : isSlideAddress(reply.at)
          ? ` Call goto_slide with "${reply.at}" first.`
          : " Find it with list_slides and call goto_slide first.";
    return new RoomError(ERROR_TEXT[reply.error] + go, reply.error);
  }
  return new RoomError("The presenter sent an unexpected answer.", "timeout");
}
