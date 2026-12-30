import { AGENDA_ID, agendaEntries, agendaIndex } from "../sectioning/agenda";
import type { Section, SectionPlan } from "../sectioning/sectionize";
import { nodesToHtml, type HtmlOptions, type RenderContext } from "../render/toHtml";
import "../render/content.css";
import { m } from "../paraglide/messages.js";
import { documentPath } from "./documentText";
import { purifyHtml } from "./purify";

/**
 * Build one reveal.js `<section>` per docwalk section. Chrome (breadcrumb,
 * continued title) is built with DOM APIs and `textContent`, never by
 * string concatenation, so heading text can never become markup.
 */
export function buildSlide(section: Section, options: RenderContext = {}): HTMLElement {
  const el = document.createElement("section");
  el.dataset["docwalkId"] = section.id;
  el.dataset["kind"] = section.kind;
  el.dataset["title"] = section.title;
  // The overflow check reports a slide with its section's source line (decision 180).
  el.dataset["line"] = String(section.line);

  const slide = document.createElement("div");
  slide.className = "docwalk-slide";

  if (section.breadcrumb.length > 0) {
    const nav = document.createElement("nav");
    nav.className = "docwalk-breadcrumb";
    nav.setAttribute("aria-label", m.deck_section_path());
    nav.append(documentPath(section.breadcrumb));
    slide.append(nav);
  }

  const body = document.createElement("div");
  body.className = "docwalk-slide-body";
  if (!section.heading && section.title) {
    // A part after a thematic break keeps its section's title.
    const title = document.createElement("h2");
    title.className = "docwalk-part-title";
    title.dir = "auto";
    const marker = document.createElement("span");
    marker.className = "docwalk-continued";
    marker.textContent = ` · ${m.deck_continued()}`;
    title.append(section.title, marker);
    body.append(title);
  }
  const nodes = section.heading ? [section.heading, ...section.nodes] : section.nodes;
  const footnotePrefix = `${section.id}-`;
  body.append(purifyHtml(nodesToHtml(nodes, { footnotePrefix, sourceLines: true, ...options })));
  unnestSections(body);
  slide.append(body);

  const diagnostic = document.createElement("p");
  diagnostic.className = "docwalk-overflow";
  diagnostic.setAttribute("role", "status");
  diagnostic.hidden = true;
  slide.append(diagnostic);

  el.append(slide);
  return el;
}

/**
 * reveal.js reads every `<section>` inside a slide as a vertical sub-slide,
 * and GitHub's footnote list is a `<section>` (so is raw HTML's, which the
 * schema allows). Inside a slide each becomes a `<div>` with the same
 * attributes and children, so the deck stays one slide per page.
 */
function unnestSections(body: HTMLElement): void {
  for (const inner of body.querySelectorAll("section")) {
    const div = document.createElement("div");
    for (const attr of inner.attributes) div.setAttribute(attr.name, attr.value);
    div.append(...inner.childNodes);
    inner.replaceWith(div);
  }
}

/**
 * The agenda slide (decision 183): a numbered list of the sections
 * `agendaEntries` names, each a link to its section, or `null` when there are
 * fewer than two. A heading's text goes in as a text node, never as markup.
 * A list longer than the slide is split by item like any list (paginate.ts).
 */
export function buildAgenda(plan: SectionPlan): HTMLElement | null {
  const entries = agendaEntries(plan);
  if (entries.length === 0) return null;
  const el = document.createElement("section");
  el.dataset["docwalkId"] = AGENDA_ID;
  el.dataset["kind"] = "agenda";
  el.dataset["title"] = m.deck_agenda();

  const slide = document.createElement("div");
  slide.className = "docwalk-slide";
  const body = document.createElement("div");
  body.className = "docwalk-slide-body";
  const title = document.createElement("h2");
  title.textContent = m.deck_agenda();
  const list = document.createElement("ol");
  list.className = "docwalk-agenda";
  for (const section of entries) {
    const link = document.createElement("a");
    link.setAttribute("href", `#${section.id}`);
    link.textContent = section.title || section.id;
    // The name's own direction; the number beside it stays where it is (decision 266).
    link.dir = "auto";
    const item = document.createElement("li");
    item.append(link);
    list.append(item);
  }
  body.append(title, list);
  slide.append(body);

  const diagnostic = document.createElement("p");
  diagnostic.className = "docwalk-overflow";
  diagnostic.setAttribute("role", "status");
  diagnostic.hidden = true;
  slide.append(diagnostic);
  el.append(slide);
  return el;
}

/**
 * Every slide gets the document's heading anchors (so a link to a sub-heading
 * finds its slide) and its definitions (so a footnote or link reference
 * resolves on the slide that uses it, wherever it is defined). With `agenda`,
 * the agenda slide goes where `agendaIndex` puts it.
 */
export function buildSlides(
  plan: SectionPlan,
  { agenda = false, ...options }: HtmlOptions & { agenda?: boolean } = {},
): HTMLElement[] {
  const context = { ...options, headingIds: plan.headingIds, definitions: plan.definitions };
  const slides = plan.sections.map((s) => buildSlide(s, context));
  const agendaSlide = agenda ? buildAgenda(plan) : null;
  if (agendaSlide) slides.splice(agendaIndex(plan, agendaEntries(plan)), 0, agendaSlide);
  return slides;
}
