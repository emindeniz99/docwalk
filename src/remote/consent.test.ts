import { describe, expect, test } from "vitest";
import { createConsentKeys, deriveConsent, type ConsentTerms } from "./consent";
import { decrypt, encrypt, randomId } from "./crypto";
import type { RemoteMessage } from "./types";

/**
 * The keys an agent and the presenter share for the comments (decision 212).
 * Every holder of the phone remote link sees both public keys, so what these
 * tests hold is that only the two private keys open a message, that nothing
 * agreed to once opens anything else, and that the code is one per pair.
 */

const MESSAGE: RemoteMessage = {
  type: "slides-get",
  request: "AskAskAskAsk",
  from: "AgentAgentAg",
};
const SEAL = { sender: "SenderSender", counter: 1 };

async function pair() {
  const agent = await createConsentKeys();
  const presenter = await createConsentKeys();
  const terms: ConsentTerms = {
    room: "RoomRoomRoomRoomRoomRo",
    epoch: 1_766_000_000_000,
    consent: randomId(),
    name: "codex",
    agent: agent.publicKey,
    presenter: presenter.publicKey,
  };
  return { agent, presenter, terms };
}

describe("the keys of one consent", () => {
  test("open at the other end only, each direction with a key of its own", async () => {
    const { agent, presenter, terms } = await pair();
    const a = await deriveConsent(terms, "agent", agent.privateKey);
    const p = await deriveConsent(terms, "presenter", presenter.privateKey);
    const asked = await encrypt(a.channel.seal, MESSAGE, SEAL);
    expect((await decrypt(p.channel.open, asked))?.message).toEqual(MESSAGE);
    // A frame sent back to its sender is no answer.
    expect(await decrypt(a.channel.open, asked)).toBeNull();
    const answered = await encrypt(p.channel.seal, MESSAGE, SEAL);
    expect((await decrypt(a.channel.open, answered))?.message).toEqual(MESSAGE);
    expect(a.code).toBe(p.code);
    expect(a.code).toMatch(/^\d{3} \d{3}$/);
  });

  test("change with every term, so a yes in one room, tab or document opens nothing in another", async () => {
    const { agent, presenter, terms } = await pair();
    const p = await deriveConsent(terms, "presenter", presenter.privateKey);
    const frame = await encrypt(p.channel.seal, MESSAGE, SEAL);
    const others: Partial<ConsentTerms>[] = [
      { room: "OtherOtherOtherOtherOt" },
      { epoch: terms.epoch + 1 },
      { consent: randomId() },
      { name: "claude-code" },
    ];
    for (const other of others) {
      const a = await deriveConsent({ ...terms, ...other }, "agent", agent.privateKey);
      expect(await decrypt(a.channel.open, frame), `${JSON.stringify(other)}`).toBeNull();
      expect(a.code, `${JSON.stringify(other)}`).not.toBe(p.code);
    }
  });

  test("are another agent's own: with both public keys and a private key of its own, it opens nothing", async () => {
    const { presenter, terms } = await pair();
    const stranger = await createConsentKeys();
    const p = await deriveConsent(terms, "presenter", presenter.privateKey);
    const s = await deriveConsent(terms, "agent", stranger.privateKey);
    const frame = await encrypt(p.channel.seal, MESSAGE, SEAL);
    expect(await decrypt(s.channel.open, frame)).toBeNull();
    expect(s.code).not.toBe(p.code);
  });

  test("refuse a public key that is no point of the curve", async () => {
    const { presenter, terms } = await pair();
    await expect(
      deriveConsent({ ...terms, agent: "A".repeat(87) }, "presenter", presenter.privateKey),
    ).rejects.toBeInstanceOf(Error);
  });
});
