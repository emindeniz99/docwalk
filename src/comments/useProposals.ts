import { useCallback, useMemo, useRef, useState } from "react";
import { m } from "../paraglide/messages.js";
import type { AgentError } from "../remote/types";
import { anchorKey } from "./anchors";
import { MAX_AUTHOR_CHARS, type Anchor } from "./types";
import type { CommentsApi } from "./useComments";

/** A comment an agent proposes (decision 212): the presenter adds it or drops it. */
export interface Proposal {
  id: string;
  anchor: Anchor;
  text: string;
  /** The agent's name, as it gave it. Plain text. */
  name: string;
}

export interface ProposalsApi {
  items: readonly Proposal[];
  /** Holds a proposal; null when it waits now, also when the same one waited already. */
  propose: (anchor: Anchor, text: string, name: string) => AgentError | null;
  /** Makes a proposal a comment, marked as an agent's; false when no more comments fit. */
  accept: (id: string) => boolean;
  drop: (ids: readonly string[]) => void;
}

/** Most proposals that wait for one document. */
export const MAX_PROPOSALS = 20;

/** The author of an agent's comment: "claude-code (agent)", cut to the longest name a comment takes. */
export function agentAuthor(name: string): string {
  const letters = [...name];
  while (m.comments_agent_author({ name: letters.join("") }).length > MAX_AUTHOR_CHARS) {
    letters.pop();
  }
  return m.comments_agent_author({ name: letters.join("") });
}

interface Held {
  document: number | null;
  items: readonly Proposal[];
}

const NOTHING: readonly Proposal[] = [];

/**
 * The comments agents propose for the current document (decision 212), in this
 * page's memory like an offered text (decision 196). A dropped one is not
 * held again while the document stays open, so an agent in a loop cannot nag.
 * `document` changes whenever another document opens: the comments' key does
 * not, for two files of one name.
 */
export function useProposals({
  document,
  add,
}: { document: number } & Pick<CommentsApi, "add">): ProposalsApi {
  const [held, setHeld] = useState<Held>({ document: null, items: NOTHING });
  // An agent's request is answered at once, between renders.
  const now = useRef(held);
  const dropped = useRef(new Set<string>());
  const set = useCallback((next: Held) => {
    now.current = next;
    setHeld(next);
  }, []);

  const same = useCallback(
    (p: Pick<Proposal, "anchor" | "text">) =>
      JSON.stringify([document, anchorKey(p.anchor), p.text.trim()]),
    [document],
  );

  const propose = useCallback(
    (anchor: Anchor, text: string, name: string): AgentError | null => {
      const items = now.current.document === document ? now.current.items : NOTHING;
      const mine = same({ anchor, text });
      if (dropped.current.has(mine)) return "declined";
      if (items.some((p) => same(p) === mine)) return null;
      if (items.length >= MAX_PROPOSALS) return "too-many";
      set({ document, items: [...items, { id: crypto.randomUUID(), anchor, text, name }] });
      return null;
    },
    [document, same, set],
  );
  const accept = useCallback(
    (id: string) => {
      const proposal = now.current.items.find((p) => p.id === id);
      if (!proposal || !add(proposal.anchor, proposal.text, agentAuthor(proposal.name))) {
        return false;
      }
      set({ document, items: now.current.items.filter((p) => p.id !== id) });
      return true;
    },
    [document, add, set],
  );
  const drop = useCallback(
    (ids: readonly string[]) => {
      for (const p of now.current.items) if (ids.includes(p.id)) dropped.current.add(same(p));
      set({ document, items: now.current.items.filter((p) => !ids.includes(p.id)) });
    },
    [document, same, set],
  );

  const items = held.document === document ? held.items : NOTHING;
  return useMemo(() => ({ items, propose, accept, drop }), [items, propose, accept, drop]);
}
