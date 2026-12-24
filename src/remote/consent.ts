import { fromBase64Url, toBase64Url, type RoomKey } from "./crypto";

/**
 * The keys one agent and the presenter share for the comments (decision 212).
 *
 * Every holder of the phone remote link holds the control key, so the
 * comments cannot go out under it. The agent sends an ECDH P-256 public key,
 * the presenter answers with one of its own, signed, and both derive from the
 * shared secret (HKDF-SHA-256) an AES-256-GCM key for each direction and the
 * code people compare. Frames under these keys are sealed as every other
 * frame is (crypto.ts).
 *
 * The code is short because a sender cannot search for a match: its key is
 * fixed before the presenter makes its own, and the presenter's signature
 * stops anyone else from handing the agent a key.
 *
 * No DOM types: docwalk-mcp runs this in Node.
 */

const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;
/** One in a million per question, and consents.ts limits the questions. */
const CODE_DIGITS = 6;

/** What both sides put into the derivation: another room, tab, question or key gives other keys. */
export interface ConsentTerms {
  room: string;
  /** The presenter connection's epoch (decision 170). */
  epoch: number;
  /** The question's random id: one agent, one opened document. */
  consent: string;
  /** The agent's name as the presenter sees it: beside another name the code is another. */
  name: string;
  /** Both public keys: raw P-256 points, base64url. */
  agent: string;
  presenter: string;
}

/** The keys a side seals with and opens with; the other side holds them the other way round. */
export interface PrivateChannel {
  seal: RoomKey;
  open: RoomKey;
}

/** A key pair that lasts as long as this page or process; the private half cannot be exported. */
export async function createConsentKeys(): Promise<{ publicKey: string; privateKey: RoomKey }> {
  const pair = (await crypto.subtle.generateKey(CURVE, false, ["deriveBits"])) as {
    privateKey: RoomKey;
    publicKey: RoomKey;
  };
  const raw = (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer;
  return { publicKey: toBase64Url(new Uint8Array(raw)), privateKey: pair.privateKey };
}

/** The channel and the code `terms` give the side that holds `privateKey`; rejects a key off the curve. */
export async function deriveConsent(
  terms: ConsentTerms,
  side: "agent" | "presenter",
  privateKey: RoomKey,
): Promise<{ channel: PrivateChannel; code: string }> {
  const other = fromBase64Url(side === "agent" ? terms.presenter : terms.agent);
  if (!other) throw new Error("A consent key is a P-256 point in base64url.");
  const publicKey = await crypto.subtle.importKey("raw", other, CURVE, false, []);
  // The Workers types, which check this file too, call `public` something else.
  const exchange = { name: "ECDH", public: publicKey } as Parameters<
    typeof crypto.subtle.deriveBits
  >[0];
  const shared = await crypto.subtle.deriveBits(exchange, privateKey, 256);
  const secret = await crypto.subtle.importKey("raw", shared, "HKDF", false, [
    "deriveBits",
    "deriveKey",
  ]);
  const { room, epoch, consent, name, agent, presenter } = terms;
  const params = (use: string) => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(),
    info: new TextEncoder().encode(
      JSON.stringify(["docwalk comments", use, room, epoch, consent, name, agent, presenter]),
    ),
  });
  const aes = (use: string, usage: "encrypt" | "decrypt") =>
    crypto.subtle.deriveKey(params(use), secret, { name: "AES-GCM", length: 256 }, false, [usage]);
  const [out, back] = side === "agent" ? ["agent", "presenter"] : ["presenter", "agent"];
  const [seal, open, bits] = await Promise.all([
    aes(`from ${out}`, "encrypt"),
    aes(`from ${back}`, "decrypt"),
    crypto.subtle.deriveBits(params("code"), secret, 32),
  ]);
  const number = new DataView(bits).getUint32(0) % 10 ** CODE_DIGITS;
  const digits = String(number).padStart(CODE_DIGITS, "0");
  return { channel: { seal, open }, code: `${digits.slice(0, 3)} ${digits.slice(3)}` };
}
