import { fc, test as fcTest } from "@fast-check/vitest";
import { describe, expect, test } from "vitest";
import { AGENDA_ID, agendaEntries, agendaIndex, sectionProgress } from "./agenda";
import { applySelection } from "./selection";
import { parseMarkdown, sectionize, type LevelOption } from "./sectionize";

/**
 * The agenda slide and the section progress mark (decision 183) both read
 * the deck's sections. These tests pin what they count: the slide level's
 * sections of the chosen set, in document order, and sections, never pages.
 */

const DOC = [
  "# Ledger talk",
  "",
  "Why we are here.",
  "",
  "## Summary",
  "",
  "Short.",
  "",
  "### A detail",
  "",
  "Inside Summary at the auto level.",
  "",
  "## Rollout",
  "",
  "First part.",
  "",
  "---",
  "",
  "Second part, after a thematic break.",
  "",
  "## Security",
  "",
  "Last.",
  "",
].join("\n");

const plan = (md: string, level: LevelOption = "auto") => sectionize(parseMarkdown(md), level);
const titles = (md: string, level?: LevelOption) =>
  agendaEntries(plan(md, level)).map((s) => s.title);

describe("what the agenda lists", () => {
  test("exactly the slide level's sections, in document order: no cover, no part, no sub-heading", () => {
    // The cover is the talk's title, a part continues the section above it, and a
    // `###` at the `##` level is content: none of them is a step of the talk.
    expect(titles(DOC)).toEqual(["Summary", "Rollout", "Security"]);
  });

  test("a section choice is respected, in document order whatever order the link names", () => {
    // The deck is built from the chosen sections (decision 100); so is its agenda.
    const chosen = applySelection(plan(DOC), ["security", "summary"]).plan;
    expect(agendaEntries(chosen).map((s) => s.id)).toEqual(["summary", "security"]);
  });

  test("a level list lists its top level only, so `###` slides stay steps of their `##`", () => {
    const md = "## One\n\nA.\n\n### One a\n\nB.\n\n## Two\n\nC.\n\n### Two a\n\nD.\n";
    expect(titles(md, [2, 3])).toEqual(["One", "Two"]);
  });

  test("a title slide above the slide level is a heading of the talk's parts, not an entry", () => {
    const md = "## Part\n\nIntro to the part.\n\n### Alpha\n\nA.\n\n### Beta\n\nB.\n";
    // At level 3 the `##` carries its own text, so it is a title slide (decision 15).
    expect(plan(md, 3).sections[0]?.kind).toBe("title");
    expect(titles(md, 3)).toEqual(["Alpha", "Beta"]);
  });

  test("fewer than two sections make no agenda: one entry tells the room nothing", () => {
    expect(titles("# Title\n\nIntro.\n\n## Only\n\nText.\n")).toEqual([]);
    expect(titles("Just text, no headings.\n")).toEqual([]);
  });
});

describe("where the agenda goes", () => {
  test("after the cover", () => {
    const p = plan(DOC);
    expect(agendaIndex(p, agendaEntries(p))).toBe(1);
  });

  test("after a leading title slide, the way a cover is followed", () => {
    const p = plan("# Talk\n\nIntro.\n\n## A\n\nA.\n\n## B\n\nB.\n", 2);
    expect(p.sections[0]?.kind).toBe("title");
    expect(agendaIndex(p, agendaEntries(p))).toBe(1);
  });

  test("first, when the first slide is itself on the agenda (the cover was not chosen)", () => {
    const p = applySelection(plan(DOC), ["summary", "security"]).plan;
    expect(agendaIndex(p, agendaEntries(p))).toBe(0);
  });
});

describe("what the progress mark counts", () => {
  test("sections numbered as on the agenda; a part and a later page share their section's number", () => {
    const progress = sectionProgress(plan(DOC));
    expect(progress.total).toBe(3);
    expect(Object.fromEntries(progress.numbers)).toEqual({
      summary: 1,
      rollout: 2,
      // The part after the thematic break is still the Rollout step of the talk.
      "rollout-part-2": 2,
      security: 3,
    });
  });

  test("the cover and a title slide carry no number, so the mark never claims the wrong step", () => {
    const md = "## Part one\n\nIntro.\n\n### A\n\nA.\n\n## Part two\n\nIntro.\n\n### B\n\nB.\n";
    const progress = sectionProgress(plan(md, 3));
    expect(progress.numbers.has("part-one")).toBe(false);
    expect(progress.numbers.has("part-two")).toBe(false);
    expect(progress.numbers.get("a")).toBe(1);
    expect(progress.numbers.get("b")).toBe(2);
    expect(sectionProgress(plan(DOC)).numbers.has("ledger-talk")).toBe(false);
  });

  test("after an empty heading above the level, the comment makes a title slide that stops the count (201)", () => {
    // Before 201 the blank part and the part after it carried A's number.
    const md = "## A\n\na\n\n# Part\n\n---\n\n<!-- c -->\n\n---\n\nx\n\n## B\n\nb\n";
    const p = plan(md, 2);
    expect(p.sections.map((s) => s.id)).toEqual(["a", "part", "part-part-3", "b"]);
    expect(Object.fromEntries(sectionProgress(p).numbers)).toEqual({ a: 1, b: 2 });
  });

  test("a comment-only part is no slide, so nothing carries a number for it (decision 201)", () => {
    const md = "## One\n\nA.\n\n---\n\n<!-- Note. -->\n\n---\n\nB.\n\n## Two\n\nC.\n";
    const p = plan(md);
    expect(agendaEntries(p).map((s) => s.id)).toEqual(["one", "two"]);
    expect(Object.fromEntries(sectionProgress(p).numbers)).toEqual({
      one: 1,
      "one-part-3": 1,
      two: 2,
    });
  });

  test("lower-level slides of a level list count as their `##` section", () => {
    const md = "## One\n\nA.\n\n### One a\n\nB.\n\n## Two\n\nC.\n";
    const progress = sectionProgress(plan(md, [2, 3]));
    expect(progress.total).toBe(2);
    expect(progress.numbers.get("one-a")).toBe(1);
  });

  test("with a section choice the mark counts the chosen sections only", () => {
    const chosen = applySelection(plan(DOC), ["rollout", "security"]).plan;
    const progress = sectionProgress(chosen);
    expect(progress.total).toBe(2);
    expect(progress.numbers.get("rollout")).toBe(1);
    expect(progress.numbers.get("security")).toBe(2);
  });

  test("no agenda, no count", () => {
    expect(sectionProgress(plan("# T\n\nI.\n\n## Only\n\nText.\n"))).toEqual({
      total: 0,
      numbers: new Map(),
    });
  });
});

// ---- The agenda's address -------------------------------------------------

const heading = fc.oneof(
  fc.constantFrom("Agenda", "AGENDA", "agenda", "Agenda!", "Ägenda", "The Agenda", "🚀", "???"),
  fc.string({ minLength: 1, maxLength: 12 }).filter((s) => !/[\n\r#`*_[\]\\<>&|]/.test(s)),
);
const headings = fc.array(heading, { minLength: 1, maxLength: 12 });

describe("the agenda's address cannot clash with a section's", () => {
  fcTest.prop([headings])(
    "no heading, part or fallback id is the agenda's id, whatever the headings say",
    (texts) => {
      // A clash would give one address two slides, and a link (rule 7) would open the wrong one.
      const md = texts.map((t, i) => `## ${t}\n\nText ${i}.\n\n---\n\nMore ${i}.`).join("\n\n");
      const p = plan(md);
      const ids = [...p.headingIds.values(), ...p.sections.map((s) => s.id)];
      expect(ids).not.toContain(AGENDA_ID);
    },
  );

  test("a heading named Agenda keeps GitHub's lowercase anchor", () => {
    expect(plan("## Agenda\n\nA.\n\n## Next\n\nB.\n").sections.map((s) => s.id)).toEqual([
      "agenda",
      "next",
    ]);
  });
});
