import type { Root } from "mdast";
import { markedDeck } from "../sectioning/fileAnchors";
import { headingText, type SectionPlan } from "../sectioning/sectionize";

/**
 * The title the header shows for a document, or "" when it has none.
 *
 * The text of a folder deck names its folder first (decision 265).
 * Front matter's `title` names a document whose first heading is no H1 (decision 217).
 *
 * Usually the first slide's title. A document whose headings open no slide
 * (only `# Title`, or headings with nothing under them) has no slides at
 * all, yet a heading on its first line still names it.
 */
export function documentTitle(root: Root, plan: SectionPlan): string {
  const deck = markedDeck(root.children[0]);
  if (deck !== null) return deck;
  const first = plan.sections[0];
  const named = plan.frontMatter.find(({ key }) => key === "title")?.value.replace(/\s+/g, " ");
  if (named && root.children.find((n) => n.type === "heading")?.depth !== 1) return named;
  if (plan.titleHeading || first?.title) return first?.title ?? "";
  const lead = root.children[0];
  return lead?.type === "heading" ? headingText(lead) : "";
}
