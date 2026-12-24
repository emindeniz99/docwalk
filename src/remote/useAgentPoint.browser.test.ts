import { act, createElement as h, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { MirrorFeed } from "../annotate/mirrorFeed";
import { MirrorStore } from "../annotate/mirrorStore";
import { COORD_MAX } from "../annotate/mirrorTypes";
import { buildAnchorIndex } from "../comments/anchors";
import type { DeckController } from "../deck/controller";
import { Deck } from "../deck/Deck";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import type { AgentHostContext } from "./agent";
import type { AgentPlace } from "./types";
import { POINT_MS, useAgentPoint } from "./useAgentPoint";

/**
 * What an agent points at (decision 212). The room must see the box around
 * the thing the agent named, on the presenter's screen and on every other,
 * and nothing else may change: no slide, no scroll, no focus. The deck is
 * the real one, because the place is found in what it drew.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DOC = `# Ledger

Intro.

## Flow

\`\`\`mermaid
flowchart LR
  a[Client] --> api[API gateway]
\`\`\`

## Code

\`\`\`ts
const first = 1;

const third = 3;
\`\`\`

### Detail

\`\`\`ts
detail();
\`\`\`

## Flow

Second flow.
`;

let root: Root | null = null;
afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

type Point = AgentHostContext["point"];

async function mount(markdown = DOC) {
  const container = document.createElement("div");
  Object.assign(container.style, { display: "grid", width: "1000px", height: "640px" });
  document.body.append(container);
  const ast = parseMarkdown(markdown);
  const plan = sectionize(ast, "auto");
  const index = buildAnchorIndex(ast, plan);
  const mirror = new MirrorFeed();
  const follower = new MirrorStore();
  mirror.addSink((op) => follower.apply(op));
  const now: {
    /** The deck the hook has, which is a render later than the one that is ready. */
    controller: DeckController | null;
    /** Runs in the commit, before any effect that waits for the paint. */
    committed: () => void;
    point: Point;
    said: string;
  } = {
    controller: null,
    committed: () => {},
    point: () => null,
    said: "",
  };
  function Probe({ controller }: { controller: DeckController | null }) {
    const { point, said } = useAgentPoint({ controller, index, mirror });
    now.point = point;
    now.said = said;
    useLayoutEffect(() => {
      now.controller = controller;
      now.committed();
    });
    return null;
  }
  // The same function on every render: a new one would rebuild the deck.
  const onReady = (c: DeckController | null) => {
    if (c) show(c);
  };
  const reactRoot = createRoot(container);
  root = reactRoot;
  const show = (controller: DeckController | null) => {
    reactRoot.render(
      h(
        "div",
        { style: { display: "grid" } },
        h(Deck, { plan, onReady }),
        h(Probe, { controller }),
      ),
    );
  };
  act(() => show(null));
  await expect.poll(() => now.controller, { timeout: 20_000 }).not.toBeNull();
  const controller = now.controller!;
  const at = (place: AgentPlace) => {
    let answer: ReturnType<Point> = null;
    act(() => {
      answer = now.point(place, "codex");
    });
    return answer as ReturnType<Point>;
  };
  return { container, controller, mirror, follower, now, at, show };
}

/** The presenter's box, or null. */
const box = () => document.querySelector<SVGRectElement>(".docwalk-mirror rect[data-mark]");

/** How far the box's edges are outside those of `rect`, in screen px, per side. */
function around(rect: DOMRect) {
  const b = box()!.getBoundingClientRect();
  return [rect.left - b.left, rect.top - b.top, b.right - rect.right, b.bottom - rect.bottom];
}
const hugs = (rect: DOMRect) => {
  for (const gap of around(rect)) {
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(14);
  }
};

describe("pointing", () => {
  test("boxes a diagram node, on the presenter's slide and on a follower's, and says whose it is", async () => {
    const { controller, follower, now, at } = await mount();
    controller.goTo("flow");
    expect(at({ heading: "flow", diagram: 1, node: "api" })).toBeNull();
    const node = [...controller.stage().querySelectorAll("section.present g.node")].find((g) =>
      g.textContent?.includes("API gateway"),
    )!;
    hugs(node.getBoundingClientRect());
    // A label's own element inside the node must not take the pointer or be read twice.
    expect(box()!.closest("[aria-hidden='true']")).not.toBeNull();
    expect(getComputedStyle(box()!.closest(".docwalk-mirror")!).pointerEvents).toBe("none");
    const [stroke] = follower.strokes("flow/1");
    expect(stroke).toMatchObject({ tool: "rect", color: "focus" });
    const stage = controller.stage().getBoundingClientRect();
    const x = (node.getBoundingClientRect().left - stage.left) / stage.width;
    expect(stroke!.points[0]! / COORD_MAX).toBeCloseTo(x - 8 / 1280, 2);
    await expect.poll(() => now.said).toBe("“codex” points at API gateway in a diagram.");
  });

  test("finds a heading, a code block and one of its lines as the Markdown numbers them", async () => {
    const { controller, at } = await mount();
    controller.goTo("code");
    const page = () => controller.stage().querySelector("section.present")!;
    expect(at({ heading: "code" })).toBeNull();
    const heading = document.createRange();
    heading.selectNodeContents(page().querySelector("h2")!);
    hugs(heading.getBoundingClientRect());

    const [first, second] = page().querySelectorAll("pre");
    expect(at({ heading: "code", code: 1 })).toBeNull();
    hugs(first!.getBoundingClientRect());
    // The code under ### Detail is that heading's first, not Code's second.
    expect(at({ heading: "code", code: 2 })).toEqual({ error: "no-place" });
    expect(at({ heading: "detail", code: 1 })).toBeNull();
    hugs(second!.getBoundingClientRect());

    expect(at({ heading: "code", line: 3 })).toBeNull();
    const third = box()!.getBoundingClientRect();
    expect(at({ heading: "code", line: 1 })).toBeNull();
    const line1 = box()!.getBoundingClientRect();
    expect(third.top).toBeGreaterThan(line1.top + line1.height / 2);
    expect(line1.height).toBeLessThan(first!.getBoundingClientRect().height);
    // Line 2 is empty: the block stands in for it. Line 4 does not exist.
    expect(at({ heading: "code", line: 2 })).toBeNull();
    hugs(first!.getBoundingClientRect());
    expect(at({ heading: "code", line: 4 })).toEqual({ error: "no-place" });
  });

  test("moves no slide, scroll or focus: a place on another slide is named instead", async () => {
    const { controller, container, follower, at } = await mount();
    const button = document.createElement("button");
    container.append(button);
    button.focus();
    expect(at({ heading: "flow", node: "api" })).toEqual({ error: "elsewhere", at: "flow/1" });
    // The second `## Flow` is another heading.
    expect(at({ heading: "flow-1" })).toEqual({ error: "elsewhere", at: "flow-1/1" });
    expect(controller.current()?.address).toBe("ledger/1");
    expect(at({ heading: "ledger" })).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(follower.strokes("flow/1")).toEqual([]);
  });

  test("a place the document does not have is refused, whatever it is made of", async () => {
    const { at } = await mount();
    for (const place of [
      { heading: "nope" },
      { heading: "flow", node: 'api"], *' },
      { heading: "flow", diagram: 2 },
      { heading: "flow", diagram: 1, line: 1 },
      { heading: 'x"] , :is(*' },
      { heading: "" },
    ]) {
      expect(at(place), `${JSON.stringify(place)}`).toEqual({ error: "no-place" });
    }
    expect(box()).toBeNull();
  });

  test("goes by itself, with a change of slide, and gives way to the next point", async () => {
    const { controller, follower, now, at } = await mount();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    at({ heading: "ledger" });
    expect(box()).not.toBeNull();
    act(() => void vi.advanceTimersByTime(POINT_MS));
    expect(box()).toBeNull();
    expect(now.said).toBe("");
    expect(follower.strokes("ledger/1")).toEqual([]);

    at({ heading: "ledger" });
    act(() => void vi.advanceTimersByTime(POINT_MS - 1));
    at({ heading: "ledger" });
    act(() => void vi.advanceTimersByTime(2));
    expect(document.querySelectorAll(".docwalk-mirror rect[data-mark]")).toHaveLength(1);

    act(() => controller.goTo("flow"));
    expect(box()).toBeNull();
    expect(follower.strokes("ledger/1")).toEqual([]);
  });

  test("goes with the deck it was drawn on: a rebuild moves what it was around", async () => {
    // An edit during the 5 s builds a new deck. The box would stay where the place was.
    const { controller, follower, now, at, show } = await mount();
    at({ heading: "ledger" });
    expect(box()).not.toBeNull();
    expect(follower.strokes("ledger/1")).toHaveLength(1);
    act(() => show({ ...controller }));
    expect(box()).toBeNull();
    expect(now.said).toBe("");
    expect(follower.strokes("ledger/1")).toEqual([]);
    // Cleared as the new deck comes in and not after it: a point drawn at once on that deck stays.
    now.committed = () => {
      now.committed = () => {};
      expect(now.point({ heading: "ledger" }, "codex")).toBeNull();
    };
    act(() => show({ ...controller }));
    expect(box()).not.toBeNull();
    expect(follower.strokes("ledger/1")).toHaveLength(1);
  });

  test("with the deck hidden, or the whiteboard over it, the agent hears that nobody saw it", async () => {
    const { container, mirror, at } = await mount();
    mirror.ingest({ kind: "board", slide: "ledger/1" });
    expect(at({ heading: "ledger" })).toEqual({ error: "not-shown" });
    mirror.ingest({ kind: "board", slide: null });
    container.hidden = true;
    container.style.display = "none";
    expect(at({ heading: "ledger" })).toEqual({ error: "not-shown" });
  });
});
