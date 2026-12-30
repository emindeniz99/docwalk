import { toString } from "mdast-util-to-string";
import { m } from "../paraglide/messages.js";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import type { Draft } from "../share/draft";
import { documentTitle } from "./documentTitle";

/** Enough of a draft to find its title: the list may hold millions of characters. */
const TITLE_CHARS = 2000;

/** What the list of drafts calls one: the file's name, the document's title or its first words. */
export function draftTitle({ markdown, source }: Pick<Draft, "markdown" | "source">): string {
  if (source.kind === "file" && source.name !== "") return source.name;
  const root = parseMarkdown(markdown.slice(0, TITLE_CHARS));
  const title = documentTitle(root, sectionize(root)) || toString(root.children[0]);
  return title.trim().slice(0, 100) || m.app_untitled();
}
