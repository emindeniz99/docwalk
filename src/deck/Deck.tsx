import Reveal from "reveal.js";
import "reveal.js/reveal.css";
import { useEffect, useRef, useState } from "react";
import { renderEmoji } from "../render/emoji";
import { focusTarget, fragmentAddress, fragmentTarget } from "../render/fragments";
import { highlightCode } from "../render/highlight";
import { renderMath } from "../render/math";
import { enableClickToLoad, useLoadRemoteImages } from "../render/remoteImages";
import type { Locale } from "../i18n/locale";
import { m } from "../paraglide/messages.js";
import type { SectionPlan } from "../sectioning/sectionize";
import { createDeckController, type DeckController } from "./controller";
import { closeFocusOffSlide } from "./focus";
import { markFocusTargets } from "./focusTargets";
import { wireFocusTargets } from "./focusWiring";
import { lateBuild } from "./lateBuild";
import {
  fitDiagrams,
  imageArrived,
  imagesInTime,
  releaseImageSizes,
  settled,
  slideBodySize,
  slideFonts,
  type SlideMeasurement,
} from "./measure";
import { renderDiagrams } from "./mermaid";
import { paginateSlide } from "./paginate";
import { flagPages, SLIDE_SIZE, slideAddress } from "./pages";
import { buildSlides } from "./slides";

// Kept for the app shell, which loads reveal.js anyway. Code that must stay
// free of reveal.js (the presenter window) imports these from ./pages.
export { describeOverflow, SLIDE_SIZE, slideAddress } from "./pages";

/** A rebuild re-renders and re-measures every slide, so it waits until typing pauses this long. */
export const REBUILD_DELAY_MS = 250;

export interface DeckReport {
  slides: number;
  overflowing: { id: string; measurement: SlideMeasurement }[];
  diagramErrors: number;
}

interface DeckProps {
  plan: SectionPlan;
  /** The whole document's plan, of which `plan` keeps the chosen sections. */
  whole?: SectionPlan;
  /**
   * The UI language. Slide chrome (breadcrumb label, "continued", overflow
   * notes) is built into the deck's DOM, so a switch rebuilds the deck; URL
   * sync puts the viewer back on the same slide, as after an edit. The text
   * itself is read from Paraglide when the deck builds.
   */
  locale?: Locale;
  onReport?: (report: DeckReport) => void;
  /**
   * Receives the controller once the deck is ready, with the `whole` it was built from, and
   * `null` when it is torn down.
   */
  onReady?: (controller: DeckController | null, whole?: SectionPlan) => void;
  /**
   * Present in the fill frame (decision 77): reveal.js scales the slide to
   * the whole stage, with no margin. Only the scale changes; the slide stays
   * 1280x720, so pagination and slide addresses are the same in both frames.
   */
  fill?: boolean;
  /** Add the agenda slide (decision 183); a switch rebuilds the deck. */
  agenda?: boolean;
  /** Forward from the last slide shows the first (decision 241); a switch rebuilds nothing. */
  loop?: boolean;
  /** A follow screen: the presenter alone turns the slides (decisions 113 and 233). */
  follow?: boolean;
}

/** reveal.js margin, as a fraction of the stage: the card frame leaves a visible stage around the slide (DESIGN.md, Colors). */
const cardMargin = 0.1;
/** reveal.js's own default, kept for the card frame. */
const cardMaxScale = 2;

/**
 * reveal.js options for a frame. With no margin, reveal's rounding of the
 * scale to the nearest 0.01 would push the slide past the stage by up to
 * half a percent (1446 px on a 1440 px screen), so the fill frame caps the
 * scale at the fit rounded down, which the rounding leaves as it is. The
 * cap also lifts reveal's default limit of 2, which stopped the slide short
 * of a screen wider than 2560 CSS px.
 */
function frameOptions(revealEl: HTMLElement, fill: boolean): { margin: number; maxScale: number } {
  if (!fill) return { margin: cardMargin, maxScale: cardMaxScale };
  const fit = Math.min(
    revealEl.offsetWidth / SLIDE_SIZE.width,
    revealEl.offsetHeight / SLIDE_SIZE.height,
  );
  return { margin: 0, maxScale: Math.floor(fit * 100) / 100 };
}

/** reveal's own `isLastSlide` looks for a next sibling, and the annotation layer is one. */
const onLastSlide = (deck: InstanceType<typeof Reveal>) =>
  deck.getIndices().h === deck.getTotalSlides() - 1;

/**
 * reveal.js writes its arrow buttons' names and the pause overlay's button in
 * English. The deck rebuilds on a locale switch, so naming them once after
 * each initialize keeps them in the UI language.
 */
function localizeRevealChrome(revealEl: HTMLElement): void {
  const name = (selector: string, label: string) =>
    revealEl.querySelector(selector)?.setAttribute("aria-label", label);
  name(".controls .navigate-left", m.deck_control_previous());
  name(".controls .navigate-right", m.deck_control_next());
  name(".controls .navigate-up", m.deck_control_above());
  name(".controls .navigate-down", m.deck_control_below());
  const resume = revealEl.querySelector(".pause-overlay .resume-button");
  if (resume) resume.textContent = m.deck_resume();
}

/**
 * React owns only the outer element. Everything inside `.reveal` is built
 * with DOM APIs and handed to reveal.js, which mutates it freely; React
 * reconciling that subtree would fight reveal (decision 27).
 */
export function Deck({
  plan,
  whole,
  locale,
  onReport,
  onReady,
  fill = false,
  agenda = false,
  loop = false,
  follow = false,
}: DeckProps) {
  const host = useRef<HTMLDivElement>(null);
  const reveal = useRef<{ deck: InstanceType<typeof Reveal>; el: HTMLElement } | null>(null);
  // Read when a deck initializes, so a rebuild while presenting keeps the frame.
  const fillRef = useRef(fill);
  const loopRef = useRef(loop);
  const loadRemoteImages = useLoadRemoteImages();
  // The first plan builds at once; later plans (keystrokes) wait for a pause,
  // and the last finished deck stays up meanwhile.
  const [built, setBuilt] = useState({ plan, whole });
  // Counts the builds for fonts and images that came after the deck had stopped waiting: its
  // pages were cut without them, so it builds again (decisions 211 and 223).
  const [lateFonts, setLateFonts] = useState(0);
  // Set when a rebuild tears down a deck that had keyboard focus, so the new one takes it.
  const hadFocus = useRef(false);
  // Set when a rebuild tears down a deck whose screen was black (B or .), so the new one's is too.
  const wasBlack = useRef(false);
  // The address of the picture the keyboard was on when a rebuild tore its deck down.
  const focusedPicture = useRef<string | null>(null);
  useEffect(() => {
    if (plan === built.plan) return;
    const timer = setTimeout(() => setBuilt({ plan, whole }), REBUILD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [plan, whole, built]);

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    let cancelled = false;
    let deck: InstanceType<typeof Reveal> | null = null;

    const revealEl = document.createElement("div");
    revealEl.className = "reveal";
    // reveal.js with keyboardCondition "focused" only takes keys while focus is
    // inside its own element, so that element is the deck's tab stop.
    revealEl.tabIndex = 0;
    revealEl.setAttribute("role", "region");
    revealEl.setAttribute("aria-roledescription", m.deck_roledescription());
    revealEl.setAttribute("aria-label", m.deck_label());
    const slidesEl = document.createElement("div");
    slidesEl.className = "slides";
    const slides = buildSlides(built.plan, { loadRemoteImages, agenda });
    slidesEl.append(...slides);
    revealEl.append(slidesEl);
    root.replaceChildren(revealEl);
    // reveal.js takes keys only while focus is inside revealEl. A rebuild while
    // presenting (an agent write, a disk reload, a language switch) replaced
    // the focused element and left focus on <body>: the clicker went dead.
    if (hadFocus.current) revealEl.focus({ preventScroll: true });
    hadFocus.current = false;
    const picture = focusedPicture.current;
    focusedPicture.current = null;
    // reveal.js reads this class as "paused" and makes the cover itself once it starts.
    const cover = document.createElement("div");
    if (wasBlack.current) {
      revealEl.classList.add("paused");
      cover.className = "pause-overlay";
      revealEl.append(cover);
    }

    let controller: DeckController | null = null;
    const onClick = (event: Event) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
      if (link) {
        // The browser's own jump would scroll reveal.js's stage. A target on
        // this page (a footnote and its back link) gets focus; otherwise the
        // fragment is an address or a heading's anchor on another slide.
        event.preventDefault();
        const href = link.getAttribute("href") ?? "";
        const page = link.closest<HTMLElement>("section[data-docwalk-id]");
        const target = page ? fragmentTarget(page, href) : null;
        const address = fragmentAddress(href);
        if (target) focusTarget(target);
        else if (address && !follow) controller?.goTo(address);
      }
    };
    // Diagrams, code blocks, tables and loaded images open the focus view (decision 87).
    const focusWiring = wireFocusTargets(revealEl);
    const onResize = () => {
      if (deck) Object.assign(deck.getConfig(), frameOptions(revealEl, fillRef.current));
    };
    revealEl.addEventListener("click", onClick);
    // Pictures the reader asked for on this build's slides that have not come yet (decision 268).
    const asked = new Set<string>();
    const stopClickToLoad = enableClickToLoad(revealEl, (img) => asked.add(img.src));
    // An image that the reader loads is taller than its placeholder, which the page was cut for:
    // what it pushes off the slide gets the note (rule 3), and the deck is built again around it.
    const onLoad = (event: Event) => {
      if (!(event.target instanceof HTMLImageElement)) return;
      // Also during a build, before there is a controller: its pages may be cut already.
      if (asked.delete(event.target.src)) {
        imageArrived(event.target);
        late();
      }
      if (!controller) return;
      const page = event.target.closest<HTMLElement>("section[data-docwalk-id]");
      if (!page) return;
      void settled(page).then(() => {
        if (cancelled) return;
        flagPages([page], SLIDE_SIZE);
        releaseImageSizes([page]);
      });
    };
    revealEl.addEventListener("load", onLoad, true);

    // A new build closes a code, table or image view and ends a stroke, so it waits for both.
    let pressed = false;
    const onPointer = (event: PointerEvent) => {
      pressed = event.type === "pointerdown";
    };
    const pointerEvents = ["pointerdown", "pointerup", "pointercancel"] as const;
    for (const type of pointerEvents) window.addEventListener(type, onPointer, true);
    const { late, stop: stopLate } = lateBuild(
      lateFonts,
      () => setLateFonts((n) => n + 1),
      () => pressed || document.querySelector(".docwalk-focus") !== null,
    );

    void (async () => {
      // Asked for now, so the files arrive while the rest renders; `settled` waits for them.
      void slideFonts(slidesEl);
      void imagesInTime(slidesEl);
      // Code colours, formulas and emoji load beside the diagrams (they touch
      // other nodes) and all finish before anything is measured (rule 4).
      // Colours change no line break; a grammar that fails to load leaves its
      // block plain, and a formula that cannot be drawn stays as its source.
      // A newer build makes this one stale; stop it between diagrams.
      const [, , , diagramResults] = await Promise.all([
        highlightCode(slidesEl, { stop: () => cancelled }),
        renderMath(slidesEl, { stop: () => cancelled }),
        renderEmoji(slidesEl, { stop: () => cancelled }),
        renderDiagrams(slidesEl, () => cancelled),
      ]);
      if (cancelled) return;
      fitDiagrams(slidesEl, slideBodySize(SLIDE_SIZE));
      await settled(slidesEl, late);
      if (cancelled) return;

      // Paginate before reveal.js sees the slides, so its slide count,
      // progress bar and overview reflect the final pages.
      const pages = slides.flatMap((s) => paginateSlide(s, { size: SLIDE_SIZE }));
      slidesEl.replaceChildren(...pages);
      // Marks go on the finished pages, so the pagination probes never carry them.
      markFocusTargets(slidesEl);

      cover.remove();
      deck = new Reveal(revealEl, {
        embedded: true,
        hash: false,
        history: false,
        respondToHashChanges: false,
        // reveal's "focused" mode only counts pointer presses, so Tab and the
        // Present button would leave the deck deaf to keys. Use real DOM focus.
        // On a follow screen F alone is left (decision 225).
        keyboardCondition: (event: KeyboardEvent) =>
          revealEl.contains(document.activeElement) && (!follow || event.keyCode === 70),
        // Escape belongs to the app (pen off, then leave present mode). O
        // opens the app's own slide overview (keyboard navigable, named)
        // instead of reveal's. F puts the page in full screen, as Present does: reveal's F
        // takes the deck alone, which hides Exit, the tools, the palette and every dialog, and
        // the next rebuild, which removes that deck, ended the talk.
        keyboard: {
          27: () => undefined,
          79: () => undefined,
          70: () => void document.documentElement.requestFullscreen?.().catch(() => undefined),
        },
        // Its help (? and F1) is in English, lists keys docwalk changed, and only a mouse closes
        // it; its jump box (G) has no style here, so it takes the keys unseen.
        help: false,
        jumpToSlide: false,
        width: SLIDE_SIZE.width,
        height: SLIDE_SIZE.height,
        ...frameOptions(revealEl, fillRef.current),
        center: false,
        controls: !follow,
        touch: !follow,
        progress: true,
        // The header already shows "n / total" and the slide address; reveal's
        // corner chip repeated it on top of the next arrow and the slide's corner.
        slideNumber: false,
        transition: "none",
        // The app hides the idle cursor (decision 210): only while presenting, and over
        // links and diagrams too, which reveal's own version leaves out.
        hideInactiveCursor: false,
        // On by default: reveal takes focus to <body> each time the reader comes back to the tab.
        // The editor lost its caret there, so what was typed next was lost, and the clicker went dead.
        focusBodyOnPageVisibilityChange: false,
        // On by default: reveal runs a message from any window as a call of its API and checks no
        // origin, so a page that opened docwalk could turn the slides or load a remote image.
        postMessage: false,
        // reveal switches to its scroll view when the deck is 435px wide or
        // less (a phone, a narrow preview pane): every slide stacked at full
        // size. Pages are measured for the 1280x720 stage, so keep scaling it.
        scrollActivationWidth: 0,
      });
      // Ahead of reveal's own resize listener (added by initialize), so the
      // fill frame's cap is current before reveal lays the slide out.
      window.addEventListener("resize", onResize);
      await deck.initialize();
      if (cancelled) return;
      reveal.current = { deck, el: revealEl };
      // The copy in a focus view belongs to one slide (decisions 87 and 254).
      deck.on("slidechanged", () => {
        const page = deck?.getCurrentSlide();
        if (page) closeFocusOffSlide(root, [slideAddress(page)]);
      });
      // reveal's `loop` also goes from the first slide back to the last, so it is on only while
      // the last slide shows (decision 241). reveal updates its arrows after this event.
      deck.on("slidechanged", () => {
        if (deck) deck.getConfig().loop = loopRef.current && onLastSlide(deck);
      });
      localizeRevealChrome(revealEl);
      // An arrow acts on the touch itself, so a swipe that starts on one turned two slides.
      revealEl.querySelector(".controls")?.setAttribute("data-prevent-swipe", "");

      const overflowing: DeckReport["overflowing"] = [];
      flagPages(pages, SLIDE_SIZE).forEach((measured, i) => {
        const slide = pages[i];
        if (measured.overflows && slide)
          overflowing.push({ id: slideAddress(slide), measurement: measured });
      });
      // The last measurement of copies: the pages size their images as the author wrote them.
      releaseImageSizes(pages);
      const report: DeckReport = {
        slides: pages.length,
        overflowing,
        diagramErrors: diagramResults.filter((r) => !r.ok).length,
      };
      onReport?.(report);
      // A diagram view outlives a rebuild, but not one that lost its slide (decision 254).
      closeFocusOffSlide(root, pages.map(slideAddress));
      controller = createDeckController(deck, pages, slidesEl);
      onReady?.(controller, built.whole);
      if (picture) {
        // The app goes back to the slide after this task, so the picture shows in two frames.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (cancelled || document.activeElement !== revealEl) return;
            const img = [...(deck?.getCurrentSlide()?.querySelectorAll("img") ?? [])].find(
              (i) => i.getAttribute("src") === picture,
            );
            if (!img) return;
            if (!img.hasAttribute("tabindex")) img.tabIndex = -1;
            img.focus({ preventScroll: true });
          }),
        );
      }
    })();

    return () => {
      cancelled = true;
      stopLate();
      for (const type of pointerEvents) window.removeEventListener(type, onPointer, true);
      // Before the deck goes: the view's copy is of a slide that is about to be replaced.
      // Only this deck's: a view opened from the document view is not (decision 129).
      focusWiring.closeContent();
      revealEl.removeEventListener("click", onClick);
      revealEl.removeEventListener("load", onLoad, true);
      // A diagram view stays open over a rebuild (decision 254), so only the listeners go.
      focusWiring.stop();
      stopClickToLoad();
      onReady?.(null);
      const active = document.activeElement;
      hadFocus.current = revealEl.contains(active);
      // A deck replaced before it could give the focus back hands the picture on.
      focusedPicture.current =
        active instanceof HTMLImageElement && revealEl.contains(active)
          ? active.getAttribute("src")
          : active === revealEl
            ? picture
            : null;
      wasBlack.current = revealEl.classList.contains("paused");
      window.removeEventListener("resize", onResize);
      if (reveal.current?.deck === deck) reveal.current = null;
      deck?.destroy();
      root.replaceChildren();
    };
    // `locale` is read through Paraglide while building; it and `lateFonts` are here to rebuild.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [built, locale, onReport, onReady, loadRemoteImages, agenda, follow, lateFonts]);

  // Switching frames re-scales the slide in place; nothing is re-measured.
  useEffect(() => {
    fillRef.current = fill;
    if (!reveal.current) return;
    const { deck, el } = reveal.current;
    deck.configure(frameOptions(el, fill));
    deck.layout();
  }, [fill]);

  useEffect(() => {
    loopRef.current = loop;
    const deck = reveal.current?.deck;
    deck?.configure({ loop: loop && onLastSlide(deck) });
  }, [loop]);

  return (
    <div className="docwalk-deck">
      <div ref={host} className="docwalk-deck-host" />
    </div>
  );
}
