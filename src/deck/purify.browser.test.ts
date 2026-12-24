import { afterEach, describe, expect, test } from "vitest";
import { prepareDiagramSource, renderDiagram } from "./mermaid";
import { purifyHtml, purifySvg } from "./purify";

afterEach(() => {
  document.body.replaceChildren();
});

/** themeCSS in front matter would put attacker CSS into the diagram's <style>. */
const THEME_CSS =
  "config:\n  themeCSS: \".node rect { background-image: image-set('https://evil.invalid/7.png' 1x) }\"\n";

describe("Mermaid front matter is stripped the way Mermaid reads it (decision 26)", () => {
  // Mermaid 12 accepts whitespace after the opening `---` (and CRLF); a strip
  // that wants `---\n` exactly let the config through, and with it themeCSS.
  const variants = {
    plain: `---\n${THEME_CSS}---\nflowchart LR\n  A-->B`,
    "trailing space after the opening fence": `--- \n${THEME_CSS}---\nflowchart LR\n  A-->B`,
    "tab after the opening fence": `---\t\n${THEME_CSS}---\nflowchart LR\n  A-->B`,
    "trailing space after the closing fence": `---\n${THEME_CSS}--- \nflowchart LR\n  A-->B`,
    CRLF: `---\r\n${THEME_CSS.replaceAll("\n", "\r\n")}---\r\nflowchart LR\r\n  A-->B`,
    "indented fences": `  ---\n${THEME_CSS}  ---\nflowchart LR\n  A-->B`,
    // An indented `---` ends this strip earlier than Mermaid would end the
    // block; what follows must not be left as a second block for Mermaid.
    "indented fence inside the block": `---\nx: 1\n  ---\n---\n${THEME_CSS}---\nflowchart LR\n  A-->B`,
  };

  for (const [name, source] of Object.entries(variants)) {
    test(`${name}: no config reaches Mermaid`, () => {
      const cleaned = prepareDiagramSource(source);
      expect(cleaned).not.toMatch(/themeCSS|evil\.invalid/);
      expect(cleaned.trimStart().startsWith("---")).toBe(false);
      expect(cleaned).toMatch(/flowchart LR/);
    });
  }

  test("the trailing-space bypass renders without fetching anything", async () => {
    const host = document.createElement("figure");
    document.body.append(host);
    const result = await renderDiagram(host, variants["trailing space after the opening fence"]);
    expect(result.ok).toBe(true);
    expect(host.innerHTML).not.toContain("evil.invalid");
  });
});

const svgWith = (css: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>${css}</style><rect width="5" height="5"/></svg>`;
const styleOf = (css: string) => purifySvg(svgWith(css)).querySelector("style")?.textContent ?? "";

describe("purifySvg drops CSS that can fetch", () => {
  // Mermaid's own CSS is a known shape, but a diagram's config or a pre-pass
  // gap can still smuggle rules in; the sanitizer is the last line.
  const fetching = {
    "url()": ".a { background: url(https://evil.invalid/1.png) }",
    "image-set()": ".a { background-image: image-set('https://evil.invalid/2.png' 1x) }",
    "-webkit-image-set()":
      ".a { background-image: -webkit-image-set('https://evil.invalid/3.png' 1x) }",
    "@import": "@import 'https://evil.invalid/4.css'; .b { fill: red }",
    "escaped url": ".a { background: u\\72l(https://evil.invalid/5.png) }",
    "escaped url in a custom property":
      ".a { --x: u\\72l(https://evil.invalid/6.png); background: var(--x) }",
    "@font-face": "@font-face { font-family: x; src: url(https://evil.invalid/7.woff2) }",
  };

  for (const [name, css] of Object.entries(fetching)) {
    test(`${name} does not survive`, () => {
      expect(styleOf(css)).not.toContain("evil.invalid");
    });
  }

  test("ordinary rules survive, so diagrams keep their look", () => {
    const css = styleOf(
      "#m .node rect { fill: #ececff; stroke: #9370db } #m .edgePath path { stroke-width: 2px }",
    );
    expect(css).toContain(".node rect");
    expect(css).toContain(".edgePath path");
  });

  test("a real Mermaid diagram keeps every rule of its stylesheet", async () => {
    const host = document.createElement("figure");
    document.body.append(host);
    await renderDiagram(host, "flowchart LR\n  A[Ledger] --> B{Journal}\n  B --> C((Done))");
    const rules = host.querySelector("style")?.textContent ?? "";
    expect(rules).toMatch(/\.node rect/);
    expect(rules.length).toBeGreaterThan(1000);
  });
});

describe("markup DOMPurify cannot read (sanitize() returns null)", () => {
  // The parser drops <body> for a <frameset> that comes before any text, and
  // DOMPurify then has nothing to walk. Appended as it is, that null shows as
  // the word "null" where the content was.
  const FRAMESET =
    '<p id="a"></p><frameset onload="dwXssRan=1"><frame src="https://evil.invalid/">';

  test("HTML shows as its own source: text only, and none of it missing", () => {
    const fragment = purifyHtml(FRAMESET);
    expect(fragment.textContent).toBe(FRAMESET);
    expect(fragment.querySelectorAll("*")).toHaveLength(0);
  });

  test("a diagram is refused, so its error note and source show", () => {
    expect(() => purifySvg(`<svg><rect/></svg>${FRAMESET}`)).toThrow("unknown error");
  });
});

describe("HTML labels and links in a diagram leave as plain SVG (decision 218)", () => {
  // foreignObject is the classic way HTML gets through an SVG sanitizer, so
  // its text is copied out and nothing else is: no element, no attribute.
  const label = (html: string, attributes = 'x="0" y="0" width="90" height="40"') =>
    `<svg xmlns="http://www.w3.org/2000/svg" id="m" viewBox="0 0 100 50"><style>#m{font-family:serif;font-size:16px}</style><g><foreignObject ${attributes}>${html}</foreignObject></g></svg>`;
  const hostile = {
    script: label("Label<script>dwXssRan=1</script>"),
    "event handlers": label(
      'Label<img src="x" onerror="dwXssRan=1"><div onclick="dwXssRan=1" onpointerenter="dwXssRan=1">b</div>',
    ),
    "remote image, frame and media": label(
      'Label<img src="https://evil.invalid/1.png" srcset="https://evil.invalid/2.png 2x"><iframe src="https://evil.invalid/"></iframe><video poster="https://evil.invalid/3.png"></video><object data="https://evil.invalid/4"></object>',
    ),
    "a style element": label(
      "Label<style>@import 'https://evil.invalid/1.css'; text { fill: url(https://evil.invalid/2.svg#a) }</style>",
    ),
    "inline styles with url()": label(
      '<div style="color: url(https://evil.invalid/1); background: url(https://evil.invalid/2.png)">Label</div>',
    ),
    "a nested svg": label(
      'Label<svg onload="dwXssRan=1"><image href="https://evil.invalid/1.png"/><foreignObject width="9" height="9"><img src="x" onerror="dwXssRan=1"></foreignObject><use href="https://evil.invalid/2.svg#a"/></svg>',
    ),
    "math as the way back to HTML": label(
      'Label<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=dwXssRan=1&gt;"></math>',
    ),
    "annotation-xml as an HTML integration point": label(
      'Label<math><annotation-xml encoding="text/html"><style><img src=x onerror=dwXssRan=1></style></annotation-xml></math>',
    ),
    "a style that ends in another namespace": label(
      'Label<svg></p><style><a id="</style><img src=x onerror=dwXssRan=1>">',
    ),
    "a label that breaks out of the SVG": label(
      'Label</div></foreignObject></g></svg><img src="x" onerror="dwXssRan=1"><svg><g><foreignObject>',
    ),
    "markup written as text": label("Label &lt;img src=x onerror=dwXssRan=1&gt;"),
    "a comment and a CDATA section": label(
      "Label<!--<img src=x onerror=dwXssRan=1>--><![CDATA[<img src=x onerror=dwXssRan=1>]]>",
    ),
    "a form with clobbering names": label(
      'Label<form id="body"><input name="childNodes"><input name="localName"></form>',
    ),
    "a link around the label": `<svg xmlns="http://www.w3.org/2000/svg"><a xlink:href="javascript:dwXssRan=1" href="https://evil.invalid/" transform="translate(9 9)" class="x&quot; onload=&quot;dwXssRan=1" onclick="dwXssRan=1"><foreignObject width="90" height="40">Label</foreignObject></a></svg>`,
    "a size nothing fits": label("Label Label", 'x="NaN" y="1e999" width="-5" height="0"'),
    "type of any size": label("Label", 'width="9" height="9" font-size="1e999px"'),
  };

  test.each(Object.entries(hostile))("%s: text at most", async (_name, svg) => {
    const host = document.createElement("div");
    host.append(purifySvg(svg));
    document.body.append(host);
    expect(host.textContent).toContain("Label");
    const tags = new Set([...host.querySelectorAll("*")].map((el) => el.localName));
    expect([...tags].filter((tag) => !["svg", "g", "text", "style"].includes(tag))).toEqual([]);
    for (const el of host.querySelectorAll("*")) {
      expect(el.namespaceURI).toBe("http://www.w3.org/2000/svg");
      for (const { name, value } of el.attributes) {
        expect(name).not.toMatch(/^on|href|^src/i);
        expect(value).not.toContain("evil.invalid");
      }
    }
    for (const style of host.querySelectorAll("style")) {
      expect(style.textContent).not.toContain("evil.invalid");
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(Reflect.get(globalThis, "dwXssRan")).toBeUndefined();
  });
});
