import type { Section, SectionPlan } from "./sectionize";

/**
 * The agenda slide's section id (decision 183), so its pages are addressed
 * `Agenda/<n>` (rule 7). GitHub's slugger lowercases every anchor, and
 * docwalk's own ids (`heading-…`, `…-part-n`, `intro`, `slide-n`) are
 * lowercase too, so no heading can take an id with a capital letter. It is
 * the same in every UI language; only the slide's title is translated.
 */
export const AGENDA_ID = "Agenda";

/** An agenda of one section tells the room nothing; below this there is no agenda and no mark. */
const MIN_ENTRIES = 2;

/**
 * The sections the agenda lists: those of `plan` that open with a heading
 * at its top slide level (`##` for a README under `auto`), in document
 * order. The cover, title slides, parts after a thematic break and the lower
 * levels of a level list are not entries. `plan` is the deck's plan, so a
 * section choice (decision 100) is already applied. Empty below two entries.
 */
export function agendaEntries(plan: SectionPlan): Section[] {
  const level = plan.levels[0];
  const entries = plan.sections.filter(
    (s) => s.kind === "content" && s.heading !== null && s.heading.depth === level,
  );
  return entries.length >= MIN_ENTRIES ? entries : [];
}

/**
 * Where the agenda goes among the plan's sections: after the deck's first
 * slide (the cover, a title slide, the text before the first heading), or
 * first when that slide is itself an entry.
 */
export function agendaIndex(plan: SectionPlan, entries: readonly Section[]): number {
  const first = plan.sections[0];
  return first === undefined || entries.includes(first) ? 0 : 1;
}

export interface SectionProgress {
  /** How many sections the agenda lists; 0 when there is no agenda to count. */
  total: number;
  /** The 1-based entry number of every section that is an entry or belongs to one. */
  numbers: ReadonlyMap<string, number>;
}

/**
 * What the progress mark counts ("Section 3 of 8"): sections, numbered as
 * on the agenda, never pages. A part after a thematic break and a slide of
 * a lower level carry the number of the entry before them; the cover and
 * title slides carry none, and neither does anything before the first entry.
 */
export function sectionProgress(plan: SectionPlan): SectionProgress {
  const entries = new Set(agendaEntries(plan));
  const numbers = new Map<string, number>();
  let n = 0;
  let current: number | null = null;
  for (const section of plan.sections) {
    if (entries.has(section)) current = ++n;
    else if (section.kind !== "content") current = null;
    if (current !== null) numbers.set(section.id, current);
  }
  return { total: entries.size, numbers };
}
