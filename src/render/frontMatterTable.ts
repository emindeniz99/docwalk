import { m } from "../paraglide/messages.js";
import type { FrontMatterEntry } from "../sectioning/frontMatter";

/** Front matter as GitHub shows it: one row per key (decision 217). Text nodes only, never markup (rule 5). */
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
    cell.textContent = value;
  }
  return table;
}
