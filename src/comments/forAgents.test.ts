import * as v from "valibot";
import { describe, expect, test } from "vitest";
import { AgentPlaceSchema } from "../remote/crypto";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { buildAnchorIndex, diagramKey, type DiagramNodes } from "./anchors";
import { anchorFor, commentsForAgent } from "./forAgents";
import type { DocComment } from "./types";

/**
 * What an agent gets of the reader's comments (decision 212), and which
 * places it may comment on. Comments are the reader's data: an agent needs
 * the open questions and where they sit, not who asked, when, or what was
 * settled. A proposal attaches only to what the panel could offer itself.
 */

const DOC = `# Ledger

## Goals

Text.

## Flow

\`\`\`mermaid
flowchart LR
  a --> api
\`\`\`

\`\`\`mermaid
flowchart LR
  x --> y
\`\`\`
`;

const root = parseMarkdown(DOC);
const index = buildAnchorIndex(root, sectionize(root, "auto"));
const nodes: DiagramNodes = new Map([
  [
    diagramKey("flow", 0),
    [
      { id: "a", label: "a" },
      { id: "api", label: "API" },
    ],
  ],
]);

const at = (id: string, over: Partial<DocComment>): DocComment => ({
  id,
  anchor: { kind: "heading", slug: "goals" },
  text: id,
  created: 1,
  updated: 1,
  resolved: false,
  ...over,
});

describe("the comments an agent reads", () => {
  test("carry the text and the place, and no name, time, id or resolved comment", () => {
    const answer = commentsForAgent(
      [
        at("c1", { author: "Reviewer A", created: 5, updated: 9, edited: 9, text: "Which goal?" }),
        at("c2", { resolved: true, text: "Settled." }),
      ],
      index,
      nodes,
    );
    expect(answer).toEqual([{ place: { heading: "goals" }, orphaned: false, text: "Which goal?" }]);
    expect(JSON.stringify(answer)).not.toMatch(/Reviewer|Settled|c1/);
  });

  test("come in document order, numbered from 1, with the ones whose place is gone last and marked", () => {
    const node = (diagram: number, id: string) =>
      ({ kind: "node", heading: "flow", diagram, node: id }) as const;
    expect(
      commentsForAgent(
        [
          at("gone", { anchor: { kind: "heading", slug: "removed" } }),
          at("node", { anchor: node(0, "api") }),
          at("no such node", { anchor: node(0, "zz") }),
          at("heading", {}),
        ],
        index,
        nodes,
      ),
    ).toEqual([
      { place: { heading: "goals" }, orphaned: false, text: "heading" },
      { place: { heading: "flow", diagram: 1, node: "api" }, orphaned: false, text: "node" },
      { place: { heading: "removed" }, orphaned: true, text: "gone" },
      { place: { heading: "flow", diagram: 1, node: "zz" }, orphaned: true, text: "no such node" },
    ]);
  });

  test("a comment on selected words says which, and no more of the text around them (decision 208)", () => {
    // The words come from the document or from whoever sent the comment, so they are cut to what
    // the room's schema takes: a longer one would lose the agent the whole answer.
    const quote = (text: string) =>
      at("c", {
        anchor: { kind: "heading", slug: "goals", quote: { text, before: "x", after: "y" } },
      });
    const places = commentsForAgent(
      [quote("Ship it twice"), quote("w".repeat(299) + "🤖")],
      index,
      nodes,
    ).map((c) => c.place);
    expect(places).toEqual([
      { heading: "goals", quote: "Ship it twice" },
      { heading: "goals", quote: "w".repeat(299) },
    ]);
    for (const place of places) expect(v.is(AgentPlaceSchema, place)).toBe(true);
  });

  test("a comment under a heading of over 512 characters still reaches the agent", () => {
    // The page puts no limit on a heading's id and the room does: one such comment lost the
    // whole answer at the agent, which then reported that nobody answers.
    const places = commentsForAgent(
      [
        at("c", { anchor: { kind: "heading", slug: "h".repeat(600) } }),
        at("d", {
          anchor: { kind: "node", heading: "h".repeat(600), diagram: 0, node: "n".repeat(300) },
        }),
      ],
      index,
      nodes,
    ).map((c) => c.place);
    expect(places.map((p) => [p.heading.length, p.node?.length])).toEqual([
      [512, undefined],
      [512, 200],
    ]);
    for (const place of places) expect(v.is(AgentPlaceSchema, place)).toBe(true);
  });

  test("a diagram that moved is named where it is now (decision 96)", () => {
    const sig = index.diagrams[1]!.sig;
    const [comment] = commentsForAgent(
      [at("c", { anchor: { kind: "node", heading: "flow", diagram: 5, node: "x", sig } })],
      index,
      nodes,
    );
    expect(comment?.place).toEqual({ heading: "flow", diagram: 2, node: "x" });
  });
});

describe("the place an agent may comment on", () => {
  test("is a heading of the document or a node of a diagram that has rendered, as the panel offers", () => {
    expect(anchorFor({ heading: "goals" }, index, nodes)).toEqual({
      kind: "heading",
      slug: "goals",
    });
    // The signature goes along, so the comment follows its diagram (decision 96).
    const node = {
      kind: "node",
      heading: "flow",
      diagram: 0,
      node: "api",
      sig: index.diagrams[0]!.sig,
    };
    expect(anchorFor({ heading: "flow", diagram: 1, node: "api" }, index, nodes)).toEqual(node);
    // Most headings have one diagram, so the number may be left out.
    expect(anchorFor({ heading: "flow", node: "api" }, index, nodes)).toEqual(node);
  });

  test("is nothing else: no missing heading or node, no diagram still to render, no line or whole diagram", () => {
    for (const place of [
      { heading: "nope" },
      { heading: "" },
      { heading: "flow", diagram: 1, node: "zz" },
      { heading: "flow", diagram: 2, node: "x" },
      { heading: "flow", diagram: 3, node: "x" },
      { heading: "flow", diagram: 1 },
      { heading: "goals", code: 1, line: 2 },
    ]) {
      expect(anchorFor(place, index, nodes), `${JSON.stringify(place)}`).toBeNull();
    }
  });
});
