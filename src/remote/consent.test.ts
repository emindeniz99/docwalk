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

/** Keys made for this test and used nowhere else. */
const VECTOR = {
  agentKey: {
    kty: "EC",
    crv: "P-256",
    x: "xSvs5VF3NKHioAWj-YKRmCerGnvInXXFlU-6wKJGHu4",
    y: "Q7rITybeHSBt95HKNShoXI9cK6-Al6Kz7V9DsKbcZRg",
    d: "AjMdTVUSXXvvIIiBpzCpESN9EV6WnVw78ns1l6LXk58",
  },
  presenterKey: {
    kty: "EC",
    crv: "P-256",
    x: "foLT2n1bbw4rbSdjVp3vS5Dkx9_VxZXFkqYShdG-2K8",
    y: "x3WqaTGhatFLNA1MHBOgPzMv1vGl-GDnFKMTqrJOvrQ",
    d: "JlbFM2mt8oeCyDJosV9hC7X6rJXzqpRNcFukl0zTIL8",
  },
  terms: {
    room: "RoomRoomRoomRoomRoomRo",
    epoch: 1766000000000,
    consent: "ConsentConse",
    name: "codex",
    agent:
      "BMUr7OVRdzSh4qAFo_mCkZgnqxp7yJ11xZVPusCiRh7uQ7rITybeHSBt95HKNShoXI9cK6-Al6Kz7V9DsKbcZRg",
    presenter:
      "BH6C09p9W28OK20nY1ad70uQ5Mff1cWVxZKmEoXRvtivx3WqaTGhatFLNA1MHBOgPzMv1vGl-GDnFKMTqrJOvrQ",
  },
  code: "511 873",
  fromAgent: {
    v: 2,
    iv: "AQEBAQEBAQEBAQEB",
    data: "ftfJygNS1DUKHltKKPFy-I0jFB-vrdTAMKPKZOmaLDm78X2mZzm8aBObL5GODqBSsjRAIeYT90sX9n-tAVoMG51k3aWJrqO934dWgBlri_FNyFcFCLVFkzHF3xC9AEWz0Wjm9YQyFsMeIu3CjhbIbiumcQ",
  },
  fromPresenter: {
    v: 2,
    iv: "AgICAgICAgICAgIC",
    data: "xPJVfOogmM0UeKeH4eBiTwAvpxt_F1xWO5auD1ugelPwgymESWMEsB_x-ctYW-9S19pwsWxqruh44wYc44TJeDlK0h_mXlN7exF3iZF7OGqKWpeTq4zF2wfmof8b-njtMIS713HcS4pBkr14na7EHRGzhQ",
  },
};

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

  test("hold the private half where no script can read it out", async () => {
    // The page or process keeps it for as long as it runs; a bug that logs or stores it must fail.
    const { privateKey } = await createConsentKeys();
    expect((privateKey as { extractable: boolean }).extractable).toBe(false);
    await expect(crypto.subtle.exportKey("pkcs8", privateKey)).rejects.toBeInstanceOf(Error);
    await expect(crypto.subtle.exportKey("jwk", privateKey)).rejects.toBeInstanceOf(Error);
  });

  test("match a derivation made outside docwalk, so the app and docwalk-mcp of another build agree", async () => {
    // Computed with node:crypto (ECDH, hkdfSync, aes-256-gcm) from the description in decision
    // 212. A term left out, or a code cut from a channel key, still agrees with itself.
    const privateKey = (jwk: object) =>
      crypto.subtle.importKey("jwk", jwk as never, { name: "ECDH", namedCurve: "P-256" }, false, [
        "deriveBits",
      ]);
    const { terms } = VECTOR;
    const a = await deriveConsent(terms, "agent", await privateKey(VECTOR.agentKey));
    const p = await deriveConsent(terms, "presenter", await privateKey(VECTOR.presenterKey));
    expect([a.code, p.code]).toEqual([VECTOR.code, VECTOR.code]);
    const message = { type: "slides-get", request: "AskAskAskAsk", from: "AgentAgentAg" };
    expect((await decrypt(p.channel.open, VECTOR.fromAgent))?.message).toEqual(message);
    expect((await decrypt(a.channel.open, VECTOR.fromPresenter))?.message).toEqual(message);
  });

  test("refuse a public key that is no point of the curve", async () => {
    const { presenter, terms } = await pair();
    await expect(
      deriveConsent({ ...terms, agent: "A".repeat(87) }, "presenter", presenter.privateKey),
    ).rejects.toBeInstanceOf(Error);
  });
});
