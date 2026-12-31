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
    while (link.firstChild) group.append(link.firstChild);
    link.replaceWith(group);
  }
  const font = rootFont(doc);
  const widthOf = textWidths(font);
  for (const label of doc.querySelectorAll("foreignObject")) {
    // It went with a label or a <switch> round it.
    if (!label.isConnected) continue;
    // A <switch> draws only its first child: the HTML label or, after it, a
    // fallback that neither wraps nor always shows (one <text> per line).
    const alternatives = label.closest("switch");
    (alternatives ?? label).replaceWith(labelText(label, font.size, widthOf));
  }
  return doc.documentElement.outerHTML;
}

const SVG = "http://www.w3.org/2000/svg";
/** On a label set smaller to fit its box: its font size, in the diagram's own units. */
export const SHRUNK_LABEL = "data-docwalk-shrunk";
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

interface Face {
  bold: boolean;
  code: boolean;
}

/** One line of an HTML label; `code` stands left and in a fixed-width font, as Mermaid's CSS has it. */
interface Line extends Face {
  text: string;
}

/** The label's lines as its `<br>`s and an event's `<code>` block break them. */
function linesOf(label: Element): Line[] {
  const plain: Face = { bold: false, code: false };
  const lines: Line[] = [{ text: "", ...plain }];
  const faces = new Map<Node, Face>();
  // Not a walk over `childNodes`: a form's inputs can stand in its place.
  const nodes = document.createTreeWalker(label, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const { nodeName } = node;
    const line = lines.at(-1) as Line;
    const face = faces.get(node.parentNode as Node) ?? plain;
    if (node.nodeType !== Node.TEXT_NODE) {
      faces.set(node, {
        bold: face.bold || nodeName === "B" || nodeName === "STRONG",
        code: face.code || nodeName === "CODE",
      });
      if (nodeName === "BR" || (nodeName === "CODE" && line.text)) {
        lines.push({ text: "", ...plain });
      }
    } else if (node.nodeValue) {
      line.text += node.nodeValue;
      line.bold ||= face.bold;
      line.code ||= face.code;
    }
  }
  // As in HTML, a break at the end starts no line.
  if (!lines.at(-1)?.text.trim()) lines.pop();
  return lines;
}

type TextWidths = (text: string, face: Face) => number;

/**
 * The width of a text in the diagram's font and size. Each text is measured
 * once: a hostile diagram can hold 25,000 words, and fitting them measures at
 * thirty sizes, so every width past the first is arithmetic.
 */
function textWidths({ family, size }: Font): TextWidths {
  const canvas = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
  const known = new Map<string, number>();
  return (text, { bold, code }) => {
    const font = `${bold ? "bold " : ""}${size}px ${code ? "monospace" : family}`;
    const key = `${font} ${text}`;
    let width = known.get(key);
    if (width === undefined) {
      canvas.font = font;
      width = canvas.measureText(text).width;
      known.set(key, width);
    }
    return width;
  };
}

/** A line as its words, each with its width in the diagram's own size. */
interface Words extends Face {
  words: string[];
  widths: number[];
  space: number;
}

/** Where the rows of `line` start when it wraps at spaces to `width`: indexes into its words. */
function rowStarts({ widths, space }: Words, width: number): number[] {
  const starts = [0];
  let row = widths[0] ?? 0;
  for (let i = 1; i < widths.length; i++) {
    const word = widths[i] as number;
    row += space + word;
    if (row <= width) continue;
    starts.push(i);
    row = word;
  }
  return starts;
}

/**
 * One `<text>` per line, in the middle of the box the HTML label had. A label
 * too long for its box gets smaller type: Mermaid cuts it off there, which
 * rule 3 forbids, and past the box it can be white on white.
 */
function labelText(label: Element, fontSize: number, widthOf: TextWidths): SVGElement {
  const [x, y, width, height] = ["x", "y", "width", "height"].map(
    (name) => Number.parseFloat(label.getAttribute(name) ?? "") || 0,
  ) as [number, number, number, number];
  const lines: Words[] = linesOf(label).map(({ text, bold, code }) => {
    const face = { bold, code };
    // Not \s: an event's data holds together with no-break spaces.
    const words = text.split(/[ \t\r\n]+/).filter(Boolean);
    const widths = words.map((word) => widthOf(word, face));
    return { ...face, words, widths, space: widthOf(" ", face) };
  });
  const widest = lines.flatMap(({ widths }) => widths).reduce((a, b) => Math.max(a, b), 0);
  const inherited = label.closest("[font-size]")?.getAttribute("font-size") ?? "";
  let size = Number.parseFloat(inherited) || fontSize;
  let shrunk = false;
  for (let i = 0; i < 30; i++) {
    // The box in the units the words were measured in.
    const room = (width * fontSize) / size;
    const rows = lines.reduce((sum, line) => sum + rowStarts(line, room).length, 0);
    if (widest <= room && rows * size * LINE_HEIGHT <= height) break;
    size *= 0.92;
    shrunk = true;
  }
  const rows = lines.flatMap((line) =>
    rowStarts(line, (width * fontSize) / size).map((start, i, starts) => ({
      ...line,
      text: line.words.slice(start, starts[i + 1]).join(" "),
    })),
  );
  // The colours Mermaid gives as HTML's `color`, which SVG text does not use.
  const colour = label.querySelector(".node-icon-text")
    ? "white"
    : (label.firstElementChild as HTMLElement | null)?.style.color;
  const group = document.createElementNS(SVG, "g");
  // What shows below the diagram's own size, for the note on text too small to read (255).
  if (shrunk) group.setAttribute(SHRUNK_LABEL, String(size));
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
