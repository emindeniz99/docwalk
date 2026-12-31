/**
 * A link to another site opens in a new tab (decision 245): in the same tab it
 * took the talk's place, and its full screen. These attributes are set on the
 * sanitized page, never taken from the document: the schema keeps no `target`
 * or `rel`, and DOMPurify would take a `target` off.
 */
import { m } from "../paraglide/messages.js";

/**
 * The one element that tells a screen reader about the new tab. An id from a
 * document carries `user-content-`, so none can be this one. It stands outside
 * the slides: a note in the link would be part of its words.
 */
const NOTE_ID = "docwalk-new-tab";

/** Whether `href` leads to a web page of another origin. A section link and `mailto:` do not. */
function leavesTheSite(href: string): boolean {
  if (!URL.canParse(href, document.baseURI)) return false;
  const url = new URL(href, document.baseURI);
  return (url.protocol === "https:" || url.protocol === "http:") && url.origin !== location.origin;
}

function note(): string {
  let el = document.getElementById(NOTE_ID);
  if (!el) {
    el = document.createElement("span");
    el.id = NOTE_ID;
    el.hidden = true;
    document.body.append(el);
  }
  el.textContent = m.render_new_tab();
  return NOTE_ID;
}

const describedBy = (link: Element) =>
  (link.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && id !== NOTE_ID);

export function openElsewhere(root: ParentNode): void {
  for (const link of root.querySelectorAll("a[href]")) {
    if (!leavesTheSite(link.getAttribute("href") ?? "")) continue;
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    link.setAttribute("aria-describedby", [...describedBy(link), note()].join(" "));
  }
}

/** For a page that leaves the app: an export keeps no `target`, so it promises no new tab. */
export function openHere(root: ParentNode): void {
  for (const link of root.querySelectorAll("a[target]")) {
    link.removeAttribute("target");
    const ids = describedBy(link).join(" ");
    if (ids) link.setAttribute("aria-describedby", ids);
    else link.removeAttribute("aria-describedby");
  }
}
