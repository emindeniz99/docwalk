import { createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
// Same fonts as the app, so the agenda paginates as users see it.
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "../styles.css";
import { AGENDA_ID } from "../sectioning/agenda";
import { parseMarkdown, sectionize } from "../sectioning/sectionize";
import type { DeckController, SlideInfo } from "./controller";
import { Deck } from "./Deck";
import { buildAgenda } from "./slides";

/**
 * The agenda slide (decision 183) in a real deck: reveal.js, pagination and
 * the overflow notes, in a real browser (rule 9). A heading's text is the
 * author's and may be hostile (rule 5); a long agenda is split, never
 * shrunk or cut (rule 3).
 */

let root: Root | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  document.body.replaceChildren();
  delete (window as { agendaOwned?: number }).agendaOwned;
});

/** Mounts the Deck with the agenda on and resolves with its controller. */
async function mountDeck(markdown: string): Promise<DeckController> {
  const container = document.createElement("div");
  Object.assign(container.style, { display: "grid", width: "1280px", height: "800px" });
  document.body.append(container);
  root = createRoot(container);
  let controller: DeckController | null = null;
  root.render(
    h(Deck, {
      plan: sectionize(parseMarkdown(markdown), "auto"),
      agenda: true,
      onReady: (c: DeckController | null) => {
        if (c) controller = c;
      },
    }),
  );
  await expect.poll(() => controller, { timeout: 30_000, interval: 20 }).not.toBeNull();
  return controller as unknown as DeckController;
}

const agendaPages = (c: DeckController) =>
  c.slides().filter((s: SlideInfo) => s.sectionId === AGENDA_ID);

const pageElement = (c: DeckController, address: string) =>
  [...c.stage().querySelectorAll<HTMLElement>(":scope > section[data-docwalk-id]")].find(
    (el) => `${el.dataset["docwalkId"]}/${el.dataset["page"] ?? "1"}` === address,
  ) as HTMLElement;

/** The entries on one agenda page, each with the number its list gives it. */
function entries(page: HTMLElement): { n: number; text: string; href: string | null }[] {
  const list = page.querySelector("ol");
  if (!list) return [];
  const start = Number(list.getAttribute("start") ?? 1);
  return [...list.querySelectorAll(":scope > li")].map((li, i) => ({
    n: start + i,
    text: li.textContent ?? "",
    href: li.querySelector("a")?.getAttribute("href") ?? null,
  }));
}

describe("the agenda slide", () => {
  test("a hostile heading stays text on the agenda and runs nothing", async () => {
    // The agenda repeats every heading's text outside the sanitized slide, so it must
    // put that text in as text: markup in a heading would otherwise run on the agenda.
    const hostile = `<img src=x onerror="window.agendaOwned = 1"> & <b>bold</b>`;
    const page = buildAgenda(
      sectionize(parseMarkdown(`# Talk\n\nIntro.\n\n## ${hostile}\n\nA.\n\n## Plain\n\nB.\n`)),
    );
    expect(page).not.toBeNull();
    document.body.append(page as HTMLElement);
    expect(page?.querySelectorAll("img, b, script")).toHaveLength(0);
    expect(entries(page as HTMLElement).map((e) => e.text)).toEqual([hostile, "Plain"]);
    await new Promise((r) => setTimeout(r, 50));
    expect((window as { agendaOwned?: number }).agendaOwned).toBeUndefined();
  });

  test("it comes right after the cover and is addressed by section, Agenda/<n>", async () => {
    const c = await mountDeck("# Talk\n\nIntro.\n\n## One\n\nA.\n\n## Two\n\nB.\n");
    expect(c.slides().map((s) => s.address)).toEqual([
      "talk/1",
      `${AGENDA_ID}/1`,
      "one/1",
      "two/1",
    ]);
    // Each entry links to its section, so a click on the agenda goes there.
    const page = pageElement(c, `${AGENDA_ID}/1`);
    expect(entries(page)).toEqual([
      { n: 1, text: "One", href: "#one" },
      { n: 2, text: "Two", href: "#two" },
    ]);
    expect(c.goTo(`${AGENDA_ID}/1`)).toBe(true);
    page.querySelector<HTMLElement>('a[href="#two"]')?.click();
    await expect.poll(() => c.current()?.address).toBe("two/1");
  });

  test("a 40-section document splits its agenda over pages and hides no entry", async () => {
    // Rule 3: an agenda taller than the slide is never shrunk or clipped. Pagination
    // cuts the list by item, every page fits, and the numbers run on across pages.
    const titles = Array.from({ length: 40 }, (_, i) => `Section number ${i + 1}`);
    const md = [
      "# Long talk",
      "",
      "Intro.",
      "",
      ...titles.flatMap((t) => [`## ${t}`, "", "Text.", ""]),
    ].join("\n");
    const c = await mountDeck(md);
    const pages = agendaPages(c);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.map((p) => p.address)).toEqual(pages.map((_, i) => `${AGENDA_ID}/${i + 1}`));
    // The agenda's pages sit together, right after the cover.
    expect(c.slides()[1]?.address).toBe(`${AGENDA_ID}/1`);
    expect(c.slides()[pages.length + 1]?.sectionId).toBe("section-number-1");
    // Every page fits: none carries an overflow note.
    expect(pages.filter((p) => p.flagged).map((p) => p.address)).toEqual([]);

    const listed = pages.flatMap((p) => entries(pageElement(c, p.address)));
    expect(listed.map((e) => e.text)).toEqual(titles);
    expect(listed.map((e) => e.n)).toEqual(titles.map((_, i) => i + 1));
    // Later pages say they continue the agenda.
    const second = pageElement(c, `${AGENDA_ID}/2`);
    expect(second.querySelector(".docwalk-continued")).not.toBeNull();
  });

  test("off, the deck has no agenda slide", async () => {
    const container = document.createElement("div");
    Object.assign(container.style, { display: "grid", width: "1280px", height: "800px" });
    document.body.append(container);
    root = createRoot(container);
    let controller: DeckController | null = null;
    root.render(
      h(Deck, {
        plan: sectionize(parseMarkdown("# T\n\nI.\n\n## One\n\nA.\n\n## Two\n\nB.\n"), "auto"),
        onReady: (c: DeckController | null) => {
          if (c) controller = c;
        },
      }),
    );
    await expect.poll(() => controller, { timeout: 30_000, interval: 20 }).not.toBeNull();
    const c = controller as unknown as DeckController;
    expect(c.slides().map((s) => s.sectionId)).toEqual(["t", "one", "two"]);
  });
});
