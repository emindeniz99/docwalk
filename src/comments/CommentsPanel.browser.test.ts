import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { diagramKey, type AnchorIndex } from "./anchors";
import { CommentsPanel } from "./CommentsPanel";
import { cleanAuthor } from "./schema";
import type { Anchor, DocComment } from "./types";
import type { CommentsApi } from "./useComments";
import type { ProposalsApi } from "./useProposals";

/**
 * Keyboard and screen-reader users post a comment with Tab and Enter. The
 * Add button disables as the text clears, and a disabled button loses focus
 * to <body>: the user lost their place, and in the phone sheet focus left
 * the open dialog. Focus must stay in the panel, on the text box, ready for
 * the next comment (WCAG 2.4.3).
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const index: AnchorIndex = {
  headings: [{ slug: "goals", title: "Goals", depth: 2, sectionId: "goals" }],
  bySlug: new Map([["goals", { slug: "goals", title: "Goals", depth: 2, sectionId: "goals" }]]),
  diagrams: [],
};

/** No agent has proposed anything. */
const NO_PROPOSALS: ProposalsApi = {
  items: [],
  propose: () => null,
  accept: () => false,
  drop: () => {},
};

function Harness({ sheet, unreadable = false }: { sheet: boolean; unreadable?: boolean }) {
  const [comments, setComments] = useState<DocComment[]>([]);
  const [author, setAuthor] = useState("");
  const api: CommentsApi = {
    comments,
    deleted: [],
    ready: true,
    key: "sha256:test",
    legacyKey: null,
    unidentified: false,
    persistent: !unreadable,
    unreadable,
    author,
    setAuthor,
    markEdit: () => {},
    add: (anchor: Anchor, text: string) => {
      const name = cleanAuthor(author);
      setComments((list) => [
        ...list,
        {
          id: `c${list.length}`,
          anchor,
          text,
          ...(name === null ? {} : { author: name }),
          created: 1,
          updated: 1,
          resolved: false,
        },
      ]);
      return true;
    },
    update: () => {},
    remove: () => {},
    setResolved: () => {},
    importFile: async () => ({ message: "", tone: "info" }),
    offers: [],
    acceptOffers: () => {},
    declineOffers: () => {},
  };
  return h(CommentsPanel, {
    proposals: NO_PROPOSALS,
    isOpen: true,
    onClose: () => {},
    sheet,
    api,
    index,
    nodes: new Map(),
    defaultAnchor: { kind: "heading", slug: "goals" },
    focusAnchor: null,
    focusComment: null,
    onShowWords: () => {},
    onWordsDone: () => {},
    onGoTo: () => {},
    sidecarName: "doc.comments.json",
  });
}

let root: Root | null = null;
function mount(props: { sheet: boolean; unreadable?: boolean }) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(h(Harness, props)));
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

describe("adding a comment keeps keyboard focus in the panel", () => {
  test.each([
    ["side panel", false],
    ["phone sheet: focus stays inside the open dialog", true],
  ])("%s", async (_name, sheet) => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(h(Harness, { sheet })));
    const textarea = document.querySelector<HTMLTextAreaElement>(".docwalk-comments-textarea")!;
    await userEvent.click(textarea);
    await userEvent.keyboard("Why not a queue?");
    await userEvent.tab();
    expect(document.activeElement?.textContent).toBe("Add comment");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.body.textContent).toContain("Why not a queue?");
    expect(document.activeElement).toBe(textarea);
    const panel = document.querySelector(sheet ? '[role="dialog"]' : ".docwalk-comments-side")!;
    expect(panel.contains(document.activeElement)).toBe(true);
  });
});

const nameField = () => document.querySelector<HTMLInputElement>(".docwalk-comments-author-input")!;

describe("the optional display name (decision 97)", () => {
  test("is empty by default and comments are written without a name", async () => {
    mount({ sheet: false });
    expect(nameField().value).toBe("");
    expect(nameField().getAttribute("maxlength")).toBe("40");
    await userEvent.click(document.querySelector(".docwalk-comments-textarea")!);
    await userEvent.keyboard("No name here");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.poll(() => document.body.textContent).toContain("No name here");
    expect(document.querySelector(".docwalk-comments-author")).toBeNull();
  });

  test("a name shows on the comments written under it, as plain text", async () => {
    mount({ sheet: false });
    await userEvent.click(nameField());
    // Markup in a name is text, never an element.
    await userEvent.keyboard("<b>Reviewer A</b>");
    await userEvent.click(document.querySelector(".docwalk-comments-textarea")!);
    await userEvent.keyboard("Named note");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.poll(() => document.querySelector(".docwalk-comments-author")).not.toBeNull();
    const author = document.querySelector(".docwalk-comments-author")!;
    expect(author.textContent).toBe("<b>Reviewer A</b>");
    expect(author.children).toHaveLength(0);
    expect(author.closest(".docwalk-comments-item")?.querySelector("b")).toBeNull();
  });

  test("the field says where the name goes", () => {
    mount({ sheet: false });
    const field = nameField();
    const note = document.getElementById(field.getAttribute("aria-describedby") ?? "none");
    expect(note?.textContent).toContain("in the clear");
  });
});

test("a document whose saved comments cannot be read says so instead of claiming the browser cannot save", () => {
  mount({ sheet: false, unreadable: true });
  expect(document.querySelector(".docwalk-comments-warning")?.textContent).toContain(
    "could not be read",
  );
});

/** An api that holds `comments` and does nothing. */
const fakeApi = (comments: DocComment[]): CommentsApi => ({
  comments,
  deleted: [],
  ready: true,
  key: "sha256:test",
  legacyKey: null,
  unidentified: false,
  persistent: true,
  unreadable: false,
  author: "",
  setAuthor: () => {},
  markEdit: () => {},
  add: () => true,
  update: () => {},
  remove: () => {},
  setResolved: () => {},
  importFile: async () => ({ message: "", tone: "info" }),
  offers: [],
  acceptOffers: () => {},
  declineOffers: () => {},
});

/** Shows a fixed list of comments in the side panel. */
function showList(comments: DocComment[], over: Partial<CommentsApi> = {}) {
  const api: CommentsApi = { ...fakeApi(comments), ...over };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      h(CommentsPanel, {
        proposals: NO_PROPOSALS,
        isOpen: true,
        onClose: () => {},
        sheet: false,
        api,
        index,
        nodes: new Map(),
        defaultAnchor: null,
        focusAnchor: null,
        focusComment: null,
        onShowWords: () => {},
        onWordsDone: () => {},
        onGoTo: () => {},
        sidecarName: "doc.comments.json",
      }),
    ),
  );
}

/** The meta line ("date · edited · resolved") of the comment that says `text`. */
const metaOf = (text: string) =>
  [...document.querySelectorAll(".docwalk-comments-item")]
    .find((item) => item.querySelector(".docwalk-comments-text")?.textContent === text)
    ?.querySelector(".docwalk-comments-meta")?.textContent;

/** The filter button that lists resolved comments. */
const resolvedFilter = () =>
  [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) =>
    b.textContent?.startsWith("Resolved"),
  )!;

describe('"edited" means the text changed (decisions 171 and 185)', () => {
  const at = 1_700_000_000_000;
  const goals: Anchor = { kind: "heading", slug: "goals" };
  const c = (text: string, over: Partial<DocComment>): DocComment => ({
    id: text.replaceAll(" ", "-"),
    anchor: goals,
    text,
    created: at,
    updated: at,
    resolved: false,
    ...over,
  });

  test("a reopened comment whose text never changed does not read edited", () => {
    // Reopening moved `updated`; the text still dates from the comment's creation.
    showList([c("Reopened", { updated: at + 2, edited: at })]);
    expect(metaOf("Reopened")).toBeDefined();
    expect(metaOf("Reopened")).not.toContain("edited");
  });

  test("a comment whose text changed reads edited, open or resolved", async () => {
    showList([
      c("Changed", { updated: at + 5, edited: at + 5 }),
      c("Changed then resolved", { updated: at + 9, edited: at + 5, resolved: true }),
    ]);
    expect(metaOf("Changed")).toContain("edited");
    await userEvent.click(resolvedFilter());
    await expect.poll(() => metaOf("Changed then resolved")).toContain("edited");
  });

  test("a comment written before 171 has no field and reads as it did", async () => {
    // Shared links and sidecar files from older builds keep their old label.
    showList([
      c("Old and changed", { updated: at + 5 }),
      c("Old and untouched", {}),
      c("Old and resolved", { updated: at + 5, resolved: true }),
    ]);
    expect(metaOf("Old and changed")).toContain("edited");
    expect(metaOf("Old and untouched")).not.toContain("edited");
    await userEvent.click(resolvedFilter());
    await expect.poll(() => metaOf("Old and resolved")).toBeDefined();
    expect(metaOf("Old and resolved")).not.toContain("edited");
  });
});

describe("a newer text a link or a file brought (decision 196)", () => {
  // The reader agrees to a text only after reading it, so the panel shows the
  // offered text beside the comment it would replace, with both answers.
  const at = 1_700_000_000_000;
  const goals: Anchor = { kind: "heading", slug: "goals" };
  const mine = (id: string, text: string, resolved = false): DocComment => ({
    id,
    anchor: goals,
    text,
    created: at,
    updated: at,
    resolved,
  });
  const offerFor = (c: DocComment, text: string): DocComment => ({ ...c, text, updated: at + 10 });
  const itemOf = (text: string) =>
    [...document.querySelectorAll(".docwalk-comments-item")].find(
      (item) => item.querySelector(".docwalk-comments-text")?.textContent === text,
    )!;
  const button = (within: Element, name: string) =>
    [...within.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === name)!;

  test("shows the offered text under the comment as plain text, and the comment keeps its own", () => {
    const a = mine("a", "Mine");
    const markup = '<img src=x onerror="alert(1)"><b>bold</b>';
    showList([a, mine("b", "Untouched")], { offers: [offerFor(a, markup)] });
    const offer = itemOf("Mine").querySelector(".docwalk-comments-offer")!;
    expect(offer.querySelector(".docwalk-comments-offer-text")?.textContent).toBe(markup);
    // Markup in a link's text is text, never an element.
    expect(offer.querySelector("img, b, script")).toBeNull();
    expect(itemOf("Untouched").querySelector(".docwalk-comments-offer")).toBeNull();
  });

  test("each answer goes to that comment only", async () => {
    const a = mine("a", "First");
    const b = mine("b", "Second");
    const acceptOffers = vi.fn<CommentsApi["acceptOffers"]>();
    const declineOffers = vi.fn<CommentsApi["declineOffers"]>();
    showList([a, b], {
      offers: [offerFor(a, "First, theirs"), offerFor(b, "Second, theirs")],
      acceptOffers,
      declineOffers,
    });
    await userEvent.click(button(itemOf("First"), "Use this text"));
    expect(acceptOffers).toHaveBeenCalledExactlyOnceWith(["a"]);
    await userEvent.click(button(itemOf("Second"), "Keep my text"));
    expect(declineOffers).toHaveBeenCalledExactlyOnceWith(["b"]);
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Your text stays.");
  });

  test("a line above the list counts every offer and answers them all, the ones under the other filter too", async () => {
    // A resolved comment is not in view under "Open": without the line its offer would wait unseen.
    const a = mine("a", "Open one");
    const b = mine("b", "Resolved one", true);
    const acceptOffers = vi.fn<CommentsApi["acceptOffers"]>();
    const declineOffers = vi.fn<CommentsApi["declineOffers"]>();
    showList([a, b], {
      offers: [offerFor(a, "A"), offerFor(b, "B")],
      acceptOffers,
      declineOffers,
    });
    const line = document.querySelector(".docwalk-comments-offers")!;
    expect(line.textContent).toContain("2 comments have a newer text from a link or a file.");
    await userEvent.click(button(line, "Keep all mine"));
    expect(declineOffers).toHaveBeenCalledExactlyOnceWith(["a", "b"]);
    await userEvent.click(button(line, "Use all"));
    expect(acceptOffers).toHaveBeenCalledExactlyOnceWith(["a", "b"]);
  });

  test("without offers the panel shows neither the line nor the buttons", () => {
    showList([mine("a", "Mine")]);
    expect(document.querySelector(".docwalk-comments-offers")).toBeNull();
    expect(document.querySelector(".docwalk-comments-offer")).toBeNull();
  });

  test("answering keeps keyboard focus in the panel", async () => {
    // The pressed button goes away with the offer; focus on <body> would leave
    // Escape unable to close the panel (decision 135).
    const a = mine("a", "Mine");
    function Live() {
      const [offers, setOffers] = useState([offerFor(a, "Theirs")]);
      return h(CommentsPanel, {
        proposals: NO_PROPOSALS,
        isOpen: true,
        onClose: () => {},
        sheet: false,
        api: { ...fakeApi([a]), offers, declineOffers: () => setOffers([]) },
        index,
        nodes: new Map(),
        defaultAnchor: null,
        focusAnchor: null,
        focusComment: null,
        onShowWords: () => {},
        onWordsDone: () => {},
        onGoTo: () => {},
        sidecarName: "doc.comments.json",
      });
    }
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(h(Live)));
    await userEvent.click(button(itemOf("Mine"), "Keep my text"));
    await expect.poll(() => document.querySelector(".docwalk-comments-offer")).toBeNull();
    expect(document.querySelector(".docwalk-comments-side")?.contains(document.activeElement)).toBe(
      true,
    );
    expect(document.activeElement).not.toBe(document.body);
  });
});

/** A comment on node `node` of the one diagram under Goals. */
const on = (node: string, id: string, created: number): DocComment => ({
  id,
  anchor: { kind: "node", heading: "goals", diagram: 0, node },
  text: `On ${node}, ${id}`,
  created,
  updated: created,
  resolved: false,
});

describe("comments on the nodes of one diagram (decision 132)", () => {
  test("group by node, one group per node, whatever order they were written in", () => {
    // Every node of one diagram sorts at the same place, so the comments fell
    // back to creation order: a, b, a gave three groups and two with one key.
    const diagramIndex: AnchorIndex = {
      ...index,
      diagrams: [{ heading: "goals", diagram: 0, source: "a --> b", sig: "1", sectionId: "goals" }],
    };
    const comments = [on("a", "first", 1), on("b", "second", 2), on("a", "third", 3)];
    const api: CommentsApi = {
      comments,
      deleted: [],
      ready: true,
      key: "sha256:test",
      legacyKey: null,
      unidentified: false,
      persistent: true,
      unreadable: false,
      author: "",
      setAuthor: () => {},
      markEdit: () => {},
      add: () => true,
      update: () => {},
      remove: () => {},
      setResolved: () => {},
      importFile: async () => ({ message: "", tone: "info" }),
      offers: [],
      acceptOffers: () => {},
      declineOffers: () => {},
    };
    const errors = vi.spyOn(console, "error");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        h(CommentsPanel, {
          proposals: NO_PROPOSALS,
          isOpen: true,
          onClose: () => {},
          sheet: false,
          api,
          index: diagramIndex,
          nodes: new Map([
            [
              diagramKey("goals", 0),
              [
                { id: "a", label: "a" },
                { id: "b", label: "b" },
              ],
            ],
          ]),
          defaultAnchor: null,
          focusAnchor: null,
          focusComment: null,
          onShowWords: () => {},
          onWordsDone: () => {},
          onGoTo: () => {},
          sidecarName: "doc.comments.json",
        }),
      ),
    );
    const groups = [...document.querySelectorAll(".docwalk-comments-group")].map((g) => [
      g.querySelector(".docwalk-comments-anchor")?.textContent,
      [...g.querySelectorAll(".docwalk-comments-item")].length,
    ]);
    expect(groups).toEqual([
      ["Diagram node a", 2],
      ["Diagram node b", 1],
    ]);
    // React reports two siblings with one key as an error.
    expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
    errors.mockRestore();
  });
});

describe("a comment on selected words (decision 208)", () => {
  const quote = { text: "one table", before: "We keep every entry in ", after: ". Writes go to " };
  const picked: Anchor = { kind: "heading", slug: "goals", quote };
  const added = vi.fn<CommentsApi["add"]>();
  const wordsDone = vi.fn<() => void>();
  const showWords = vi.fn<(comment: DocComment) => void>();

  /** The panel as the page opens it, with `words` picked and the text under Goals as given. */
  function open(
    words: Anchor | null,
    comments: DocComment[] = [],
    text = "We keep every entry in one table. Writes go to one place.",
  ) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const draw = (over: { focusComment?: { id: string } }) =>
      act(() =>
        root!.render(
          h(CommentsPanel, {
            proposals: NO_PROPOSALS,
            isOpen: true,
            onClose: () => {},
            sheet: false,
            api: { ...fakeApi(comments), add: added.mockReturnValue(true) },
            index: {
              ...index,
              headings: [
                ...index.headings,
                { slug: "risks", title: "Risks", depth: 2, sectionId: "risks" },
              ],
              textUnder: () => text,
            },
            nodes: new Map(),
            defaultAnchor: { kind: "heading", slug: "risks" },
            focusAnchor: words,
            focusComment: null,
            onGoTo: () => {},
            onShowWords: showWords,
            onWordsDone: wordsDone,
            sidecarName: "doc.comments.json",
            ...over,
          }),
        ),
      );
    draw({});
    return draw;
  }
  afterEach(() => {
    vi.clearAllMocks();
  });
  const box = () => document.querySelector<HTMLTextAreaElement>(".docwalk-comments-textarea")!;
  const write = async (text: string) => {
    await userEvent.type(box(), text);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
  };

  test("opens ready to write about the words, which the text box names to a screen reader", async () => {
    open(picked);
    expect(document.activeElement).toBe(box());
    const about = document.getElementById(box().getAttribute("aria-describedby")!);
    // Nothing about lost words while they are there.
    expect(about?.textContent).toBe("About these words“one table”");
    await write("Two.");
    expect(added).toHaveBeenCalledWith(picked, "Two.");
    expect(wordsDone).toHaveBeenCalledTimes(1);
  });

  test("another heading picked for the comment leaves the words behind", async () => {
    // The words stand under Goals: kept on Risks, the comment would be orphaned at once.
    open(picked);
    await userEvent.click(document.querySelector(".docwalk-select-button")!);
    await userEvent.click(
      [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === "Risks")!,
    );
    expect(document.querySelector(".docwalk-comments-words")).toBeNull();
    await write("Which ones?");
    expect(added).toHaveBeenCalledWith({ kind: "heading", slug: "risks" }, "Which ones?");
  });

  test("the words can be dropped, and focus stays on the text box", async () => {
    open(picked);
    await userEvent.click(document.querySelector('[aria-label="Comment on the heading instead"]')!);
    expect(wordsDone).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(box());
  });

  test("words an edit took away stay with the comment, and the form says they are gone", async () => {
    // Without them the half-written text would be posted about the whole section.
    open(picked, [], "We split entries by month.");
    const about = document.getElementById(box().getAttribute("aria-describedby")!);
    expect(about?.textContent).toContain("“one table”");
    expect(about?.textContent).toContain("no longer in the text");
    await write("Hm.");
    expect(added).toHaveBeenCalledWith(picked, "Hm.");
  });

  test("so do words whose heading was renamed: no other heading takes the comment", async () => {
    const lost: Anchor = { kind: "heading", slug: "aims", quote };
    open(lost);
    expect(document.querySelector(".docwalk-select-button")?.textContent).toBe("#aims");
    expect(document.querySelector(".docwalk-comments-words")?.textContent).toContain(
      "no longer in the text",
    );
    await write("Hm.");
    expect(added).toHaveBeenCalledWith(lost, "Hm.");
  });

  test("pressing the words of an open comment shows it when the panel listed the resolved ones", async () => {
    // Only open comments have words on the page: under Resolved the press seemed to do nothing.
    const on = (id: string, resolved: boolean): DocComment => ({
      id,
      anchor: picked,
      text: `About ${id}`,
      created: 1,
      updated: 1,
      resolved,
    });
    const comments = [on("done", true), on("todo", false)];
    const view = open(null, comments);
    const list = () => document.querySelector(".docwalk-comments-list")!.textContent;
    await userEvent.click(page.getByRole("radio", { name: /Resolved/ }));
    expect(list()).toContain("About done");
    view({ focusComment: { id: "todo" } });
    expect(list()).toContain("About todo");
    expect((document.activeElement as HTMLElement).dataset["comment"]).toBe("todo");
  });

  test("a lost quote cannot reorder the text around it", () => {
    // It comes from a link or a file. An override in it ran on over "under #goals".
    const lost: DocComment = {
      id: "lost",
      anchor: {
        kind: "heading",
        slug: "goals",
        quote: { text: "gone\u2069\u202eexe.txt", before: "", after: "" },
      },
      text: "x",
      created: 1,
      updated: 1,
      resolved: false,
    };
    open(null, [lost]);
    const label = document.querySelector(".docwalk-comments-was")!;
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    let after = walker.nextNode() as Text;
    while (!after.data.includes("under")) after = walker.nextNode() as Text;
    const at = after.data.indexOf("under");
    const x = [0, 1, 2, 3, 4].map((i) => {
      const letter = document.createRange();
      letter.setStart(after, at + i);
      letter.setEnd(after, at + i + 1);
      return letter.getBoundingClientRect().left;
    });
    expect(x).toEqual(x.toSorted((a, b) => a - b));
  });

  test("a comment shows its words as text, and pressing them goes there; an orphaned one says what it lost", async () => {
    const markup = "<img src=x onerror=alert(1)> in the text";
    const at = (id: string, text: string): DocComment => ({
      id,
      anchor: { kind: "heading", slug: "goals", quote: { text, before: "", after: "" } },
      text: `About ${id}`,
      created: 1,
      updated: 1,
      resolved: false,
    });
    const kept = at("kept", markup);
    open(null, [kept, at("lost", "gone words")], markup);
    expect(document.querySelector(".docwalk-comments-list img")).toBeNull();
    const words = document.querySelector<HTMLElement>(".docwalk-comments-quote")!;
    expect(words.textContent).toBe(`“${markup}”`);
    await userEvent.click(words);
    expect(showWords).toHaveBeenCalledWith(kept);
    const lost = document.querySelector(".docwalk-comments-orphaned")!;
    expect(lost.querySelector(".docwalk-comments-was")?.textContent).toBe(
      "“gone words” under #goals",
    );
    expect(lost.querySelector(".docwalk-comments-quote")).toBeNull();
  });
});

test("a long list does not squeeze the Open and Resolved buttons", async () => {
  // The panel scrolls as one column; the filter gave up its height to the list below it.
  await page.viewport(1400, 700);
  showList(
    Array.from({ length: 12 }, (_, i) => ({
      id: `c${i}`,
      anchor: { kind: "heading", slug: "goals" },
      text: `Comment ${i}`,
      created: i,
      updated: i,
      resolved: false,
    })),
  );
  const panel = document.querySelector<HTMLElement>(".docwalk-comments-side")!;
  panel.style.position = "fixed";
  const filter = document.querySelector<HTMLElement>(".docwalk-comments-filter")!;
  const button = filter.querySelector<HTMLElement>("button, label, [role=radio]")!;
  expect(filter.getBoundingClientRect().height).toBeGreaterThanOrEqual(
    button.getBoundingClientRect().height,
  );
});
