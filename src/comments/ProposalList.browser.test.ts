import { act, createElement as h, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import type { AnchorIndex } from "./anchors";
import { ProposalList } from "./ProposalList";
import { cleanAuthor } from "./schema";
import { MAX_AUTHOR_CHARS, type Anchor } from "./types";
import type { CommentNotice, CommentsApi } from "./useComments";
import { agentAuthor, MAX_PROPOSALS, useProposals, type ProposalsApi } from "./useProposals";

/**
 * A comment an agent proposes (decision 212) is an offer: nothing the reader
 * keeps changes until they press Add, what they add says an agent wrote it,
 * and an agent in a loop can neither fill the panel nor ask again for what
 * they turned down.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const goals = { slug: "goals", title: "Goals", depth: 2, sectionId: "goals" } as const;
const index: AnchorIndex = {
  headings: [goals],
  bySlug: new Map([["goals", goals]]),
  diagrams: [],
};
const GOALS: Anchor = { kind: "heading", slug: "goals" };

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function setup(add: CommentsApi["add"] = () => true) {
  const said: CommentNotice[] = [];
  const now: { api: ProposalsApi } = { api: null as unknown as ProposalsApi };
  function Harness({ document: opened }: { document: number }) {
    const api = useProposals({ document: opened, add });
    now.api = api;
    const title = useRef<HTMLHeadingElement>(null);
    return h(
      "div",
      null,
      h("h2", { ref: title, tabIndex: -1 }, "Comments"),
      h(ProposalList, {
        proposals: api,
        index,
        nodes: new Map(),
        announce: (notice) => said.push(notice),
        answered: (notice) => {
          said.push(notice);
          title.current?.focus();
        },
      }),
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const show = (opened: number) => act(() => root!.render(h(Harness, { document: opened })));
  show(1);
  const propose = (text: string, name = "codex", anchor = GOALS) => {
    let answer: ReturnType<ProposalsApi["propose"]> = null;
    act(() => {
      answer = now.api.propose(anchor, text, name);
    });
    return answer as ReturnType<ProposalsApi["propose"]>;
  };
  return { said, now, show, propose };
}

const button = (name: string, nth = 0) =>
  [...document.querySelectorAll("button")].filter((b) => b.textContent === name)[nth]!;
const items = () => [...document.querySelectorAll(".docwalk-comments-item")];

describe("a proposed comment", () => {
  test("shows its place, its text as text and the agent's name, and is no comment before Add", async () => {
    const add = vi.fn<CommentsApi["add"]>(() => true);
    const { propose, said } = setup(add);
    expect(propose("<img src=x onerror=alert(1)> Which **region**?")).toBeNull();
    expect(items()).toHaveLength(1);
    expect(items()[0]!.textContent).toContain("Goals");
    expect(items()[0]!.textContent).toContain("<img src=x onerror=alert(1)> Which **region**?");
    expect(items()[0]!.textContent).toContain("codex");
    expect(items()[0]!.querySelector("img")).toBeNull();
    expect(add).not.toHaveBeenCalled();

    await userEvent.click(button("Add comment"));
    expect(add).toHaveBeenCalledWith(
      GOALS,
      "<img src=x onerror=alert(1)> Which **region**?",
      "codex (agent)",
    );
    expect(items()).toHaveLength(0);
    expect(said.at(-1)?.message).toBe("Comment added.");
    // The button is gone: focus stays in the panel (decision 135).
    expect(document.activeElement?.tagName).toBe("H2");
  });

  test("dropped, it is gone, and the same one does not come back", async () => {
    const add = vi.fn<CommentsApi["add"]>(() => true);
    const { propose } = setup(add);
    propose("Name the region.");
    await userEvent.click(button("Drop"));
    expect(items()).toHaveLength(0);
    expect(add).not.toHaveBeenCalled();
    expect(propose(" Name the region.\n")).toBe("declined");
    expect(items()).toHaveLength(0);
    // Another text on that heading is another question.
    expect(propose("Name the queue.")).toBeNull();
  });

  test("asked twice, it waits once, and at most twenty wait", async () => {
    const { propose } = setup();
    expect(propose("One")).toBeNull();
    expect(propose("One")).toBeNull();
    expect(items()).toHaveLength(1);
    for (let i = 1; i < MAX_PROPOSALS; i++) expect(propose(`Note ${i}`)).toBeNull();
    expect(propose("One too many")).toBe("too-many");
    expect(items()).toHaveLength(MAX_PROPOSALS);
    await userEvent.click(button("Drop all"));
    expect(items()).toHaveLength(0);
    expect(propose("Room again")).toBeNull();
  });

  test("a document full of comments keeps the proposal and says what to do", async () => {
    const { propose, said } = setup(() => false);
    propose("Name the region.");
    await userEvent.click(button("Add comment"));
    expect(items()).toHaveLength(1);
    expect(said.at(-1)).toMatchObject({ tone: "error" });
    expect(said.at(-1)?.message).toContain("Delete one");
  });

  test("belongs to the document it was made for, not to another of the same name", () => {
    // Two files named README.md share one storage key: counted by what was opened instead, the
    // words about one never wait under the other.
    const { propose, show } = setup();
    propose("Name the region.");
    show(2);
    expect(items()).toHaveLength(0);
  });
});

test("an agent's author name fits a comment and still says it is an agent, however long its own is", () => {
  for (const name of ["codex", "x".repeat(64), "🤖".repeat(32)]) {
    const author = agentAuthor(name);
    expect(author.length).toBeLessThanOrEqual(MAX_AUTHOR_CHARS);
    expect(author).toMatch(/ \(agent\)$/);
    expect(cleanAuthor(author)).toBe(author);
  }
});
