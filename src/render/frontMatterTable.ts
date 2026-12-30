import { purifyHtml } from "../deck/purify";
import { m } from "../paraglide/messages.js";
import type { FrontMatterEntry } from "../sectioning/frontMatter";
import { nodesToHtml } from "./toHtml";

/** A value that is one web address and nothing else. */
const ADDRESS = /^https?:\/\/\S+$/i;

/**
 * The link a value is, when the whole of it is a web address (decision 264). It is the link a
 * document would make of it, through the same sanitizers and the same rules (245).
 */
function addressLink(value: string): Element | null {
  if (!ADDRESS.test(value) || !URL.canParse(value)) return null;
  const html = nodesToHtml([
    {
      type: "paragraph",
      children: [{ type: "link", url: value, children: [{ type: "text", value }] }],
    },
  ]);
  // The sanitizers take the address off what they refuse: then the value stays text.
  return purifyHtml(html).querySelector("a[href]");
}

/**
 * Front matter as GitHub shows it: one row per key (decision 217). Text nodes only, never markup
 * (rule 5), and a value that is wholly a web address is a link (264).
 */
export function frontMatterTable(entries: readonly FrontMatterEntry[]): HTMLTableElement {
  const table = document.createElement("table");
  table.className = "docwalk-front-matter";
  table.setAttribute("aria-label", m.render_front_matter());
  const body = table.createTBody();
  for (const { key, value } of entries) {
    const row = body.insertRow();
    const head = document.createElement("th");
    head.scope = "row";
    head.textContent = key;
    // Each cell in the direction of its own text, as the renderer gives the document's tables.
    head.dir = "auto";
    row.append(head);
    const cell = row.insertCell();
    cell.dir = "auto";
    cell.append(addressLink(value) ?? value);
  }
  return table;
}
