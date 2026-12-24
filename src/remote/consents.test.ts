import { describe, expect, test, vi } from "vitest";
import { CommentConsents, MAX_ASKED, MAX_WAITING, type AgentConsent } from "./consents";
import { createConsentKeys } from "./consent";
import { randomId } from "./crypto";

/**
 * The presenter's side of the questions (decision 212). An agent keeps one key
 * for as long as it runs, so what makes a yes end with its document is that the
 * presenter's half is new for every question.
 */

function setup() {
  let all: readonly AgentConsent[] = [];
  const consents = new CommentConsents(
    "RoomRoomRoomRoomRoomRo",
    1,
    () => vi.fn<() => void>(),
    (next) => (all = next),
  );
  const ask = async (key: string, document: number, name = "codex") =>
    consents.ask(
      { type: "consent-ask", request: randomId(), from: randomId(), name, key },
      document,
    );
  const refuseAll = () => {
    for (const q of all) if (q.state === "waiting") consents.answer(q.id, "refused");
  };
  return { ask, refuseAll };
}

const key = async () => (await createConsentKeys()).publicKey;

describe("questions about the comments", () => {
  test("the same agent in another document meets another key and another question", async () => {
    // Reused, either would let a frame of the first document's yes open in the second.
    const { ask } = setup();
    const agent = await key();
    const [first, again, second] = [await ask(agent, 1), await ask(agent, 1), await ask(agent, 2)];
    if (first.type !== "consent" || again.type !== "consent" || second.type !== "consent") {
      throw new Error("a question was not taken");
    }
    expect([again.presenter, again.consent]).toEqual([first.presenter, first.consent]);
    expect(second.presenter).not.toBe(first.presenter);
    expect(second.consent).not.toBe(first.consent);
  });

  test("the limits say which one it is, because only one of them ends with a Refuse", async () => {
    const { ask, refuseAll } = setup();
    const asked = async () => {
      const reply = await ask(await key(), 1);
      return reply.type === "result" && !reply.ok ? reply.error : reply.type;
    };
    for (let i = 0; i < MAX_WAITING; i++) expect(await asked()).toBe("consent");
    expect(await asked()).toBe("questions-waiting");
    for (let i = MAX_WAITING; i < MAX_ASKED; i++) {
      refuseAll();
      expect(await asked()).toBe("consent");
    }
    refuseAll();
    expect(await asked()).toBe("questions-spent");
    // Opening the document again starts the count, as another document does.
    const reply = await ask(await key(), 2);
    expect(reply.type).toBe("consent");
  });
});
