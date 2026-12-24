import type { RoomConnection } from "./client";
import {
  createConsentKeys,
  deriveConsent,
  type ConsentTerms,
  type PrivateChannel,
} from "./consent";
import { randomId } from "./crypto";
import type { AgentError, ConsentState, RemoteMessage } from "./types";

/**
 * Which agents may use the comments (decision 212): the presenter's side of
 * the questions they ask. Kept in memory with one connection to the room, so
 * the room's end and a reload end every yes, and each question belongs to the
 * document that was open when it was asked. Apart from the React hook
 * (host.ts), so the rules are tested without a deck.
 */

/** Questions that wait at once, so a sender in a loop cannot bury the presenter in them. */
export const MAX_WAITING = 3;
/**
 * Agents that may ask about one opened document. Each question is one chance in
 * a million to show the code of another agent, so their number is bounded.
 */
export const MAX_ASKED = 20;

/** One agent's question as the presenter sees it. */
export interface AgentConsent {
  id: string;
  /** The agent's name, as it gave it. Plain text, and no proof of anything. */
  name: string;
  /** The code the agent shows its user too. */
  code: string;
  state: ConsentState;
  /** The opened document it is about (`AgentComments.document`). */
  document: number;
}

interface Question extends AgentConsent {
  terms: ConsentTerms;
  channel: PrivateChannel;
  forget: () => void;
}

type Ask = Extract<RemoteMessage, { type: "consent-ask" }>;

export class CommentConsents {
  private questions: Question[] = [];

  constructor(
    private readonly room: string,
    private readonly epoch: number,
    private readonly listen: RoomConnection["listen"],
    /** Told after every change, with all questions there are. */
    private readonly changed: (all: readonly AgentConsent[]) => void,
  ) {}

  /**
   * Where the question of the agent with this key stands; the first time, it is
   * put to the presenter. The key and the name count, not the id: a stranger who
   * sends the key under another name asks another question, with another code.
   */
  async ask({ request, from, name, key }: Ask, document: number): Promise<RemoteMessage> {
    const refuse = (error: AgentError): RemoteMessage => ({
      type: "result",
      request,
      to: from,
      ok: false,
      error,
    });
    const asked = () => this.questions.filter((q) => q.document === document);
    let question = asked().find((q) => q.terms.agent === key && q.name === name);
    if (!question) {
      if (asked().length >= MAX_ASKED) return refuse("questions-spent");
      if (asked().filter((q) => q.state === "waiting").length >= MAX_WAITING) {
        return refuse("questions-waiting");
      }
      // Made now that the agent's key is known: the code could be searched for otherwise.
      const { publicKey, privateKey } = await createConsentKeys();
      const terms: ConsentTerms = {
        room: this.room,
        epoch: this.epoch,
        consent: randomId(),
        name,
        agent: key,
        presenter: publicKey,
      };
      const derived = await deriveConsent(terms, "presenter", privateKey).catch(() => null);
      // A key off the curve: no agent of ours sent it.
      if (!derived) return refuse("comments-off");
      const { channel, code } = derived;
      // The questions about earlier documents were kept to here, so a request that
      // crossed the change got an answer.
      for (const q of this.questions) if (q.document !== document) q.forget();
      question = {
        id: terms.consent,
        name,
        code,
        state: "waiting",
        document,
        terms,
        channel,
        forget: this.listen(channel),
      };
      this.questions = [...asked(), question];
      this.changed(this.questions);
    }
    const { terms, state } = question;
    const { agent, presenter, consent, epoch } = terms;
    return { type: "consent", request, to: from, agent, name, presenter, consent, epoch, state };
  }

  /** The presenter's Allow, Refuse, Stop sharing or Ask again. */
  answer(id: string, state: ConsentState) {
    this.questions = this.questions.map((q) => (q.id === id ? { ...q, state } : q));
    this.changed(this.questions);
  }

  /** The name of the agent at the other end of `channel` while it may use the comments of `document`, else null. */
  reader(channel: PrivateChannel | null, document: number): string | null {
    const question = this.questions.find((q) => q.channel === channel);
    return question?.state === "allowed" && question.document === document ? question.name : null;
  }
}
