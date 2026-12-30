import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { setLocale } from "../paraglide/runtime.js";
import { openDiagramFocus } from "./focus";
import { copyDiagramParse, diagramLinks, renderDiagrams } from "./mermaid";

/*
 * Decision 253: a diagram's `click` and `link` lines give its nodes addresses, which the
 * drawing drops (218). The focus view lists them as ordinary links. The addresses come
 * from Mermaid's parse, and every one is hostile input (rule 5).
 */

afterEach(async () => {
  document.body.replaceChildren();
  await page.viewport(1280, 800);
  await setLocale("en", { reload: false });
});

async function draw(source: string): Promise<HTMLElement> {
  const root = document.createElement("div");
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.className = "language-mermaid";
  code.textContent = source;
  pre.append(code);
  root.append(pre);
  document.body.append(root);
  const [result] = await renderDiagrams(root);
  if (!result?.ok) throw new Error(result?.error);
  return root.querySelector<HTMLElement>(".docwalk-diagram")!;
}

const view = () => document.querySelector<HTMLElement>(".docwalk-focus");
const button = () =>
  view()?.querySelector<HTMLButtonElement>(
    'button[aria-label="Links"], button[aria-label="Bağlantılar"]',
  ) ?? null;
const list = () => view()?.querySelector<HTMLElement>(".docwalk-diagram-links") ?? null;
const anchors = () => [...(list()?.querySelectorAll<HTMLAnchorElement>("a") ?? [])];

async function openView(source: string): Promise<HTMLElement> {
  const host = await draw(source);
  openDiagramFocus(host);
  expect(view()).not.toBeNull();
  return host;
}

const LINKED = [
  "flowchart LR",
  '  a[Alpha] --> b["Beta<br/>two"] --> c --> d',
  '  click a href "https://example.com/alpha" "a tip"',
  '  click b "mailto:team@example.com"',
  '  click c "http://example.com/c"',
].join("\n");

describe("the addresses a diagram's parse gives (decision 253)", () => {
  test("a flowchart's click lines, with the label as written and the id without one", async () => {
    const host = await draw(LINKED);
    expect(diagramLinks(host)).toEqual([
      { label: "Alpha", href: "https://example.com/alpha" },
      { label: "Beta two", href: "mailto:team@example.com" },
      { label: "c", href: "http://example.com/c" },
    ]);
  });

  test.each([
    [
      "a class diagram",
      'classDiagram\n  class Animal\n  class Dog["The dog"]\n  link Animal "https://example.com/animal"\n  click Dog href "https://example.com/dog"',
      [
        { label: "Animal", href: "https://example.com/animal" },
        { label: "The dog", href: "https://example.com/dog" },
      ],
    ],
    [
      "a state diagram",
      'stateDiagram-v2\n  state "Long name" as S2\n  [*] --> S1\n  S1 --> S2\n  click S1 "https://example.com/one" "tip"\n  click S2 href "https://example.com/two"',
      [
        { label: "S1", href: "https://example.com/one" },
        { label: "Long name", href: "https://example.com/two" },
      ],
    ],
    [
      "a gantt chart",
      'gantt\n  section A\n  Write it :t1, 2024-01-01, 1d\n  click t1 href "https://example.com/task"',
      [{ label: "Write it", href: "https://example.com/task" }],
    ],
    [
      "a sequence diagram",
      'sequenceDiagram\n  participant A as Alice\n  link A: Dashboard @ https://example.com/d\n  links A: {"Wiki": "https://example.com/w"}\n  A->>A: hi',
      [
        { label: "Alice: Dashboard", href: "https://example.com/d" },
        { label: "Alice: Wiki", href: "https://example.com/w" },
      ],
    ],
  ])("%s", async (_type, source, expected) => {
    expect(diagramLinks(await draw(source))).toEqual(expected);
  });

  test("an entity in a label is the character it stands for", async () => {
    const host = await draw(
      'flowchart LR\n  a["#quot;Q#quot; #amp; #35;"]\n  click a "https://example.com/"',
    );
    expect(diagramLinks(host)[0]?.label).toBe('"Q" & #');
  });

  // Only an absolute http, https or mailto address is a link: everything else could run
  // script, carry a page of its own, or lead back into the app.
  test.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "  javascript:alert(1)",
    "java\tscript:alert(1)",
    "java\u0001script:alert(1)",
    "\u0000javascript:alert(1)",
    "jav&#x61;script:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "blob:https://example.com/x",
    "tel:+100",
    "//example.com/protocol-relative",
    "/relative",
    "#section",
    "example.com/no-scheme",
  ])("%j is not listed, in a flowchart or a state diagram", async (address) => {
    const flow = await draw(`flowchart LR\n  a --> b\n  click a href "${address}"`);
    expect(diagramLinks(flow)).toEqual([]);
    const state = await draw(`stateDiagram-v2\n  S1 --> S2\n  click S1 href "${address}"`);
    expect(diagramLinks(state)).toEqual([]);
  });

  test("markup in a label and an address stays text in the list", async () => {
    await openView(
      'flowchart LR\n  a["<img src=x onerror=alert(1)><a href=javascript:alert(2)>A</a>"]\n  click a href "https://example.com/<script>alert(3)</script>"',
    );
    await userEvent.click(button()!);
    expect(list()!.querySelectorAll("img, script, a a")).toHaveLength(0);
    expect(anchors()).toHaveLength(1);
    // The URL parser has encoded what an address may not hold.
    expect(anchors()[0]!.getAttribute("href")).toContain("%3Cscript%3E");
    expect(anchors()[0]!.textContent).not.toContain("<script>");
  });

  test("a very long address is listed whole and wraps inside a 390 px screen", async () => {
    await page.viewport(390, 844);
    const address = `https://example.com/${"a".repeat(20_000)}`;
    await openView(`flowchart LR\n  a[Long]\n  click a href "${address}"`);
    await userEvent.click(button()!);
    expect(anchors()[0]!.getAttribute("href")).toBe(address);
    expect(anchors()[0]!.textContent).toContain(address);
    const box = list()!.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(list()!.scrollWidth).toBeLessThanOrEqual(list()!.clientWidth);
    expect(list()!.scrollHeight).toBeGreaterThan(list()!.clientHeight);
  });

  test("a diagram drawn again from the cache, and a copy of its host, keep the links", async () => {
    const first = await draw(LINKED);
    const again = await draw(LINKED);
    expect(diagramLinks(again)).toEqual(diagramLinks(first));
    const copy = first.parentElement!.cloneNode(true) as HTMLElement;
    const host = copy.querySelector<HTMLElement>(".docwalk-diagram")!;
    expect(diagramLinks(host)).toEqual([]);
    copyDiagramParse(first.parentElement!, [copy]);
    expect(diagramLinks(host)).toEqual(diagramLinks(first));
  });
});

describe("the Links button of the diagram view (decision 253)", () => {
  test("a diagram without a usable link has none", async () => {
    await openView(
      'flowchart LR\n  a --> b\n  click a callback\n  click b href "javascript:alert(1)"',
    );
    expect(button()).toBeNull();
  });

  test("lists each link's label and address, opened in a new tab with no opener and no referrer", async () => {
    await openView(LINKED);
    expect(list()!.hidden).toBe(true);
    expect(button()!.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(button()!);
    expect(list()!.hidden).toBe(false);
    expect(button()!.getAttribute("aria-expanded")).toBe("true");
    expect(anchors().map((a) => [...a.querySelectorAll("span")].map((s) => s.textContent))).toEqual(
      [
        ["Alpha", "https://example.com/alpha"],
        ["Beta two", "mailto:team@example.com"],
        ["c", "http://example.com/c"],
      ],
    );
    const [web, mail] = anchors();
    expect(web!.getAttribute("target")).toBe("_blank");
    expect(web!.getAttribute("rel")).toBe("noopener noreferrer");
    // Mail leaves the page as it is (decision 245).
    expect(mail!.getAttribute("target")).toBeNull();
    // Opening it is an act of the list: the first link has focus.
    expect(document.activeElement).toBe(web);
    await userEvent.click(button()!);
    expect(list()!.hidden).toBe(true);
  });

  test("a link to this app's own origin opens in a new tab too, so the talk stays", async () => {
    await openView(`flowchart LR\n  a\n  click a href "${location.origin}/other"`);
    await userEvent.click(button()!);
    expect(anchors()[0]!.getAttribute("target")).toBe("_blank");
    expect(anchors()[0]!.getAttribute("rel")).toBe("noopener noreferrer");
  });

  test("Escape closes the list first and returns focus to the button, then the view", async () => {
    await openView(LINKED);
    await userEvent.click(button()!);
    await userEvent.keyboard("{Escape}");
    expect(list()!.hidden).toBe(true);
    expect(view()).not.toBeNull();
    expect(document.activeElement).toBe(button());
    await userEvent.keyboard("{Escape}");
    expect(view()).toBeNull();
  });

  test("keys pressed in the list neither run the tour nor zoom, and reach nothing behind", async () => {
    await openView(LINKED);
    const reached: string[] = [];
    const listen = (event: KeyboardEvent) => reached.push(event.key);
    window.addEventListener("keydown", listen);
    await userEvent.click(button()!);
    const canvas = view()!.querySelector<HTMLElement>(".docwalk-focus-canvas")!;
    const before = canvas.getAttribute("style");
    await userEvent.keyboard("tbo+-{ArrowRight}{PageDown}{ }0");
    window.removeEventListener("keydown", listen);
    expect(reached).toEqual([]);
    expect(view()!.querySelector(".docwalk-tour-count")!.textContent).toBe("");
    expect(canvas.getAttribute("style")).toBe(before);
    expect(list()!.hidden).toBe(false);
  });

  test("Tab stays in the view and goes through the links", async () => {
    await openView(LINKED);
    await userEvent.click(button()!);
    const [first, second, third] = anchors();
    expect(document.activeElement).toBe(first);
    await userEvent.tab();
    expect(document.activeElement).toBe(second);
    await userEvent.tab();
    expect(document.activeElement).toBe(third);
    await userEvent.tab();
    expect(view()!.contains(document.activeElement)).toBe(true);
  });

  test("a hundred links are listed, and the rest are counted", async () => {
    const lines = Array.from(
      { length: 105 },
      (_, i) => `  n${i}\n  click n${i} href "https://example.com/${i}"`,
    );
    await openView(["flowchart TB", ...lines].join("\n"));
    await userEvent.click(button()!);
    expect(anchors()).toHaveLength(100);
    expect(list()!.textContent).toContain("5 more links are not listed.");
    expect(list()!.scrollHeight).toBeGreaterThan(list()!.clientHeight);
    expect(list()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
  });

  // Turkish has the longer words on Fit and Sketch.
  test.each(["en", "tr"] as const)(
    "at 390 px the toolbar stays one row with Links, and every button keeps its 44 px (%s)",
    async (locale) => {
      await page.viewport(390, 844);
      await setLocale(locale, { reload: false });
      await openView(LINKED);
      const buttons = [
        ...view()!.querySelectorAll<HTMLButtonElement>(".docwalk-focus-toolbar button"),
      ].filter((b) => !b.hidden);
      // Zoom out, zoom in, Fit, Fullscreen, Sketch, Tour, Links, Close.
      expect(buttons).toHaveLength(8);
      const boxes = buttons.map((b) => b.getBoundingClientRect());
      expect(new Set(boxes.map((box) => Math.round(box.top))).size).toBe(1);
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(390);
      }
    },
  );
});
