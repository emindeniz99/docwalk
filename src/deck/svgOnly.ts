/**
 * Mermaid's SVG with the parts the sanitizer removes rewritten as plain SVG,
 * so that no text goes with them (decision 218): each `<foreignObject>` as
 * `<text>`, and each link as a group, which keeps the node in its place.
 *
 * This runs before the sanitizer and is no part of it. It works on an inert
 * document, takes nothing from a label but its characters, and its result goes
 * through DOMPurify, which still allows neither element.
 */
export function svgOnly(svg: string): string {
  if (!/<(?:foreignObject|a)\b/.test(svg)) return svg;
  const doc = new DOMParser().parseFromString(svg, "text/html");
  for (const link of doc.querySelectorAll("svg a")) {
    const group = doc.createElementNS(SVG, "g");
    for (const name of ["class", "transform"]) {
      const value = link.getAttribute(name);
      if (value) group.setAttribute(name, value);
    }
    group.append(...link.childNodes);
    link.replaceWith(group);
  }
  const font = rootFont(doc);
  for (const label of doc.querySelectorAll("foreignObject")) {
    // A <switch> draws only its first child: the HTML label or, after it, a
    // fallback that neither wraps nor always shows (one <text> per line).
    const alternatives = label.closest("switch");
    (alternatives ?? label).replaceWith(labelText(label, font));
  }
  return doc.documentElement.outerHTML;
}

const SVG = "http://www.w3.org/2000/svg";
/** Normal line height of the slides' and Mermaid's fonts. */
const LINE_HEIGHT = 1.15;

interface Font {
  family: string;
  size: number;
}

/** The font of the whole diagram, which Mermaid sets in a rule for the SVG's id. */
function rootFont(doc: Document): Font {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(doc.querySelector("svg style")?.textContent ?? "");
  const id = `#${doc.querySelector("svg")?.id}`;
  const style = [...sheet.cssRules].find(
    (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText === id,
  )?.style;
  return {
    family: style?.fontFamily || "sans-serif",
    size: Number.parseFloat(style?.fontSize ?? "") || 16,
  };
}

/** One line of an HTML label; `code` stands left and in a fixed-width font, as Mermaid's CSS has it. */
interface Line {
  text: string;
  bold: boolean;
  code: boolean;
}

/** The label's lines as its `<br>`s and an event's `<code>` block break them. */
function linesOf(label: Element): Line[] {
  const lines: Line[] = [{ text: "", bold: false, code: false }];
  // Not a walk over `childNodes`: a form's inputs can stand in its place.
  const nodes = document.createTreeWalker(label, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const line = lines.at(-1) as Line;
    if (node.nodeName === "BR" || (node.nodeName === "CODE" && line.text)) {
      lines.push({ text: "", bold: false, code: false });
    }
    if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue) continue;
    line.text += node.nodeValue;
    line.bold ||= node.parentElement?.closest("b, strong") != null;
    line.code ||= node.parentElement?.closest("code") != null;
  }
  // As in HTML, a break at the end starts no line.
  if (!lines.at(-1)?.text.trim()) lines.pop();
  return lines;
}

/** `lines` wrapped at spaces to `width`, and whether every word fits it. */
function wrap(lines: Line[], width: number, { family, size }: Font) {
  const canvas = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
  let fits = true;
  const rows = lines.flatMap((line) => {
    canvas.font = `${line.bold ? "bold " : ""}${size}px ${line.code ? "monospace" : family}`;
    const texts = [""];
    // Not \s: an event's data holds together with no-break spaces.
    for (const word of line.text.split(/[ \t\r\n]+/).filter(Boolean)) {
      const longer = texts.at(-1) ? `${texts.at(-1)} ${word}` : word;
      if (longer === word || canvas.measureText(longer).width <= width) texts.splice(-1, 1, longer);
      else texts.push(word);
      if (canvas.measureText(word).width > width) fits = false;
    }
    return texts.map((text) => ({ ...line, text }));
  });
  return { rows, fits };
}

/**
 * One `<text>` per line, in the middle of the box the HTML label had. A label
 * too long for its box gets smaller type: Mermaid cuts it off there, which
 * rule 3 forbids, and past the box it can be white on white.
 */
function labelText(label: Element, font: Font): SVGElement {
  const [x, y, width, height] = ["x", "y", "width", "height"].map(
    (name) => Number.parseFloat(label.getAttribute(name) ?? "") || 0,
  ) as [number, number, number, number];
  const lines = linesOf(label);
  const inherited = label.closest("[font-size]")?.getAttribute("font-size") ?? "";
  let size = Number.parseFloat(inherited) || font.size;
  let { rows, fits } = wrap(lines, width, { ...font, size });
  for (let i = 0; i < 30 && !(fits && rows.length * size * LINE_HEIGHT <= height); i++) {
    size *= 0.92;
    ({ rows, fits } = wrap(lines, width, { ...font, size }));
  }
  // The colours Mermaid gives as HTML's `color`, which SVG text does not use.
  const colour = label.querySelector(".node-icon-text")
    ? "white"
    : (label.firstElementChild as HTMLElement | null)?.style.color;
  const group = document.createElementNS(SVG, "g");
  for (const [i, row] of rows.entries()) {
    if (!row.text) continue;
    const text = document.createElementNS(SVG, "text");
    text.textContent = row.text;
    const middle = y + height / 2 + (i + 0.5 - rows.length / 2) * size * LINE_HEIGHT;
    const attributes = {
      x: row.code ? x : x + width / 2,
      // The baseline: a third of the letters' size under the line's middle.
      y: middle + size * 0.35,
      "text-anchor": row.code ? "start" : "middle",
      "font-size": `${size}px`,
      ...(row.bold && { "font-weight": "bold" }),
      ...(row.code && { "font-family": "monospace" }),
      ...(colour && { fill: colour }),
    };
    for (const [name, value] of Object.entries(attributes)) text.setAttribute(name, String(value));
    group.append(text);
  }
  return group;
}
