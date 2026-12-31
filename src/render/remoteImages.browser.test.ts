import { act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { buildSlide } from "../deck/slides";
import { offline, prepareSlide } from "../export/pages";
import { mapPlan } from "../map/layout";
import { renderFrames } from "../map/frames";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import { DocumentView } from "../shell/DocumentView";
import { MoreMenu } from "../shell/MoreMenu";
import {
  LOAD_REMOTE_IMAGES_KEY,
  enableClickToLoad,
  loadBlockedImage,
  setLoadRemoteImages,
} from "./remoteImages";
import { BLOCKED_IMAGE_CLASS } from "./toHtml";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// `.invalid` never resolves, so loading one of these contacts nobody. The page remembers what a
// reader loaded (decision 268), so each test has addresses of its own.
let count = 0;
let REMOTE = "";
let OTHER = "";

let root: Root | null = null;

beforeEach(() => {
  count++;
  REMOTE = `https://images.invalid/chart-${count}.png`;
  OTHER = `https://images.invalid/other-${count}.png`;
  localStorage.clear();
  setLoadRemoteImages(false);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  localStorage.clear();
});

function render(node: ReactNode): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(node));
  return container;
}

/** A slide body built by the real pipeline: rehype-sanitize, the gate, then DOMPurify. */
function slideBody(markdown: string): HTMLElement {
  const section = buildSlide(sectionize(parseMarkdown(markdown)).sections[0] as never);
  document.body.append(section);
  return section.querySelector(".docwalk-slide-body") as HTMLElement;
}

describe("the gate survives the whole pipeline", () => {
  test("a protocol-relative image has no src after DOMPurify, so the browser fetches nothing", () => {
    // DOMPurify's URI rule allows a leading `/`, so only the gate stops `//host`.
    const img = slideBody("## Img\n\n![pixel](//tracker.invalid/p.png?id=viewer)\n").querySelector(
      "img",
    ) as HTMLImageElement;
    expect(img.getAttribute("src")).toBeNull();
    expect(img.classList.contains(BLOCKED_IMAGE_CLASS)).toBe(true);
    // The button semantics are not stripped by DOMPurify.
    expect(img.getAttribute("role")).toBe("button");
    expect(img.tabIndex).toBe(0);
  });
});

function blocked(markdown = `## Img\n\n![Chart](${REMOTE})\n`) {
  const body = slideBody(markdown);
  const stop = enableClickToLoad(body);
  return { body, stop, img: body.querySelector("img") as HTMLImageElement };
}

describe("click-to-load", () => {
  test("clicking a blocked image loads it and turns it back into a plain image", async () => {
    const { img } = blocked();
    await userEvent.click(img);
    expect(img.getAttribute("src")).toBe(REMOTE);
    expect(img.classList.contains(BLOCKED_IMAGE_CLASS)).toBe(false);
    expect(img.getAttribute("role")).toBeNull();
    expect(img.hasAttribute("tabindex")).toBe(false);
  });

  test("Enter on a focused blocked image loads it, so keyboard users are not locked out", async () => {
    const { img } = blocked();
    img.focus();
    await userEvent.keyboard("{Enter}");
    expect(img.getAttribute("src")).toBe(REMOTE);
  });

  test("a click that loads an image inside a link does not follow the link", () => {
    const { img } = blocked(`## Img\n\n[![Chart](${REMOTE})](https://elsewhere.invalid/)\n`);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    img.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(img.getAttribute("src")).toBe(REMOTE);
  });

  test("only https is ever loaded, whatever data-docwalk-src holds", () => {
    // CSP allows https images only; anything else must stay a placeholder.
    for (const src of ["http://images.invalid/a.png", "javascript:alert(1)", "data:,x"]) {
      const img = document.createElement("img");
      img.className = BLOCKED_IMAGE_CLASS;
      img.setAttribute("data-docwalk-src", src);
      expect(loadBlockedImage(img)).toBe(false);
      expect(img.getAttribute("src")).toBeNull();
    }
  });

  test("an exported slide keeps the placeholder but not the button, since nothing can load it there", () => {
    const { body } = blocked(`## Img\n\n![Chart](${REMOTE} "A title")\n`);
    const img = prepareSlide(body, offline).querySelector("img") as HTMLImageElement;
    expect(img.classList.contains(BLOCKED_IMAGE_CLASS)).toBe(true);
    for (const attr of ["src", "data-docwalk-src", "role", "tabindex", "aria-label", "title"]) {
      expect(img.hasAttribute(attr)).toBe(false);
    }
    expect(img.alt).toBe("Chart");
  });

  test("after cleanup a click no longer loads anything", async () => {
    const { img, stop } = blocked();
    stop();
    await userEvent.click(img);
    expect(img.getAttribute("src")).toBeNull();
  });
});

/** The generated text a pseudo-element shows, or "" when it shows nothing. */
function visibleText(el: Element, pseudo: "::before" | "::after"): string {
  const style = getComputedStyle(el, pseudo);
  return style.display === "none" ? "" : style.content;
}

describe("a blocked image reads as a placeholder that offers to load", () => {
  // Review pass 2: the gated image showed the browser's broken-image icon,
  // and "click to load" lived only in a hover title, which touch screens
  // never show. A phone viewer saw a broken image and never learned one tap
  // would load it, which defeats decision 33's click-to-load design.
  test("it shows its alt text and where it would load from as visible text, not a broken image", () => {
    const { img } = blocked();
    const frame = img.parentElement as HTMLElement;
    expect(visibleText(frame, "::before")).toContain("Chart");
    expect(visibleText(frame, "::after")).toContain("Load image from images.invalid");
    // The <img> itself would draw the broken-image icon, so it is not what shows.
    expect(getComputedStyle(img).opacity).toBe("0");
    expect(frame.getBoundingClientRect().height).toBeGreaterThan(20);
  });

  test("a tap on the visible label lands on the image button and loads it", async () => {
    const { img } = blocked();
    const box = (img.parentElement as HTMLElement).getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom - 4);
    expect(hit).toBe(img);
    await userEvent.click(img);
    expect(img.getAttribute("src")).toBe(REMOTE);
    // Loaded, it is a plain image again: no label, no frame of its own.
    expect(visibleText(img.parentElement as HTMLElement, "::after")).not.toContain("Load image");
    expect(getComputedStyle(img).opacity).toBe("1");
  });

  test("keyboard focus on the hidden image shows on the placeholder", () => {
    const { img } = blocked();
    img.focus({ focusVisible: true } as FocusOptions);
    const frame = img.parentElement as HTMLElement;
    expect(document.activeElement).toBe(img);
    expect(getComputedStyle(frame).outlineStyle).toBe("solid");
  });

  test("an export, where nothing can load it, does not offer to load it", () => {
    const { body } = blocked();
    const img = prepareSlide(body, offline).querySelector("img") as HTMLImageElement;
    expect(visibleText(img.parentElement as HTMLElement, "::after")).not.toContain("Load image");
  });
});

describe("a picture the reader loaded stays loaded (decision 268)", () => {
  // No `.invalid` picture can load. For these tests it has, so the page hears no failure.
  const unheard = (event: Event) => {
    if (event.target instanceof HTMLImageElement) event.stopImmediatePropagation();
  };
  beforeEach(() => window.addEventListener("error", unheard, true));
  afterEach(() => window.removeEventListener("error", unheard, true));

  const two = () => `## Img\n\n![Chart](${REMOTE})\n\n![Other](${OTHER})\n`;
  const images = (body: ParentNode) => [...body.querySelectorAll("img")];
  const isBlocked = (img: HTMLImageElement) =>
    img.classList.contains(BLOCKED_IMAGE_CLASS) && !img.hasAttribute("src");

  test("a later build shows that address unblocked, and no other", async () => {
    const { img } = blocked(two());
    await userEvent.click(img);
    const [chart, other] = images(slideBody(two()));
    expect(chart!.getAttribute("src")).toBe(REMOTE);
    expect(isBlocked(chart!)).toBe(false);
    expect(chart!.hasAttribute("role")).toBe(false);
    expect(chart!.closest(".docwalk-blocked-frame")).toBeNull();
    expect(isBlocked(other!)).toBe(true);
  });

  test("the document view shows it too", async () => {
    const { img } = blocked();
    await userEvent.click(img);
    const view = render(h(DocumentView, { root: parseMarkdown(`![Chart](${REMOTE})\n`) }));
    expect(view.querySelector("img")?.getAttribute("src")).toBe(REMOTE);
  });

  test.each(["{Enter}", " "])("loaded with %j counts as with a click", async (key) => {
    const { img } = blocked();
    img.focus();
    await userEvent.keyboard(key);
    expect(isBlocked(slideBody(`![Chart](${REMOTE})\n`).querySelector("img")!)).toBe(false);
  });

  test("an address that no reader loaded stays blocked, whatever set its src", () => {
    // Only a click, Enter or Space counts: a script that loads one image is not the reader.
    const { img } = blocked();
    loadBlockedImage(img);
    expect(isBlocked(slideBody(`![Chart](${REMOTE})\n`).querySelector("img")!)).toBe(true);
  });

  test("a protocol-relative source that the reader loaded is the same address later", async () => {
    const relative = REMOTE.slice("https:".length);
    const { img } = blocked(`![Chart](${relative})\n`);
    await userEvent.click(img);
    expect(slideBody(`![Chart](${relative})\n`).querySelector("img")?.getAttribute("src")).toBe(
      REMOTE,
    );
  });

  test("a <picture> keeps no remote source that the reader did not load", async () => {
    const markdown = `<picture><source srcset="${OTHER}"><img src="${REMOTE}" alt="Chart"></picture>\n`;
    const { img } = blocked(markdown);
    await userEvent.click(img);
    const again = slideBody(markdown);
    expect(again.querySelector("img")?.getAttribute("src")).toBe(REMOTE);
    expect(again.querySelector("source")?.hasAttribute("srcset")).toBe(false);
  });

  test("the memory is in the page alone: nothing is stored", async () => {
    const { img } = blocked();
    await userEvent.click(img);
    for (const storage of [localStorage, sessionStorage]) {
      expect(JSON.stringify({ ...storage })).not.toContain("images.invalid");
    }
    expect(location.href).not.toContain("images.invalid");
  });
});

// A broken picture with no button cannot be asked for again (decision 268).
describe("a picture that fails is not remembered", () => {
  const markdown = () => `![Chart](${REMOTE})\n`;
  const unmount: (() => void)[] = [];
  afterEach(() => {
    for (const stop of unmount.splice(0)) stop();
  });

  /** One build of each view, and the picture it shows. */
  const VIEWS: [string, () => HTMLImageElement][] = [
    ["slides", () => blocked(markdown()).img],
    [
      "document",
      () => {
        const view = render(h(DocumentView, { root: parseMarkdown(markdown()) }));
        unmount.push(() => {
          act(() => root?.unmount());
          root = null;
          view.remove();
        });
        return view.querySelector("img")!;
      },
    ],
    [
      "map",
      () => {
        const host = document.createElement("div");
        document.body.append(host);
        const frames = renderFrames(host, mapPlan(parseMarkdown(markdown())));
        unmount.push(() => {
          frames.dispose();
          host.remove();
        });
        return host.querySelector("img")!;
      },
    ],
  ];
  const isBlocked = (img: HTMLImageElement) =>
    img.classList.contains(BLOCKED_IMAGE_CLASS) && !img.hasAttribute("src");
  const failed = (img: HTMLImageElement) =>
    new Promise((resolve) => img.addEventListener("error", resolve, { once: true }));

  test.each(VIEWS)(
    "after a click in the %s view, the next build offers it again",
    async (_name, build) => {
      const img = build();
      const error = failed(img);
      await userEvent.click(img);
      await error;
      for (const stop of unmount.splice(0)) stop();
      expect(isBlocked(build())).toBe(true);
    },
  );

  test("also when it loaded once and fails in a later build", async () => {
    const unheard = (event: Event) => event.stopImmediatePropagation();
    window.addEventListener("error", unheard, true);
    const { img } = blocked(markdown());
    await userEvent.click(img);
    const later = slideBody(markdown()).querySelector("img")!;
    expect(isBlocked(later)).toBe(false);
    // The host has gone away by then.
    window.removeEventListener("error", unheard, true);
    const again = slideBody(markdown()).querySelector("img")!;
    await failed(again);
    expect(isBlocked(slideBody(markdown()).querySelector("img")!)).toBe(true);
  });
});

describe("always load remote images", () => {
  test("document mode loads remote images once the setting is on, and blocks them again when off", () => {
    const view = render(h(DocumentView, { root: parseMarkdown(`![Chart](${REMOTE})\n`) }));
    const src = () => view.querySelector("img")?.getAttribute("src") ?? null;
    expect(src()).toBeNull();
    act(() => setLoadRemoteImages(true));
    expect(src()).toBe(REMOTE);
    act(() => setLoadRemoteImages(false));
    expect(src()).toBeNull();
  });

  test("document mode wires click-to-load", async () => {
    const view = render(h(DocumentView, { root: parseMarkdown(`![Chart](${REMOTE})\n`) }));
    await userEvent.click(view.querySelector("img") as HTMLImageElement);
    expect(view.querySelector("img")?.getAttribute("src")).toBe(REMOTE);
  });

  test("the More menu toggle is a checkbox item and the choice survives a reload", async () => {
    render(
      h(MoreMenu, {
        actions: [],
        loop: false,
        onLoopChange: () => {},
        advance: null,
        onAdvanceChange: () => {},
      }),
    );
    await userEvent.click(document.querySelector('button[aria-label="More actions"]')!);
    const item = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((el) =>
      el.textContent?.includes("Always load remote images"),
    ) as HTMLElement;
    expect(item).toBeDefined();
    expect(item.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(item);
    // A viewer preference, not a token: localStorage is the right place (decision 35 covers tokens only).
    expect(localStorage.getItem(LOAD_REMOTE_IMAGES_KEY)).toBe("true");
  });

  test("the menu's other actions still run next to the toggle", async () => {
    let ran = 0;
    const Icon = (() => null) as never;
    render(
      h(MoreMenu, {
        actions: [{ id: "a", label: "Do it", Icon, run: () => ran++ }],
        loop: false,
        onLoopChange: () => {},
        advance: null,
        onAdvanceChange: () => {},
      }),
    );
    await userEvent.click(document.querySelector('button[aria-label="More actions"]')!);
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (el) => el.textContent === "Do it",
    ) as HTMLElement;
    await userEvent.click(item);
    expect(ran).toBe(1);
    expect(localStorage.getItem(LOAD_REMOTE_IMAGES_KEY)).toBeNull();
  });
});
