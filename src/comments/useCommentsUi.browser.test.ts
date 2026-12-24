import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Notice } from "../shell/useDocument";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { useCommentsUi } from "./useCommentsUi";

/**
 * What the shell says about a comment an agent proposes (decision 212). The
 * agent chose its name and the text, and while slides are presented the
 * audience reads every notice the page shows.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARKDOWN = "# Ledger\n\n## Goals\n\nText.\n";
const root = parseMarkdown(MARKDOWN);
const plan = sectionize(root, "auto");
const doc = { markdown: MARKDOWN, source: { kind: "sample" } } as const;

let app: Root | null = null;
afterEach(() => {
  act(() => app?.unmount());
  app = null;
  document.body.replaceChildren();
});

function setup() {
  const setNotice = vi.fn<(notice: Notice | null) => void>();
  const now: { ui: ReturnType<typeof useCommentsUi> | null } = { ui: null };
  function Harness({ enabled, asked }: { enabled: boolean; asked: boolean }) {
    now.ui = useCommentsUi({
      doc,
      documentId: 1,
      title: "Ledger",
      root,
      plan,
      controller: null,
      current: null,
      enabled,
      asked,
      picking: false,
      phone: false,
      setNotice,
      goTo: () => {},
    });
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  app = createRoot(container);
  const show = (enabled: boolean, asked = false) =>
    act(() => app!.render(h(Harness, { enabled, asked })));
  const propose = (text: string) =>
    act(() => void now.ui!.agents.propose({ heading: "goals" }, text, "codex"));
  return { setNotice, show, propose };
}

describe("a proposed comment's notice", () => {
  test("waits while slides are presented, and says once how many came", async () => {
    const { setNotice, show, propose } = setup();
    show(false);
    propose("Which goal?");
    propose("Which region?");
    expect(setNotice).not.toHaveBeenCalled();
    show(true);
    expect(setNotice).toHaveBeenCalledTimes(1);
    expect(setNotice.mock.lastCall![0]).toMatchObject({
      message: "2 comments that agents propose wait in the comments panel.",
    });
    show(false);
    show(true);
    expect(setNotice).toHaveBeenCalledTimes(1);
  });

  test("waits behind an agent's question, which asks for an answer", () => {
    // Both come up when the talk ends, and there is room for one: the last to come would take it.
    const { setNotice, show, propose } = setup();
    show(false, true);
    propose("Which goal?");
    show(true, true);
    expect(setNotice).not.toHaveBeenCalled();
    show(true, false);
    expect(setNotice).toHaveBeenCalledTimes(1);
  });

  test("names the agent in quotation marks, and is not for the audience of a presented map", () => {
    const { setNotice, show, propose } = setup();
    show(true);
    propose("Which goal?");
    expect(setNotice.mock.lastCall![0]).toMatchObject({
      message: "“codex” proposes a comment. It waits in the comments panel.",
      offStage: true,
    });
  });
});
