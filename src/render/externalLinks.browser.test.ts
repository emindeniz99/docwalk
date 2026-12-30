/**
 * A link to another site opens in a new tab (decision 245): in the same tab it
 * ended the talk. The attributes are docwalk's, set after both sanitizers, so
 * the document chooses neither the target nor the relation.
 */
import { afterEach, describe, expect, test } from "vitest";
import { documentHtml } from "./toHtml";
import { purifyHtml } from "../deck/purify";
import { openBlockFocus } from "../deck/focus";
import { markFocusTarget } from "../deck/focusTargets";
import { buildSlide } from "../deck/slides";
import { buildPage, offline } from "../export/pages";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";

afterEach(() => {
  for (const el of document.body.querySelectorAll("[data-test], .docwalk-focus")) el.remove();
});

function render(markdown: string): HTMLElement {
  const host = document.createElement("article");
  host.dataset["test"] = "";
  host.append(purifyHtml(documentHtml(parseMarkdown(markdown))));
  document.body.append(host);
  return host;
}

const attributes = (a: Element) => ({
  href: a.getAttribute("href"),
  target: a.getAttribute("target"),
  rel: a.getAttribute("rel"),
});
const described = (a: Element) =>
  (a.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join("");
const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" };

describe("a link to another site", () => {
  test.each([
    ["a Markdown link", "[site](https://example.com/a)", "https://example.com/a"],
    ["an http link", "[site](http://example.com/a)", "http://example.com/a"],
    ["an address with no scheme", "[site](//example.com/a)", "//example.com/a"],
    ["a bare URL", "See https://example.com/a today", "https://example.com/a"],
    ["a www autolink", "See www.example.com today", "http://www.example.com"],
    ["a raw HTML link", '<a href="https://example.com/a">site</a>', "https://example.com/a"],
    ["a link in a table", "| A |\n| - |\n| [t](https://example.com/a) |", "https://example.com/a"],
    ["a link in a footnote", "Cited[^1].\n\n[^1]: https://example.com/a", "https://example.com/a"],
  ])("%s opens in a new tab, and a screen reader is told", (_, markdown, href) => {
    const link = render(markdown).querySelector(`a[href="${href}"]`)!;
    expect(attributes(link)).toEqual({ href, ...NEW_TAB });
    expect(described(link)).toBe("Opens in a new tab");
  });

  test("the note is not part of the words", () => {
    const host = render("See [the site](https://example.com/).");
    expect(host.textContent!.trim()).toBe("See the site.");
  });

  test("the document chooses neither target nor relation", () => {
    const host = render(
      '<a href="https://example.com/" target="_top" rel="opener">a</a> ' +
        '<a href="#here" target="_blank" rel="opener">b</a> ' +
        '<a href="mailto:x@example.com" target="_blank" rel="opener">c</a>\n\n## Here',
    );
    const [a, b, c] = host.querySelectorAll("a");
    expect(attributes(a!)).toEqual({ href: "https://example.com/", ...NEW_TAB });
    expect(attributes(b!)).toEqual({ href: "#here", target: null, rel: null });
    expect(attributes(c!)).toEqual({ href: "mailto:x@example.com", target: null, rel: null });
  });

  test("section links, footnote links, mail and this site's own pages stay in the tab", () => {
    const own = `${location.origin}/other`;
    const host = render(
      `[a](#here) [b](mailto:x@example.com) [c](${own}) Cited[^1].\n\n## Here\n\n[^1]: Note.`,
    );
    const links = [...host.querySelectorAll("a[href]")];
    expect(links.length).toBeGreaterThan(4);
    for (const link of links) {
      expect(link.getAttribute("target"), link.getAttribute("href")!).toBeNull();
      expect(described(link)).not.toContain("new tab");
    }
  });

  test("a link a footnote reference describes keeps that description", () => {
    const host = render('<a href="https://example.com/" aria-describedby="x">a</a>');
    const ids = host.querySelector("a")!.getAttribute("aria-describedby")!.split(" ");
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe("user-content-x");
  });

  test("the copy of a table in the focus view keeps the new tab and the note", () => {
    const table = render("| A |\n| - |\n| [t](https://example.com/a) |").querySelector("table")!;
    markFocusTarget(table);
    openBlockFocus(table);
    const link = document.querySelector(".docwalk-focus a")!;
    expect(attributes(link)).toEqual({ href: "https://example.com/a", ...NEW_TAB });
    expect(described(link)).toBe("Opens in a new tab");
  });

  test("an export keeps the link, with no target and no note about one", () => {
    // An export's sanitizer takes `target` off, so the file must not promise a new tab.
    const plan = sectionize(parseMarkdown("## One\n\n[site](https://example.com/a)"));
    const element = buildSlide(plan.sections[0]!);
    const page = buildPage(
      document,
      { element, title: "One", address: "one/1" },
      { current: 1, total: 1 },
      { title: "T", slides: [], size: { width: 1280, height: 720 } },
      offline,
    );
    const link = page.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://example.com/a");
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("aria-describedby")).toBeNull();
  });
});
