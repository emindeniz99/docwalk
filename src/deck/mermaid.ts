import type { Mermaid } from "mermaid";
import { m } from "../paraglide/messages.js";
import { remoteImageUrl } from "../render/toHtml";
import { fontStack, loadFonts } from "./measure";
import { purifySvg } from "./purify";

let loaded: Promise<Mermaid> | null = null;
/** The font stack Mermaid measures and draws labels in now. */
let drawnIn = "";

/** Mermaid is large; load it only when a document has a diagram. Its labels are set in `font`. */
async function loadMermaid(font: string): Promise<Mermaid> {
  loaded ??= import("mermaid").then(({ default: mermaid }) => {
    configure(mermaid, font);
    return mermaid;
  });
  // A failed load is not kept: the next render tries again (decision 146).
  loaded.catch(() => {
    loaded = null;
  });
  const mermaid = await loaded;
  if (font !== drawnIn) configure(mermaid, font);
  return mermaid;
}

function configure(mermaid: Mermaid, font: string): void {
  drawnIn = font;
  mermaid.initialize({
    ...fontSettings(mermaid.mermaidAPI.defaultConfig, font),
    startOnLoad: false,
    // Encodes HTML in labels and disables click handlers (decision 26).
    securityLevel: "strict",
    // SVG text labels only, so the SVG sanitizer can forbid foreignObject.
    htmlLabels: false,
    // Mermaid 12 defaults to ELK, a 447 kB gzip chunk on the first diagram.
    // Dagre (17 kB) lays the sample's diagrams out wider, which suits a
    // 16:9 slide (decision 26).
    layout: "dagre",
    // Keys a diagram's own config can never override.
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "maxTextSize",
      "htmlLabels",
      "layout",
      "suppressErrorRendering",
      "fontFamily",
    ],
    suppressErrorRendering: true,
    theme: "default",
  });
}

/** `font` for every font family in Mermaid's settings: some diagram types name one of their own. */
function fontSettings(settings: object, font: string): object {
  const own: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (/fontFamily$/i.test(key)) own[key] = font;
    else if (value && typeof value === "object") own[key] = fontSettings(value, font);
  }
  return own;
}

/**
 * The font stack for a diagram (decision 213): the slide body's, once the files
 * its labels need are in. Mermaid sizes boxes from the text, so a font that is
 * late or missing is left out of the stack, and the labels fit their boxes
 * whether it comes later or not. `onLate` runs when it does.
 */
async function diagramFont(source: string, onLate?: () => void): Promise<string> {
  // Without docwalk's stylesheet, as in a test of this module alone, there is no stack.
  const stack = fontStack("slide-body") || "sans-serif";
  // Mermaid's entity codes (`#eacute;` and numeric ones) are HTML's, with # for &; a space brings in the Latin file.
  const html = source.replace(/#(\d+);/g, "&#$1;").replace(/#([a-z]\w*);/gi, "&$1;");
  const text = `${source} ${new DOMParser().parseFromString(html, "text/html").body.textContent}`;
  await loadFonts([stack], text, onLate);
  return document.fonts.check(`16px ${stack}`, text)
    ? stack
    : stack.slice(stack.indexOf(",") + 1).trim();
}

/**
 * Remove what could make a diagram fetch from the network or change its own
 * security settings before Mermaid sees it:
 * - `%%{init: …}%%` and `%%{config: …}%%` directives;
 * - YAML front matter (`---` … `---` at the top), which can carry config;
 * - CSS `url(…)` in `style`/`classDef` lines.
 *
 * A font named in those lines goes too: a box sized for it would have another
 * size on a device without it (decision 213).
 *
 * Images are not handled here: shape data is YAML, which no regex reads the
 * way Mermaid does (plain, quoted or escaped keys, block or flow style).
 * `diagramImages` reads what Mermaid itself parsed instead.
 */
export function prepareDiagramSource(source: string): string {
  return stripFrontMatter(source)
    .replace(/%%\{[\s\S]*?\}%%/g, "")
    .replace(/url\(\s*[^)]*\)/gi, "none")
    .replace(/(?:^|;)[^\S\n]*(?:style|classDef|linkStyle)\s.*$/gm, (line) =>
      line.replace(/\b(font(?:-family)?)\s*:(?:\\,|[^,;])*/gi, "$1:inherit"),
    );
}

type ParsedDiagram = Awaited<ReturnType<Mermaid["mermaidAPI"]["getDiagramFromText"]>>;

/** The parts of Mermaid's parsed state that the checks below read. */
interface ParsedState {
  getData?: () => {
    nodes?: { img?: unknown }[];
    edges?: { id?: unknown; start?: unknown; end?: unknown }[];
  };
  getActors?: () => Map<string, { properties?: Record<string, unknown> }>;
}

type ParsedGraph = ReturnType<NonNullable<ParsedState["getData"]>>;

/** One edge as Mermaid's parse names it: its id and the ids of its two ends. */
export interface DiagramEdge {
  readonly id: string;
  readonly start: string;
  readonly end: string;
}

/**
 * The images a parsed diagram would load while Mermaid renders it, before
 * any SVG exists for DOMPurify to clean. Mermaid 12.2 fetches in two places:
 * a node's `img` shape data (preloaded with `new Image()` and `decode()`)
 * and a sequence actor's `icon` property (an `<image>` in the live page;
 * one starting with `@` points inside the SVG). `mermaidFetches.test.ts`
 * fails when a Mermaid upgrade adds another.
 */
function diagramImages(diagram: ParsedDiagram, graph: ParsedGraph | undefined): string[] {
  const db = diagram.db as ParsedState;
  const sources: string[] = [];
  for (const node of graph?.nodes ?? []) {
    if (node.img) sources.push(String(node.img));
  }
  for (const actor of db.getActors?.().values() ?? []) {
    const icon = actor.properties?.["icon"];
    if (icon && !String(icon).trim().startsWith("@")) sources.push(String(icon).trim());
  }
  return sources;
}

/**
 * The edges of a parsed flowchart, class, state or ER diagram. Other types
 * have none. `getData` runs once per parse: the state diagram's version
 * counts edges as it goes.
 */
function parsedEdges(graph: ParsedGraph | undefined): DiagramEdge[] {
  const edges: DiagramEdge[] = [];
  for (const edge of graph?.edges ?? []) {
    if (edge.id == null || edge.start == null || edge.end == null) continue;
    edges.push({ id: String(edge.id), start: String(edge.start), end: String(edge.end) });
  }
  return edges;
}

/**
 * Mermaid 12 reads front matter with `^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+`
 * (`src/diagram-api/regexes.ts`): whitespace may follow either fence, lines
 * may end in CR, and the fences may be indented. This strip accepts more
 * than that, never less: any `---` start, any closing fence indent. Because
 * a closing fence with another indent can end it earlier than Mermaid would,
 * it repeats until the source no longer starts with `---`, so no second
 * block is left for Mermaid to read.
 */
function stripFrontMatter(source: string): string {
  let rest = source;
  while (/^\s*-{3}/.test(rest)) {
    const block = /^\s*-{3}[^\n\r]*[\n\r][\s\S]*?[\n\r][^\S\n\r]*-{3}[^\S\n\r]*(?:[\n\r]|$)/.exec(
      rest,
    );
    // No closing fence: drop the opening line; what is left fails to parse.
    rest = block ? rest.slice(block[0].length) : rest.replace(/^\s*-{3}[^\n\r]*/, "");
  }
  return rest;
}

let counter = 0;

/** Diagrams that wait for Mermaid, in the order they came. */
const waiting: { host: HTMLElement; start: () => void }[] = [];
let drawing = false;

/**
 * Waits until no other diagram is being parsed or drawn; `endTurn` lets the next one start.
 *
 * Mermaid keeps what it parses in module state until the picture is finished: one parsed
 * graph per type for about half of the types, one parser for the others, and one title for all.
 * The deck, the document view, the map and a rebuild ask at the same time, and a parse
 * between another diagram's parse and its drawing gave that one an error, or this one's
 * nodes or title without a word (decision 216). So every call into Mermaid's state is made
 * within a turn.
 */
async function takeTurn(host: HTMLElement): Promise<void> {
  if (drawing) await new Promise<void>((start) => waiting.push({ host, start }));
  drawing = true;
}

/** A diagram on the screen goes before those of a hidden view, which nobody waits for. */
function endTurn(): void {
  const shown = waiting.findIndex(({ host }) => host.checkVisibility());
  const [next] = waiting.splice(Math.max(shown, 0), 1);
  if (next) next.start();
  else drawing = false;
}

/**
 * How long one diagram may keep its turn. Parsing and layout are tasks the timer cannot
 * interrupt, so it only ends a wait, for a diagram type's code on a stalled connection.
 */
export const DRAW_LIMIT_MS = 20_000;

const WORD_JOINER = "\u2060";

/**
 * In these two types Mermaid sets `$$…$$` as MathML inside a `<foreignObject>`, which
 * the sanitizer removes. A word joiner between the dollars, which has no width, makes it
 * draw the formula's source as text, as every other type does (decision 218).
 */
function withoutFormulas(type: string, source: string): string {
  return type === "sequence" || type === "classDiagram"
    ? source.replace(/\$(?=\$)/g, `$${WORD_JOINER}`)
    : source;
}

/** Parses, checks and draws one diagram. Only within a turn. */
async function drawDiagram(
  mermaid: Mermaid,
  id: string,
  prepared: string,
): Promise<{ svg: string; edges: DiagramEdge[] }> {
  let late = false;
  const draw = async () => {
    // Parse first and refuse a diagram that names an image: rendering a remote
    // one would contact that host with no click (rule 8, decision 26), and the
    // sanitizer takes any other out of the picture without a word (decision 222).
    const parsed = await mermaid.mermaidAPI.getDiagramFromText(prepared);
    // The turn is another diagram's by now.
    if (late) throw new Error(m.diagram_too_slow());
    const graph = (parsed.db as ParsedState).getData?.();
    const images = diagramImages(parsed, graph);
    if (images.some((src) => remoteImageUrl(src) !== null)) {
      throw new Error(m.diagram_remote_image());
    }
    if (images.length > 0) throw new Error(m.diagram_image());
    const edges = parsedEdges(graph);
    // Not `mermaid.render`: its own queue would wait for ever on a diagram that ran into the limit.
    const { svg } = await mermaid.mermaidAPI.render(id, withoutFormulas(parsed.type, prepared));
    return { svg: svg.replaceAll(`$${WORD_JOINER}`, "$"), edges };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      late = true;
      reject(new Error(m.diagram_too_slow()));
    }, DRAW_LIMIT_MS);
  });
  try {
    return await Promise.race([draw(), limit]);
  } finally {
    clearTimeout(timer);
  }
}

interface DiagramResult {
  ok: boolean;
  error?: string;
}

/**
 * Rendered diagrams by font stack and prepared source (decision 22, "cached
 * SVGs"), so a rebuild clones an unchanged diagram instead of rendering it
 * again. The rest of the Mermaid config is fixed in `configure`.
 * Each entry holds the sanitized nodes as rendered, before fitting.
 */
const rendered = new Map<string, { nodes: DocumentFragment; edges: readonly DiagramEdge[] }>();
/**
 * The edges of the diagram each host shows, from Mermaid's parse. The cache
 * entry carries them too, but a host outlives its entry: in a deck of more
 * than `RENDERED_LIMIT` diagrams the first hosts keep an SVG on the page
 * after the cache dropped it, and the tour still needs their edges (decision
 * 109). Keyed by the host, so they go with it.
 */
const edgesByHost = new WeakMap<HTMLElement, readonly DiagramEdge[]>();
/** Enough for several documents' diagrams; the oldest entry goes first. */
const RENDERED_LIMIT = 64;

/**
 * The edges of the diagram `renderDiagram` last rendered into `host`, as
 * Mermaid's own parse of its source named them; empty for a type without
 * edges, for a diagram that failed and for a host that was never rendered.
 * The SVG cannot say which nodes an edge joins (decision 109). No new parse
 * runs here.
 */
export function diagramEdges(host: HTMLElement): readonly DiagramEdge[] {
  return edgesByHost.get(host) ?? [];
}

const hostsIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(".docwalk-diagram")];

/**
 * Gives the diagrams in `copies` the edges of the ones in `original`, which
 * they were cloned from: the same diagrams in the same order. A clone is a
 * new host, so on its own it has none.
 */
export function copyDiagramEdges(original: HTMLElement, copies: HTMLElement[]): void {
  const hosts = hostsIn(original);
  for (const [i, copy] of copies.flatMap(hostsIn).entries()) {
    const edges = edgesByHost.get(hosts[i] as HTMLElement);
    if (edges) edgesByHost.set(copy, edges);
  }
}

function cloneChildren(from: Node): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const node of from.childNodes) fragment.append(node.cloneNode(true));
  return fragment;
}

function showSvg(host: HTMLElement, nodes: Node) {
  host.replaceChildren(nodes);
  host.classList.remove("docwalk-diagram-error");
  host.removeAttribute("data-load-failed");
  // The natural size, from the viewBox, lets fitting work without layout.
  const box = host.querySelector("svg")?.viewBox.baseVal;
  if (box && box.width > 0 && box.height > 0) {
    host.dataset["naturalWidth"] = String(box.width);
    host.dataset["naturalHeight"] = String(box.height);
  }
}

/** The visible note for a diagram that cannot be drawn, with its source beside it (rule 3). */
function showError(
  host: HTMLElement,
  source: string,
  reason: string,
  { loadFailed = false }: { loadFailed?: boolean } = {},
) {
  const pre = document.createElement("pre");
  pre.textContent = source;
  const note = document.createElement("p");
  note.className = "docwalk-diagnostic";
  note.textContent = m.diagram_error({ reason });
  host.replaceChildren(note, pre);
  host.classList.add("docwalk-diagram-error");
  host.toggleAttribute("data-load-failed", loadFailed);
  edgesByHost.delete(host);
}

/** Shows a diagram drawn before, if there is one. */
function showRendered(host: HTMLElement, key: string): boolean {
  const hit = rendered.get(key);
  if (!hit) return false;
  // Refresh its place, so the entries in use are the last to go.
  rendered.delete(key);
  rendered.set(key, hit);
  showSvg(host, hit.nodes.cloneNode(true));
  edgesByHost.set(host, hit.edges);
  return true;
}

/**
 * Render one diagram source into `host`. Never calls `bindFunctions`: no diagram gets interactive callbacks.
 * `reuse: false` skips the cache, for a second copy of a diagram in the same deck: a shared
 * SVG would repeat its element ids, and its arrowhead markers would point at the first copy.
 * `onLateFont` runs when the labels' font arrives after the diagram was drawn without it.
 * A diagram whose `stop` turned true while it waited for its turn is not drawn.
 */
export async function renderDiagram(
  host: HTMLElement,
  source: string,
  {
    reuse = true,
    stop = () => false,
    onLateFont,
  }: { reuse?: boolean; stop?: () => boolean; onLateFont?: (() => void) | undefined } = {},
): Promise<DiagramResult> {
  const prepared = prepareDiagramSource(source);
  const font = await diagramFont(prepared, onLateFont);
  const key = `${font}\n${prepared}`;
  if (reuse && showRendered(host, key)) return { ok: true };
  const waited = drawing;
  await takeTurn(host);
  try {
    if (waited && stop()) return { ok: false };
    // Another view of this document may have drawn it in the meantime.
    if (waited && reuse && showRendered(host, key)) return { ok: true };
    return await renderNow(host, source, prepared, font, key);
  } finally {
    endTurn();
  }
}

/** The part of `renderDiagram` that needs Mermaid. Only within a turn. */
async function renderNow(
  host: HTMLElement,
  source: string,
  prepared: string,
  font: string,
  key: string,
): Promise<DiagramResult> {
  let mermaid: Mermaid;
  try {
    mermaid = await loadMermaid(font);
  } catch (error) {
    // The diagram code did not load (offline before it was cached, a failed
    // deploy). The import's own message can name the chunk's URL, so the note
    // gives a fixed reason; the mark lets `renderDiagrams` try again (146).
    showError(host, source, m.diagram_load_failed(), { loadFailed: true });
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const id = `docwalk-mermaid-${++counter}`;
  try {
    const { svg, edges } = await drawDiagram(mermaid, id, prepared);
    showSvg(host, purifySvg(svg));
    edgesByHost.set(host, edges);
    rendered.set(key, { nodes: cloneChildren(host), edges });
    if (rendered.size > RENDERED_LIMIT) {
      rendered.delete(rendered.keys().next().value as string);
    }
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showError(host, source, message.split("\n")[0] ?? m.diagram_error_unknown());
    return { ok: false, error: message };
  } finally {
    // Mermaid leaves a temporary container behind when rendering fails.
    document.getElementById(`d${id}`)?.remove();
  }
}

/**
 * Replace every ```mermaid code block under `root` with a diagram host and render them in order.
 * `stop` is checked before each diagram, so a build that a newer one has replaced stops
 * queueing Mermaid renders that would delay the current build.
 *
 * A caller that renders one deck in parts passes the same `seen` set to each call, so a
 * diagram that repeats in a later part still gets its own SVG. `pause` is awaited between
 * two diagrams, for a caller that must hand the main thread back (a Mermaid render is one
 * long task).
 *
 * A host whose diagram code did not load keeps its source and is rendered again here, in
 * document order with the code blocks, so a caller can try a root again (decision 146).
 */
export async function renderDiagrams(
  root: ParentNode,
  stop: () => boolean = () => false,
  {
    seen = new Set<string>(),
    pause,
    onLateFont,
  }: {
    seen?: Set<string>;
    pause?: () => Promise<void>;
    onLateFont?: (() => void) | undefined;
  } = {},
): Promise<DiagramResult[]> {
  const blocks = [
    ...root.querySelectorAll<HTMLElement>(
      "pre > code.language-mermaid, figure.docwalk-diagram[data-load-failed]",
    ),
  ];
  const results: DiagramResult[] = [];
  for (const [i, block] of blocks.entries()) {
    if (i > 0 && pause) await pause();
    if (stop()) break;
    let host = block;
    let source = block.dataset["source"] ?? "";
    if (block.localName === "code") {
      const pre = block.parentElement as HTMLElement;
      host = document.createElement("figure");
      host.className = "docwalk-diagram";
      host.tabIndex = 0;
      // A group, not a button: a button's children are presentational, which
      // hid the diagram's own labels from screen readers, and its name would
      // have to contain all of that visible text (WCAG 2.5.3).
      host.setAttribute("role", "group");
      host.setAttribute("aria-label", m.diagram_label());
      source = block.textContent ?? "";
      host.dataset["source"] = source;
      pre.replaceWith(host);
    }
    const key = prepareDiagramSource(source);
    results.push(await renderDiagram(host, source, { reuse: !seen.has(key), stop, onLateFont }));
    seen.add(key);
  }
  return results;
}
