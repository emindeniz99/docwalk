import { m } from "../paraglide/messages.js";
import { openElsewhere } from "../render/externalLinks";
import type { DiagramLink } from "./mermaid";
import "./focusLinks.css";

/** The most links the list shows; a longer one says how many it left out (rule 3). */
const MAX_LINKS = 100;

let lists = 0;

/** A button in the diagram view's toolbar and the list of the diagram's links it opens. */
export interface LinkList {
  mount(
    add: (label: string, title: string, action: () => void) => HTMLButtonElement,
    toolbar: HTMLElement,
  ): void;
  /** Offered every key of the view before the view reads it; true when the list used it. */
  key(event: KeyboardEvent): boolean;
}

/** One link: its node's label over its address, both as text (rule 5). */
function item({ label, href }: DiagramLink): HTMLLIElement {
  const link = document.createElement("a");
  link.setAttribute("href", href);
  // Every web address in a new tab, this app's own too: following one must not take the
  // talk's place (decision 245). Mail leaves the page as it is.
  if (!href.startsWith("mailto:")) {
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }
  const name = document.createElement("span");
  name.textContent = label;
  const address = document.createElement("span");
  address.className = "docwalk-diagram-link-address";
  address.textContent = href;
  // The space keeps the two apart in the link's name.
  link.append(name, " ", address);
  const row = document.createElement("li");
  row.append(link);
  return row;
}

/**
 * The links of one diagram (decision 253). The list is this screen's own: nothing about it
 * goes to the mirror.
 */
export function linkList(links: readonly DiagramLink[]): LinkList {
  const panel = document.createElement("div");
  panel.id = `docwalk-diagram-links-${++lists}`;
  panel.className = "docwalk-diagram-links";
  panel.hidden = true;
  // A click beside a link keeps focus in the list, so its keys stay the list's.
  panel.tabIndex = -1;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", m.focus_links_list());
  const entries = document.createElement("ul");
  entries.append(...links.slice(0, MAX_LINKS).map(item));
  // The words a screen reader hears for a link that leaves the site (245).
  openElsewhere(entries);
  panel.append(entries);
  if (links.length > MAX_LINKS) {
    const more = document.createElement("p");
    more.textContent = m.focus_links_more({ count: links.length - MAX_LINKS });
    panel.append(more);
  }

  let button: HTMLButtonElement | null = null;
  const show = (open: boolean) => {
    panel.hidden = !open;
    button?.setAttribute("aria-expanded", String(open));
  };
  return {
    mount(add, toolbar) {
      // An icon keeps the toolbar on one row at 390 px, as Tour's does.
      button = add("↗", m.focus_links_title(), () => {
        show(panel.hidden === true);
        if (!panel.hidden) entries.querySelector("a")?.focus();
      });
      button.setAttribute("aria-label", m.focus_links());
      button.setAttribute("aria-controls", panel.id);
      show(false);
      // After the button, so Tab goes from it into the list.
      toolbar.append(panel);
    },
    key(event) {
      if (panel.hidden) return false;
      if (event.key === "Escape") {
        show(false);
        button?.focus();
        return true;
      }
      // In the list every key but Tab is the list's: the arrows scroll it, Enter follows a
      // link, and neither the tour nor the zoom hears them.
      return event.key !== "Tab" && event.target instanceof Node && panel.contains(event.target);
    },
  };
}
