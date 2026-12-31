import {
  Download,
  FileText,
  LayoutGrid,
  MapIcon,
  Moon,
  Monitor,
  Pencil,
  Play,
  Share2,
  Sun,
  TableOfContents,
  X,
} from "lucide-react";
import { AnnotationToolbar } from "./annotate/AnnotationToolbar";
import { useAnnotationLayer } from "./annotate/useAnnotationLayer";
import { useSavedMarksLayer } from "./annotate/useSavedMarksLayer";
import { MirrorFeed } from "./annotate/mirrorFeed";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Button, ToggleButton, ToggleButtonGroup, Tooltip } from "react-aria-components";
import { useSketchRequest } from "./canvas/request";
import { useCommentsUi } from "./comments/useCommentsUi";
import type { DeckController, SlideInfo } from "./deck/controller";
import { Deck, type DeckReport } from "./deck/Deck";
import { observeFocus } from "./deck/focusEvents";
import { useSlideFade } from "./deck/slideFade";
import { COARSE_POINTER, useEditorChoice, useStoredEditorChoice } from "./editor/choice";
import { EditorSlot } from "./editor/EditorSlot";
import type { UndoMemory } from "./editor/types";
import { useEditorSync } from "./editor/useEditorSync";
import { getAppLocale, useLocale } from "./i18n/locale";
import { useExportOptions } from "./export/useExportOptions";
import { dropRefusal, readDrop } from "./inputs/drop";
import { OpenFileButton } from "./inputs/OpenFileButton";
import type { HealthResponse } from "./api/types";
import { SourceBanner } from "./inputs/SourceBanner";
import { usePresenterWindow } from "./presenter/usePresenterWindow";
import type { RemoteStatus } from "./remote/client";
import { useRemoteRoom } from "./remote/useRemoteRoom";
import { AGENDA_ID, sectionProgress } from "./sectioning/agenda";
import { applySelection } from "./sectioning/selection";
import { parseMarkdown, sectionize, type LevelOption } from "./sectioning/sectionize";
import { useDraftAutosave } from "./share/draft";
import { appCommands, appMoreActions, NEXT_THEME } from "./shell/appCommands";
import { CommandPalette } from "./shell/CommandPalette";
import {
  DocumentView,
  linkedTarget,
  sectionAnchor,
  type DocumentTarget,
} from "./shell/DocumentView";
import { documentTitle } from "./shell/documentTitle";
import { IconButton } from "./shell/IconButton";
import { LevelSelect } from "./shell/LevelSelect";
import { lazyPart, onPartFailure, reloadPage } from "./shell/lazyPart";
import { ModShortcut } from "./shell/ModShortcut";
import { PrintWhenReady } from "./shell/PrintWhenReady";
import { MoreMenu } from "./shell/MoreMenu";
import { Outline, OutlineSheet } from "./shell/Outline";
import { QuietTooltipTrigger } from "./shell/QuietTooltipTrigger";
import { useTheme } from "./shell/theme";
import { useAppKeys } from "./shell/useAppKeys";
import { useBlockSizeProperty } from "./shell/useBlockSizeProperty";
import { useDocument } from "./shell/useDocument";
import { useExitEscape } from "./shell/useExitEscape";
import { useLazyDialog } from "./shell/useLazyDialog";
import { useMediaQuery } from "./shell/useMediaQuery";
import { usePaneFocus } from "./shell/usePaneFocus";
import { usePhonePane } from "./shell/usePhonePane";
import {
  useAgendaSlide,
  useDarkSlides,
  useSectionProgress,
  useSlideFadeOn,
  useSlideToneOn,
} from "./shell/presentChrome";
import { usePresenting } from "./shell/usePresenting";
import { useSlideTone } from "./shell/slideTone";
import { AdvanceButton } from "./shell/AdvanceButton";
import { useAutoAdvance } from "./shell/useAutoAdvance";
import type { View } from "./shell/view";
import {
  readInitialAdvance,
  readInitialLoop,
  readInitialSection,
  readInitialSections,
  useUrlSync,
} from "./url/useUrlSync";
import { m } from "./paraglide/messages.js";
import { DeckBanner, DeckFiles } from "./workspace/DeckFiles";
import { DraftsPanel } from "./workspace/DraftsPanel";
import { FilesPanel } from "./workspace/FilesPanel";
import { useWorkspace } from "./workspace/useWorkspace";
import type { MapHandle, MapRequest } from "./map/MapView";
import { roomFrame } from "./remote/types";
import { WorkspaceBanner } from "./workspace/WorkspaceBanner";
import { WorkspaceDialogs } from "./workspace/WorkspaceDialogs";

// CodeMirror is the largest single dependency; load it after the deck is up.
const SourceEditor = lazyPart(() =>
  import("./editor/SourceEditor").then((mod) => ({ default: mod.SourceEditor })),
);
// Monaco (decision 53) is larger still and loads only for viewers who pick it.
// Its own text (find panel, context menu) comes from a table that its modules
// read as they run, so a Turkish viewer's table loads first (decision 102).
const MonacoEditor = lazyPart(async () => {
  if (getAppLocale() === "tr") await import("monaco-editor/nls/lang/tr");
  const mod = await import("./editor/monaco/MonacoEditor");
  return { default: mod.MonacoEditor };
});
// Dialogs and the exporters (modern-screenshot, the HTML sanitizer, the QR
// encoder) stay out of the first-load bundle (decision 43).
const ShareDialog = lazyPart(() =>
  import("./share/ShareDialog").then((mod) => ({ default: mod.ShareDialog })),
);
const TokenDialog = lazyPart(() =>
  import("./inputs/TokenDialog").then((mod) => ({ default: mod.TokenDialog })),
);
// Remote control (decision 8) loads only once a presenter turns it on, or on a follower page.
const RemotePresenter = lazyPart(() =>
  import("./shell/RemotePresenter").then((mod) => ({ default: mod.RemotePresenter })),
);
const RemoteFollower = lazyPart(() =>
  import("./shell/RemoteFollower").then((mod) => ({ default: mod.RemoteFollower })),
);
const ExportMenu = lazyPart(() =>
  import("./export/ExportMenu").then((mod) => ({ default: mod.ExportMenu })),
);
const SlideOverview = lazyPart(() =>
  import("./deck/SlideOverview").then((mod) => ({ default: mod.SlideOverview })),
);
const SectionPicker = lazyPart(() =>
  import("./shell/SectionPicker").then((mod) => ({ default: mod.SectionPicker })),
);
// Asks before deleting a document's saved marks (decision 105).
const ClearMarksDialog = lazyPart(() =>
  import("./annotate/ClearMarksDialog").then((mod) => ({ default: mod.ClearMarksDialog })),
);
// Canvas mode pulls in Excalidraw (several MB); it loads when a diagram is opened as a sketch.
const SketchDialog = lazyPart(() =>
  import("./canvas/SketchDialog").then((mod) => ({ default: mod.SketchDialog })),
);
// The map view is a chunk of its own that the default view never requests (decisions 124, 142).
const MapView = lazyPart(() => import("./map/MapView"), m.map_load_failed);

const FOLLOW_STATUS: Record<RemoteStatus, () => string> = {
  connecting: m.follow_connecting,
  open: m.follow_open,
  reconnecting: m.follow_reconnecting,
  closed: m.follow_closed,
};

/** The map has reported no frame: before its first report, and off the map. */
const NO_FRAME = { frame: null, title: null };

/** Narrow screens move the palette trigger and theme into the overflow menu. */
const PHONE = "(max-width: 640px)";

/**
 * Exit, while presenting. On a head too narrow for one row it is an icon
 * (decision 133, styles.css): its word and Esc leave the eye, stay its
 * accessible name, and show in a tooltip. A wide head shows them on the
 * button, so the tooltip opens only while the label is out of sight.
 */
function ExitButton({ onPress }: { onPress: () => void }) {
  const label = useRef<HTMLSpanElement>(null);
  const [iconOnly, setIconOnly] = useState(false);
  useEffect(() => {
    const el = label.current;
    if (!el) return;
    // The visually hidden label is 1 px wide; the shown one is a word wide.
    const observer = new ResizeObserver(([entry]) =>
      setIconOnly((entry?.contentRect.width ?? 0) < 2),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // While Exit's tooltip is open, which needs the icon, Escape exits here.
  const button = useRef<HTMLButtonElement>(null);
  useExitEscape(button, iconOnly, onPress);
  return (
    <QuietTooltipTrigger delay={500} isDisabled={!iconOnly}>
      <Button ref={button} className="docwalk-button docwalk-exit" onPress={onPress}>
        <X size={18} aria-hidden="true" className="docwalk-exit-icon" />
        <span ref={label} className="docwalk-exit-label">
          {m.app_exit()} <kbd>Esc</kbd>
        </span>
      </Button>
      <Tooltip className="docwalk-tooltip" offset={6}>
        {m.app_exit()} <kbd>Esc</kbd>
      </Tooltip>
    </QuietTooltipTrigger>
  );
}

export function App() {
  // ?view=follow: a read-only screen that follows a presenter (decision 8).
  const [follow] = useState(() => new URLSearchParams(location.search).get("view") === "follow");

  // Every string below follows the UI language; a switch re-renders from here
  // down and keeps the draft, the deck and the open panels (decision 30).
  const locale = useLocale();
  const inputs = useDocument({ follow });
  const { doc, notice, setNotice } = inputs;
  // A part whose code did not load says so here (decision 206).
  useEffect(
    () =>
      onPartFailure((message) =>
        setNotice({
          message,
          tone: "error",
          action: { label: m.part_reload(), run: () => void reloadPage() },
        }),
      ),
    [setNotice],
  );
  // Files in OPFS or a local folder (decisions 57, 58); an empty workspace changes nothing else.
  const workspace = useWorkspace({ inputs, enabled: !follow });
  const markdown = doc?.markdown ?? "";
  // The files of a folder as one read-only deck (decision 215).
  const folderDeck = doc?.source.kind === "folder-deck" ? doc.source : null;

  const [level, setLevel] = useState<LevelOption>("auto");
  // `auto` in a folder deck is the level its files use, which the joined text no longer tells.
  const slideLevel = level === "auto" && folderDeck ? folderDeck.levels : level;
  const [view, setView] = useState<View>("edit");
  const [theme, setTheme] = useTheme();
  const [report, setReport] = useState<DeckReport | null>(null);
  const [controller, setController] = useState<DeckController | null>(null);
  const [current, setCurrent] = useState<SlideInfo | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Ctrl+P (decision 270): the reader asked to print, and it has not run yet. */
  const [printAsked, setPrintAsked] = useState(false);
  const askPrint = useCallback(() => setPrintAsked(true), []);
  const [revealLine, setRevealLine] = useState<number | null>(null);
  /** The undo history while the editor is off screen (decision 231). */
  const undoMemory = useRef<UndoMemory | null>(null);
  const share = useLazyDialog();
  const overview = useLazyDialog();
  const sectionPicker = useLazyDialog();
  const sketch = useSketchRequest(!follow);
  const phone = useMediaQuery(PHONE);
  const { phonePane, setPhonePane, paneSwitchRef, showPhonePane } = usePhonePane({ view, phone });
  // The update prompt (src/pwa/update.css) sits above the status bar, whose height varies.
  const statusbarRef = useBlockSizeProperty<HTMLElement>("--docwalk-statusbar-size");
  const Editor = useEditorChoice() === "monaco" ? MonacoEditor : SourceEditor;
  // The palette offers the editor not in use, as the More menu does (decisions 53, 102).
  const storedEditor = useStoredEditorChoice();
  const coarse = useMediaQuery(COARSE_POINTER);
  // Static mode has no /api: health stays null and every Worker feature stays hidden (rule 6).
  const [health, setHealth] = useState<HealthResponse | null>(null);
  useEffect(() => {
    let live = true;
    void import("./inputs/health")
      .then((mod) => mod.fetchApiHealth())
      .then((h) => {
        if (live) setHealth(h);
      });
    return () => {
      live = false;
    };
  }, []);
  const deckRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLElement>(null);
  // What this tab mirrors: the laser, pen marks and diagram focus view. Followers (through
  // RemotePresenter) and the presenter window (through the bridge) subscribe (decision 88).
  const [mirrorFeed] = useState(() => new MirrorFeed());
  useEffect(() => observeFocus((event) => mirrorFeed.focus(event)), [mirrorFeed]);

  // reveal.js lays out on window resize, so nudge it whenever the deck's pane changes size.
  const show = useCallback((next: View | ((v: View) => View)) => {
    setView(next);
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }, []);

  const root = useMemo(() => parseMarkdown(markdown), [markdown]);
  // The text and level each plan was cut from, for the presenter window (decision 79).
  const [planSources] = useState(
    () => new WeakMap<object, { markdown: string; level: LevelOption }>(),
  );
  // Every section of the document: document mode, the editor and the comments keep all of them.
  const plan = useMemo(() => {
    const cut = sectionize(root, slideLevel);
    planSources.set(cut, { markdown, level: slideLevel });
    return cut;
  }, [root, slideLevel, markdown, planSources]);
  // The sections to present, from the link (decision 100). A follower ignores it, so it counts
  // every slide and always has the presenter's current address.
  const [sections, setSections] = useState<string[] | null>(() =>
    follow ? null : readInitialSections(),
  );
  // Forward from the last slide shows the first (decision 241). A follower shows its presenter's slide.
  const [loop, setLoop] = useState(() => !follow && readInitialLoop());
  // Advance on a timer (decision 251): the link's seconds, and Pause, which lasts until Resume
  // or until a time is chosen again.
  const [advance, setAdvanceSeconds] = useState(() => (follow ? null : readInitialAdvance()));
  const [advancePaused, setAdvancePaused] = useState(false);
  const setAdvance = useCallback((seconds: number | null) => {
    setAdvanceSeconds(seconds);
    setAdvancePaused(false);
  }, []);
  // Another document than the page's first one starts without a choice: ids such as `summary` repeat.
  const [shownDocument, setShownDocument] = useState({ id: inputs.openedId, loaded: doc !== null });
  if (shownDocument.id !== inputs.openedId) {
    setShownDocument({ id: inputs.openedId, loaded: doc !== null });
    if (shownDocument.loaded) setSections(null);
  }
  const selection = useMemo(() => applySelection(plan, sections), [plan, sections]);
  // What a share link may carry (decision 271): only a choice that leaves some section out.
  const sharedSections = useMemo(
    () => (selection.status === "some" ? selection.plan.sections.map((sec) => sec.id) : null),
    [selection],
  );
  const pickerSections = useMemo(
    () =>
      plan.sections.map((sec) => ({
        id: sec.id,
        title: sec.title || sec.id,
        continued: sec.heading === null && sec.title !== "",
      })),
    [plan],
  );
  const resolved = plan.levels.length > 0 ? `H${plan.levels.join(", H")}` : m.app_breaks_only();
  const docTitle = !doc
    ? m.app_loading_document()
    : folderDeck
      ? folderDeck.name || m.ws_workspace()
      : documentTitle(root, plan) || m.app_untitled();
  const slides = useMemo(() => controller?.slides() ?? [], [controller]);
  // The outline keeps the last deck's sections while the next is built: it stood empty then,
  // and a click on a section hit nothing.
  const [lastDeck, setLastDeck] = useState({ slides, current, openedId: inputs.openedId });
  if (current && (lastDeck.current !== current || lastDeck.slides !== slides))
    setLastDeck({ slides, current, openedId: inputs.openedId });
  const outlined =
    !controller && lastDeck.openedId === inputs.openedId ? lastDeck : { slides, current };

  // Document mode reads the whole file: the outline scrolls it to a section,
  // and entering it opens at the section the outline marks as current. A
  // link that opens in document mode does so before the deck has a current
  // slide; its hash names the place instead.
  const [documentTarget, setDocumentTarget] = useState<DocumentTarget | null>(null);
  const [inDocument, setInDocument] = useState(view === "document");
  // On a phone the reading view and the map take the screen and the outline is a sheet.
  const outlineSheet = phone && (view === "document" || view === "map") && !follow;
  const [outlineOpen, setOutlineOpen] = useState(false);
  if (inDocument !== (view === "document")) {
    setInDocument(view === "document");
    setOutlineOpen(false);
    setDocumentTarget(
      view !== "document"
        ? null
        : current
          ? { anchor: sectionAnchor(plan, current.sectionId) }
          : linkedTarget(plan, new URL(window.location.href)),
    );
  }

  const onReport = useCallback((r: DeckReport) => setReport(r), []);
  /** The plan behind the slides on screen: it trails `plan` until the deck is rebuilt. */
  const [deckPlan, setDeckPlan] = useState<typeof plan>();
  const onReady = useCallback((c: DeckController | null, whole?: typeof plan) => {
    setController(c);
    if (whole) setDeckPlan(whole);
    // While the deck rebuilds, the old slide position and counts describe a deck that is gone.
    if (!c) {
      setCurrent(null);
      setReport(null);
    }
  }, []);

  useEffect(() => controller?.onChange(setCurrent), [controller]);

  // Pasted and opened documents exist nowhere else; App never unmounts, so no debounced save is lost.
  useDraftAutosave(markdown, doc?.source ?? { kind: "sample" });

  // Remote control (decision 8): only when the Worker offers it.
  const { loadFromLink } = inputs;
  const {
    join,
    remoteOn,
    remoteAvailable,
    openRemote,
    followUpdate,
    followOpen,
    onFollowUpdate,
    onFollowDocument,
  } = useRemoteRoom({ follow, health, loadFromLink, setNotice, setLevel });
  // A follow screen shows the map while the presenter's state says map (decision 150), once
  // the presenter's document is here; its deck stays mounted, hidden, on the presenter's slide.
  const followState = followUpdate.state;
  const followMap = follow && followState?.view === "map" && doc !== null;
  // Any other view name is a later build's (decision 172): slides, still following, and a note.
  // The name itself is never shown; the note is the catalogue's fixed message.
  const followNewerView = follow && followState?.view !== undefined && followState.view !== "map";
  const presenterSection = followState
    ? followState.current.slice(0, Math.max(0, followState.current.lastIndexOf("/")))
    : null;
  // The agenda slide (decision 183) is this browser's choice. A follower cannot see the
  // presenter's, since the room's messages are unchanged: it adds the agenda once the
  // presenter's address names it, and keeps it.
  const agendaOn = useAgendaSlide();
  const [followAgenda, setFollowAgenda] = useState(false);
  if (follow && !followAgenda && presenterSection === AGENDA_ID) setFollowAgenda(true);
  // "Section 3 of 8" while presenting: sections of the chosen set, numbered as on the agenda.
  const progressOn = useSectionProgress();
  const progress = useMemo(() => sectionProgress(selection.plan), [selection.plan]);
  const sectionNumber =
    view === "present" && progressOn && current
      ? progress.numbers.get(current.sectionId)
      : undefined;
  // The slide tone (decision 209): while slides are presented or followed. The presented map
  // plays it for its frames (decision 257).
  const darkSlides = useDarkSlides();
  const slideFade = useSlideFadeOn();
  const slideTone = useSlideToneOn();
  useSlideTone(controller, slideTone && (view === "present" || (follow && !followMap)));
  // reveal.js lays out on window resize, so nudge it when the deck comes back.
  useEffect(() => {
    if (!follow) return;
    const raf = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => cancelAnimationFrame(raf);
    // `followMap` is here to nudge on each switch between the map and the slides, and
    // `followNewerView` on each switch of the bar between overlay and band (decision 172).
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [follow, followMap, followNewerView]);

  // Source line of every section, for the editor's reveal, cursor sync and notes.
  const sectionLines = useMemo(
    () => new Map(plan.sections.map((sec) => [sec.id, sec.line] as const)),
    [plan],
  );

  // The map's current frame, as the map reports it while it shows (decision 153): the id for the
  // room, and whether it is the frame its section's address opens, which the link need not name.
  const [mapFrame, setMapFrame] = useState<{ frame: string; head: boolean } | null>(null);
  // The frame a link opened the page on, for the map's opening view only.
  const [linkFrame, setLinkFrame] = useState<string | null>(null);
  if (view !== "map" && (mapFrame !== null || linkFrame !== null)) {
    setMapFrame(null);
    setLinkFrame(null);
  }
  // The same report, kept at once: the room's state for a move that changes the frame and the
  // slide is built in the map's own task, before the render that brings `mapFrame` (host.ts).
  const mapNowRef = useRef<{ frame: string | null; title: string | null }>(NO_FRAME);
  const onMapFrame = useCallback((report: { frame: string; head: boolean; title: string }) => {
    mapNowRef.current = { frame: roomFrame(report), title: report.title || null };
    setMapFrame(report);
  }, []);
  useEffect(() => {
    if (view !== "map") mapNowRef.current = NO_FRAME;
  }, [view]);
  // Until the map reports, the link's frame stands in for the report in the room's state, while
  // the deck is on the link's section and the deck plan places the frame in it: a presenter
  // reloaded on a ### frame may open the room before the map has drawn, and a state without the
  // frame sends followers to the column's head (decision 159). The plan places a frame there when
  // it is the anchor of a heading among the section's nodes, which leave out the section's head,
  // or of any heading in a section left out after it, the head included (decisions 177 and 259).
  const [linkSection] = useState(readInitialSection);
  const linkFramePlaced = useMemo(() => {
    // A section left out belongs to the chosen section before it, else to the first chosen one.
    let holder = selection.plan.sections[0]?.id;
    for (const section of plan.sections) {
      const chosen = selection.chosen.has(section.id);
      if (chosen) holder = section.id;
      const headings = chosen ? section.nodes : [section.heading, ...section.nodes];
      if (
        headings.some((node) => node?.type === "heading" && plan.headingIds.get(node) === linkFrame)
      )
        return holder === linkSection;
    }
    return false;
  }, [plan, selection, linkSection, linkFrame]);
  const linkStandIn = useCallback(
    (section: string | undefined) =>
      linkFramePlaced && section === linkSection ? linkFrame : null,
    [linkFramePlaced, linkSection, linkFrame],
  );
  // The deck's section as it is now: a remote's step can move it in the task that sends the state.
  const mapNow = useCallback(
    () =>
      mapNowRef.current === NO_FRAME
        ? { frame: linkStandIn(controller?.current()?.sectionId), title: null }
        : mapNowRef.current,
    [linkStandIn, controller],
  );

  // A section the reader chose in the shell or in the address while the map shows: the map
  // moves to its frame even when the deck is already on it (decisions 148 and 258).
  const [mapRequest, setMapRequest] = useState<MapRequest | null>(null);
  const requestMap = useCallback(
    (sectionId: string) => setMapRequest((last) => ({ sectionId, seq: (last?.seq ?? 0) + 1 })),
    [],
  );

  useUrlSync({
    // A follower shows the presenter's slide (RemoteFollower), never one the URL or a rebuild remembers.
    controller: follow ? null : controller,
    documentId: inputs.openedId,
    level,
    view,
    sections: follow ? undefined : sections,
    loop: follow ? undefined : loop,
    advance: follow ? undefined : advance,
    // Written only for a frame the address alone would not open; left alone until the map reports one.
    frame: follow || mapFrame === null ? undefined : mapFrame.head ? null : mapFrame.frame,
    onFrame: setLinkFrame,
    onAddress: (address) => {
      if (view === "map") requestMap(address.split("/")[0] ?? "");
    },
    onLevel: setLevel,
    // Present needs a user gesture for fullscreen, so a link can open edit, document or map only.
    onView: (v) => {
      if (v === "edit" || v === "document" || v === "map") show(v);
    },
  });

  // The window gets the text of the slides on screen, which trails the editor until the deck
  // is rebuilt: its notes and previews change with the slide they belong to.
  const shown = deckPlan && planSources.get(deckPlan);
  const { presenterCountdown, openPresenter } = usePresenterWindow({
    controller,
    markdown: shown?.markdown ?? markdown,
    level: shown?.level ?? slideLevel,
    loop,
    mirrorFeed,
    setNotice,
  });

  const {
    layerRef,
    mode,
    setMode,
    penColor,
    setPenColor,
    boardPage,
    boardStatus,
    setBoardState,
    layerReady,
    setLayerReady,
    toggleBoard,
  } = useAnnotationLayer({
    follow,
    controller,
    view,
    theme,
    slides,
    sketchOpen: sketch.request !== null,
    deckRef,
    setNotice,
  });

  // The map's laser (decision 149): here, so the palette can switch it and presenting the map
  // can hear its Escape (decision 154); leaving the map switches it off.
  const [mapLaser, setMapLaser] = useState(false);
  // Arranging the map's frames (decision 158), held here as the laser is. The two end each other:
  // the one switched on last stays.
  const [mapArrange, setMapArrange] = useState(false);
  const switchMapLaser = useCallback((on: boolean) => {
    setMapLaser(on);
    if (on) setMapArrange(false);
  }, []);
  const switchMapArrange = useCallback((on: boolean) => {
    setMapArrange(on);
    if (on) setMapLaser(false);
  }, []);
  // How many frames the map shows at a stored place: the palette's reset is offered while any are.
  const [mapMoved, setMapMoved] = useState(0);
  // The map's dialog that asks before a reset: the bar's Reset and the palette's open it.
  const [mapResetOpen, setMapResetOpen] = useState(false);
  // The map's handle: the phone remote's steps (decision 152) and focus for presenting (154).
  const mapRef = useRef<MapHandle>(null);
  const {
    frame,
    staged,
    fill,
    chrome,
    cursorIdle,
    present,
    mapPresented,
    presentMap,
    exitMap,
    leaveMap,
  } = usePresenting({
    view,
    follow,
    // The bar above the map stays up: the idle chrome is the slide's (decision 150). It stays
    // up too while it carries the newer-view note (decision 172), or the note would hide itself.
    followOpen: followOpen && !followMap && !followNewerView,
    mode,
    deckRef,
    layerRef,
    mapRef,
    mapLaser,
    setMapLaser,
    show,
  });

  useAutoAdvance({
    controller,
    seconds: view === "present" && !follow && !advancePaused ? advance : null,
    loop,
    pane: deckRef,
  });

  const { diagnostics, onCursorLine, onBrowse } = useEditorSync({
    controller,
    documentId: inputs.openedId,
    plan,
    slides,
    sectionLines,
    view,
    locale,
  });

  useAppKeys({
    follow,
    controller,
    view,
    deckRef,
    openOverview: overview.open,
    setPaletteOpen,
    show,
    leaveMap,
    printSlides: askPrint,
  });

  if (mapLaser && (view !== "map" || follow)) setMapLaser(false);
  if (mapArrange && (view !== "map" || follow || mapPresented)) setMapArrange(false);
  if (mapMoved > 0 && view !== "map") setMapMoved(0);
  if (mapResetOpen && view !== "map") setMapResetOpen(false);
  // A section chosen while the deck is rebuilt: the next deck goes there.
  const chosen = useRef<{ address: string; openedId: number } | null>(null);
  useEffect(() => {
    if (!controller || !chosen.current) return;
    const { address, openedId } = chosen.current;
    chosen.current = null;
    if (openedId === inputs.openedId) controller.goTo(address);
  }, [controller, inputs.openedId]);
  const goToAddress = useCallback(
    (address: string, fromMap: boolean) => {
      onBrowse();
      if (controller) controller.goTo(address);
      else chosen.current = { address, openedId: inputs.openedId };
      if (view === "document" || view === "map") {
        // A reader stays in the reading view, which scrolls to the section. The map
        // moves to the chosen section's frame, unless the choice was its own.
        const sectionId = address.split("/")[0] ?? "";
        if (view === "map" && !fromMap) requestMap(sectionId);
        setDocumentTarget({ anchor: sectionAnchor(plan, sectionId) });
        setOutlineOpen(false);
        return;
      }
      // Reset first, so revealing the same section twice scrolls again.
      const line = sectionLines.get(address.split("/")[0] ?? "");
      setRevealLine(null);
      if (line) requestAnimationFrame(() => setRevealLine(line));
    },
    [controller, inputs.openedId, onBrowse, view, plan, sectionLines, setOutlineOpen, requestMap],
  );
  const goTo = useCallback((address: string) => goToAddress(address, false), [goToAddress]);

  // The map reports a section, and the deck goes to its first page: pages come
  // from measured pagination (rule 7), so no frame knows which page holds it (148).
  const onMapCurrent = useCallback(
    (sectionId: string) => goToAddress(`${sectionId}/1`, true),
    [goToAddress],
  );
  // The phone remote's Next and Previous walk the map's route while the map shows (decision 152).
  const onMapStep = useCallback(
    (direction: 1 | -1) => mapRef.current?.step(direction) ?? false,
    [],
  );
  // A remote's goto: the map follows to that section's frame, the current section's too (152).
  const onMapGoTo = useCallback((sectionId: string) => mapRef.current?.goTo(sectionId), []);
  // A remote's laser shows on the map as well as on the slides' stage (decision 256).
  const onMapLaser = useCallback(
    (point: { x: number; y: number } | null) => mapRef.current?.phoneLaser(point),
    [],
  );

  // Comments (decision 55): App only places the pieces the hook builds.
  const comments = useCommentsUi({
    doc: follow ? null : doc,
    title: docTitle,
    root,
    plan,
    controller,
    current,
    enabled: !follow && view !== "present" && !folderDeck,
    picking: mode === "off" && boardPage === null,
    phone,
    setNotice,
    goTo,
  });
  const { markEdit } = comments;
  const { edit } = inputs;

  // Saved marks (decision 105) and the annotation layer that draws them.
  const { saved, savedMarks, clearMarks, deleteSavedMarks } = useSavedMarksLayer({
    comments,
    documentId: inputs.openedId,
    follow,
    controller,
    mirrorFeed,
    layerRef,
    setBoardState,
    setLayerReady,
    setNotice,
  });
  // The fade between slides (decision 274): while slides are presented or followed. After the
  // address sync, which puts a rebuilt deck back on its slide, and the marks layer.
  useSlideFade(controller, slideFade && (view === "present" || (follow && !followMap)));

  const onEdit = useCallback(
    (next: string) => {
      markEdit(next);
      edit(next);
    },
    [markEdit, edit],
  );

  const { chosenNotes, getExportOptions, exportMenu, exportDeck } = useExportOptions({
    controller,
    plan: deckPlan ?? plan,
    chosen: selection.chosen,
    docTitle,
    savedMarks,
  });

  const printSlides = useCallback(() => {
    setPrintAsked(false);
    exportDeck("pdf");
  }, [exportDeck]);

  const oauthClientId = health?.features.includes("oauth") ? health.githubClientId : undefined;
  const signIn = useCallback(() => {
    if (!oauthClientId) return;
    import("./inputs/oauth")
      .then((mod) => mod.startLogin(oauthClientId))
      .catch(() => setNotice({ message: m.app_sign_in_storage(), tone: "error" }));
  }, [oauthClientId, setNotice]);

  // A view chosen in the palette takes the keys; the view tabs keep them.
  const focusPane = usePaneFocus(view, paletteOpen);
  const showFromPalette = useCallback(
    (next: View) => {
      show(next);
      focusPane(next);
    },
    [show, focusPane],
  );

  const commands = appCommands({
    present,
    presentMap,
    mapPresented,
    openPresenter,
    overview,
    sectionPicker,
    layerReady,
    view,
    boardPage,
    toggleBoard,
    mapLaser,
    toggleMapLaser: () => switchMapLaser(!mapLaser),
    mapArrange,
    switchMapArrange,
    mapMoved,
    resetMapLayout: () => setMapResetOpen(true),
    show: showFromPalette,
    coarse,
    storedEditor,
    share,
    // The menu that shows an export's progress is in the header, which presenting hides.
    exportDeck: controller && view !== "present" && !mapPresented ? exportDeck : null,
    hasNotes: chosenNotes,
    comments,
    saved,
    clearMarks,
    inputs,
    oauthClientId,
    signIn,
    remoteAvailable,
    openRemote,
    theme,
    setTheme,
    frame,
    agenda: agendaOn,
    sectionProgress: progressOn,
    slideTone,
    darkSlides,
    slideFade,
    loop,
    setLoop,
    advance,
    setAdvance,
    resolved,
    setLevel,
    locale,
    workspace,
  });

  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  const moreActions = appMoreActions({
    phone,
    setPaletteOpen,
    inputs,
    oauthClientId,
    signIn,
    remoteAvailable,
    openRemote,
    openPresenter,
    sectionPicker,
    comments,
    saved,
    clearMarks,
    theme,
    setTheme,
    ThemeIcon,
  });

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const dropped = follow ? null : readDrop(event.dataTransfer);
    if (!dropped) return;
    const { file, kind, others } = dropped;
    const only = others ? m.drop_one_only({ name: file.name }) : null;
    // A zip goes to the Files menu's import (decision 247), where there are files to import into.
    // Not while presenting: the import opens one of its files, which would end the talk's deck.
    const presenting = view === "present" || mapPresented;
    if (kind === "zip" && workspace.listing !== null && !presenting) {
      void workspace.importZip(file, only);
      return;
    }
    // A folder is not imported by a drop. The notice names the Files menu's own item for it,
    // where this browser has one, and nothing is asked about the open document.
    const refusal = kind === "file" ? null : dropRefusal(kind, workspace);
    if (refusal) {
      setNotice({ message: refusal, tone: "error" });
      return;
    }
    workspace.guard(
      () =>
        void inputs.openFile(file).then((opened) => {
          if (opened && only) setNotice({ message: only, tone: "info" });
        }),
    );
  };

  const subline = follow ? (
    <>
      <p className="docwalk-source-banner" role="status">
        {followUpdate.incomplete ? FOLLOW_STATUS.closed() : FOLLOW_STATUS[followUpdate.status]()}
      </p>
      {followNewerView && (
        <p className="docwalk-source-banner docwalk-follow-note" role="status">
          {m.follow_newer_view()}
        </p>
      )}
    </>
  ) : !doc ? null : doc.source.kind === "workspace" ? (
    <WorkspaceBanner workspace={workspace} />
  ) : folderDeck ? (
    <DeckBanner deck={folderDeck} />
  ) : doc.source.kind === "sample" ? (
    <p className="docwalk-source-banner">
      {/* Truncated like every other source line, so a longer translation never wraps the header. */}
      <span className="docwalk-source-label">{m.app_sample_banner()}</span>
    </p>
  ) : (
    <SourceBanner source={doc.source} draftSave={inputs.draftSave} />
  );

  const followTheme = (
    <IconButton
      className="docwalk-icon-button docwalk-follow-theme"
      label={m.theme_button({ theme, next: NEXT_THEME[theme] })}
      onPress={() => setTheme(NEXT_THEME[theme])}
    >
      <ThemeIcon size={18} aria-hidden="true" />
    </IconButton>
  );

  // A phone's way to the outline, in a bar above the reading view; the map puts it at the start
  // of its own bar (decision 178). Presenting the map shows its pane alone (decision 154).
  const outlineBar = outlineSheet && !mapPresented && (
    <>
      <Button className="docwalk-button" onPress={() => setOutlineOpen(true)}>
        <TableOfContents size={16} aria-hidden="true" />
        {m.outline_label()}
      </Button>
      <span className="docwalk-document-bar-section" dir="auto">
        {current?.title ?? ""}
      </span>
      <OutlineSheet isOpen={outlineOpen} onOpenChange={setOutlineOpen}>
        <DraftsPanel workspace={workspace} />
        {workspace.available && <FilesPanel workspace={workspace} />}
        <Outline
          slides={outlined.slides}
          current={outlined.current}
          onSelect={goTo}
          commentCounts={comments.outlineCounts}
        />
      </OutlineSheet>
    </>
  );

  return (
    <div
      className="docwalk-app"
      data-view={follow ? "follow" : view}
      data-map-presented={mapPresented ? "" : undefined}
      data-pane={phone && view === "edit" && !follow ? phonePane : undefined}
      data-chrome={chrome.hidden ? "hidden" : chrome.hides ? "shown" : undefined}
      data-cursor={cursorIdle ? "hidden" : undefined}
      data-frame={staged ? frame : undefined}
      // Dark slides (decision 273) are for what the room sees: never the editor or the document.
      data-dim={darkSlides && (follow || view === "present" || mapPresented) ? "" : undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <header className="docwalk-toolbar">
        <div className="docwalk-wordmark" role="img" aria-label="docwalk">
          doc<span>walk</span>
        </div>
        <div className="docwalk-doc-title">
          <strong dir="auto">{docTitle}</strong>
          {!follow && subline}
        </div>
        {!follow && !phone && (
          <Button className="docwalk-palette-trigger" onPress={() => setPaletteOpen(true)}>
            <span className="docwalk-palette-label">{m.cmd_palette_trigger()}</span>
            <kbd>
              <ModShortcut keyName="K" />
            </kbd>
          </Button>
        )}
        {!follow && (
          <div className="docwalk-toolbar-end">
            <div className="docwalk-toolbar-actions">
              <ToggleButtonGroup
                aria-label={m.app_view_group()}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[view === "present" ? "edit" : view]}
                onSelectionChange={(keys) => {
                  const [k] = [...keys];
                  if (k === "edit" || k === "document" || k === "map") show(k);
                }}
                className="docwalk-segmented"
              >
                {/* A phone shows the icons; the words stay the names (decision 143, styles.css). */}
                <ToggleButton id="edit">
                  <Pencil size={18} aria-hidden="true" className="docwalk-view-icon" />
                  <span className="docwalk-view-label">{m.app_view_edit()}</span>
                </ToggleButton>
                <ToggleButton id="document">
                  <FileText size={18} aria-hidden="true" className="docwalk-view-icon" />
                  <span className="docwalk-view-label">{m.app_document()}</span>
                </ToggleButton>
                <ToggleButton id="map">
                  <MapIcon size={18} aria-hidden="true" className="docwalk-view-icon" />
                  <span className="docwalk-view-label">{m.app_view_map()}</span>
                </ToggleButton>
              </ToggleButtonGroup>
              <OpenFileButton onLoad={(r) => workspace.guard(() => inputs.apply(r))} />
              <Button className="docwalk-button" isDisabled={!doc} onPress={share.open}>
                <Share2 size={16} aria-hidden="true" />
                <span className="docwalk-button-label">{m.app_share()}</span>
              </Button>
              <Suspense
                fallback={
                  <Button className="docwalk-button docwalk-export-trigger" isDisabled>
                    <Download size={16} aria-hidden="true" />
                    <span className="docwalk-button-label">{m.app_export()}</span>
                  </Button>
                }
              >
                <ExportMenu
                  ref={exportMenu}
                  getOptions={getExportOptions}
                  hasMarks={saved.count > 0}
                  hasNotes={chosenNotes}
                  isDisabled={!controller}
                />
                {/* Beside the menu, so it mounts only once the menu has; `deckPlan` is behind
                    `plan` while an edit waits for its rebuild. */}
                {printAsked && controller && deckPlan === plan && (
                  <PrintWhenReady print={printSlides} />
                )}
              </Suspense>
              {comments.toggle}
              <MoreMenu
                actions={moreActions}
                loop={loop}
                onLoopChange={setLoop}
                advance={advance}
                onAdvanceChange={setAdvance}
              />
              {!phone && (
                <IconButton
                  label={m.theme_button({ theme, next: NEXT_THEME[theme] })}
                  onPress={() => setTheme(NEXT_THEME[theme])}
                >
                  <ThemeIcon size={18} aria-hidden="true" />
                </IconButton>
              )}
            </div>
            <Button
              className="docwalk-button docwalk-present"
              data-variant="primary"
              isDisabled={!doc}
              onPress={() => void present()}
            >
              <Play size={16} aria-hidden="true" /> {m.app_present()}
            </Button>
          </div>
        )}
      </header>

      <div className="docwalk-banners">
        {inputs.confirm && (
          <SourceBanner
            source={null}
            confirm={inputs.confirm}
            onLoad={() => workspace.guard(() => void inputs.confirmLoad())}
            onCancel={inputs.cancelConfirm}
          />
        )}
        {/* Always mounted, so a new notice is announced (WCAG 4.1.3). */}
        <div role="status" className="docwalk-notice-region">
          {notice && (
            <div className="docwalk-notice" data-tone={notice.tone}>
              <span>{notice.message}</span>
              {notice.action && (
                <Button className="docwalk-button" onPress={notice.action.run}>
                  {notice.action.label}
                </Button>
              )}
              <IconButton label={m.app_dismiss()} onPress={() => setNotice(null)}>
                <X size={16} aria-hidden="true" />
              </IconButton>
            </div>
          )}
        </div>
      </div>

      <main className="docwalk-main">
        {/* Presenting the map shows its pane alone (decision 154): no outline, no sheet. */}
        {view !== "present" && !follow && !outlineSheet && !mapPresented && (
          <aside className="docwalk-sidebar">
            <DraftsPanel workspace={workspace} />
            {workspace.available && <FilesPanel workspace={workspace} />}
            <Outline
              slides={outlined.slides}
              current={outlined.current}
              onSelect={goTo}
              commentCounts={comments.outlineCounts}
            />
            <div className="docwalk-level">
              <LevelSelect value={level} onChange={setLevel} resolved={resolved} />
              <Button
                className="docwalk-button docwalk-sections-trigger"
                isDisabled={!doc}
                onPress={sectionPicker.open}
              >
                {selection.status === "some"
                  ? m.sections_button_some({
                      chosen: selection.chosen.size,
                      total: selection.total,
                    })
                  : m.sections_button_all()}
              </Button>
              {/* Always mounted, so a choice that matches nothing is announced (WCAG 4.1.3). */}
              <p role="status" className="docwalk-sections-status">
                {doc && selection.status === "unknown"
                  ? m.sections_unknown({ count: selection.total })
                  : null}
              </p>
            </div>
          </aside>
        )}
        {view === "document" && outlineBar && (
          <div className="docwalk-document-bar">{outlineBar}</div>
        )}
        {phone && view === "edit" && !follow && (
          <div ref={paneSwitchRef} className="docwalk-pane-switch">
            <ToggleButtonGroup
              aria-label={m.app_pane_group()}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[phonePane]}
              onSelectionChange={(keys) => {
                const [k] = [...keys];
                if (k !== "source" && k !== "preview") return;
                setPhonePane(k);
                requestAnimationFrame(showPhonePane);
              }}
              className="docwalk-segmented"
            >
              <ToggleButton id="source">{m.app_pane_source()}</ToggleButton>
              <ToggleButton id="preview">{m.app_pane_preview()}</ToggleButton>
            </ToggleButtonGroup>
          </div>
        )}
        {view === "edit" && !follow && (
          <section
            ref={sourceRef}
            // Takes focus when the file button that had it is replaced by the editor.
            tabIndex={-1}
            className="docwalk-source"
            aria-label={folderDeck ? m.ws_deck_files() : m.app_markdown_source()}
          >
            {folderDeck ? (
              <DeckFiles
                deck={folderDeck}
                line={current ? sectionLines.get(current.sectionId) : undefined}
                onOpen={(path) =>
                  void workspace.openDeckFile(path).then((opened) => {
                    if (opened) requestAnimationFrame(() => sourceRef.current?.focus());
                  })
                }
              />
            ) : doc ? (
              <Suspense fallback={<p className="docwalk-loading">{m.app_loading_editor()}</p>}>
                <EditorSlot
                  Editor={Editor}
                  value={markdown}
                  documentId={inputs.docId}
                  undoMemory={undoMemory}
                  onChange={onEdit}
                  onCursorLine={onCursorLine}
                  revealLine={revealLine}
                  diagnostics={diagnostics}
                  label={m.app_markdown_source()}
                />
              </Suspense>
            ) : (
              <p className="docwalk-loading">{m.app_loading_document()}</p>
            )}
          </section>
        )}
        {view === "document" && !follow && (
          <section
            // Takes focus when the palette opens this view, so the arrow keys scroll it.
            tabIndex={-1}
            className="docwalk-document-pane"
            aria-label={m.app_document()}
          >
            <DocumentView
              root={root}
              onRendered={comments.onDocumentRendered}
              scrollTarget={documentTarget}
            />
          </section>
        )}
        {followMap && (
          <div className="docwalk-follow-map">
            {/* No header and no view switch on a follow screen: the bar of decision 113. */}
            <div className="docwalk-preview-head">
              {subline}
              {followTheme}
            </div>
            <Suspense fallback={<div className="docwalk-map-pane" />}>
              {/* The presenter's section and frame, followed until the follower roams; a
                  follower's map reports nothing, so the hidden deck stays on the presenter's
                  slide. The frame is read only while the state says map, as it does here. */}
              <MapView
                root={root}
                current={presenterSection}
                frame={followState?.frame ?? null}
                deckSections={plan.sections}
                deckLevels={plan.levels}
                follow
              />
            </Suspense>
          </div>
        )}
        {view === "map" && !follow && (
          <Suspense fallback={<div className="docwalk-map-pane" />}>
            {/* The map moves with the deck's current slide and moves it (decision 145). Its
                frames map to the sections the deck presents: a frame in a section left out
                belongs to the chosen section before it, and is named beside it (decision 177). */}
            <MapView
              ref={mapRef}
              root={root}
              current={current?.sectionId ?? null}
              deckSections={selection.plan.sections}
              deckLevels={selection.plan.levels}
              request={mapRequest}
              onCurrent={onMapCurrent}
              onFrame={onMapFrame}
              openFrame={linkFrame}
              tone={slideTone}
              laser={mapLaser}
              onLaserChange={switchMapLaser}
              arrange={mapArrange}
              onArrangeChange={switchMapArrange}
              onNotice={setNotice}
              onLayoutChange={setMapMoved}
              resetOpen={mapResetOpen}
              onResetOpenChange={setMapResetOpen}
              presenting={{ on: mapPresented, start: () => void presentMap(), stop: exitMap }}
              barStart={outlineBar}
              // With no identity the document opened now stands in, for as long as the page.
              layoutKey={
                comments.documentUnidentified ? `page:${inputs.openedId}` : comments.documentKey
              }
              layoutUnidentified={comments.documentUnidentified}
            />
          </Suspense>
        )}
        <div
          ref={deckRef}
          className="docwalk-deck-pane"
          hidden={((view === "document" || view === "map") && !follow) || followMap}
        >
          <div className="docwalk-preview-head">
            {/* A box of its own only where the short mark stacks under the counter (styles.css). */}
            <div className="docwalk-preview-count">
              <strong>
                {current
                  ? `${current.index + 1} / ${slides.length}`
                  : report?.slides === 0
                    ? "0 / 0"
                    : "…"}
              </strong>
              {/* Text, not a live region: reveal.js already announces each slide (decision 183).
                  Where the words do not fit the row, "3/8" shows instead and the words stay
                  for screen readers (decisions 188 and 194). */}
              {sectionNumber !== undefined && (
                <>
                  <span className="docwalk-section-mark">
                    {m.present_section_progress({ n: sectionNumber, total: progress.total })}
                  </span>
                  <span className="docwalk-section-mark-short" aria-hidden="true">
                    {m.present_section_progress_short({ n: sectionNumber, total: progress.total })}
                  </span>
                </>
              )}
            </div>
            <span className="docwalk-preview-address">{current?.address ?? ""}</span>
            {/* The header is gone on a follow screen (decision 113): its status and theme button live here. */}
            {follow && !followMap && subline}
            {follow && !followMap && followTheme}
            {view === "present" && !follow && advance !== null && (
              <AdvanceButton
                paused={advancePaused}
                onToggle={() => setAdvancePaused((paused) => !paused)}
              />
            )}
            {!follow && (
              <IconButton
                label={m.cmd_overview()}
                aria-keyshortcuts="O"
                className="docwalk-annotate-button docwalk-overview-trigger"
                isDisabled={!controller}
                onPress={overview.open}
              >
                <LayoutGrid size={18} aria-hidden="true" />
              </IconButton>
            )}
            {comments.chip}
            {view === "present" && (
              <ExitButton
                onPress={() => {
                  // This button unmounts on exit; keep focus on the deck, as Escape does.
                  deckRef.current?.querySelector<HTMLElement>(".reveal")?.focus();
                  // Exit leaves the talk, board and all.
                  layerRef.current?.setBoard(null);
                  if (document.fullscreenElement) void document.exitFullscreen();
                  else show("edit");
                }}
              />
            )}
            {!follow && (
              <div className="docwalk-stage-tools">
                <AnnotationToolbar
                  mode={mode}
                  onModeChange={setMode}
                  color={penColor}
                  onColorChange={setPenColor}
                  board={boardPage !== null}
                  onBoardToggle={toggleBoard}
                  onUndo={() => layerRef.current?.undo()}
                  onClear={() => layerRef.current?.clear()}
                />
              </div>
            )}
          </div>
          {doc ? (
            <Deck
              plan={selection.plan}
              whole={plan}
              locale={locale}
              onReport={onReport}
              onReady={onReady}
              fill={fill}
              agenda={follow ? followAgenda : agendaOn}
              loop={loop}
              follow={follow}
            />
          ) : (
            <p className="docwalk-stage-wait">
              {follow ? m.follow_waiting() : m.app_loading_document()}
            </p>
          )}
          {report?.slides === 0 && <p className="docwalk-stage-empty">{m.app_stage_empty()}</p>}
          {/* Mounted for the whole session, so the board opening and closing is announced (WCAG 4.1.3). */}
          {!follow && (
            <p role="status" className="docwalk-board-status">
              {boardStatus}
            </p>
          )}
          {/* Mounted for the whole talk, so the first-time hint is announced (WCAG 4.1.3). */}
          {staged && (
            <p role="status" className="docwalk-chrome-hint" data-shown={chrome.hint || undefined}>
              {chrome.hint ? m.present_controls_hint() : null}
            </p>
          )}
        </div>
        {comments.panel}
      </main>
      {comments.selection}

      <footer ref={statusbarRef} className="docwalk-statusbar" aria-label={m.app_status()}>
        <span>
          {m.app_status_level({
            level: level === "auto" ? m.level_auto_resolved({ resolved }) : `H${String(level)}`,
          })}
        </span>
        <span>{report ? m.count_slides({ count: report.slides }) : m.app_status_rendering()}</span>
        <span>
          {report ? m.app_status_notes({ count: slides.filter((s) => s.flagged).length }) : ""}
        </span>
        <span>{report ? m.app_status_diagram_errors({ count: report.diagramErrors }) : ""}</span>
        <span className="docwalk-statusbar-end">{m.app_status_offline()}</span>
      </footer>

      {!follow && (
        <CommandPalette
          isOpen={paletteOpen}
          onOpenChange={setPaletteOpen}
          slides={outlined.slides}
          commands={commands}
          onGoTo={goTo}
        />
      )}
      {!follow && <WorkspaceDialogs workspace={workspace} />}
      <Suspense fallback={null}>
        {share.mounted && doc && (
          <ShareDialog
            isOpen={share.isOpen}
            onOpenChange={share.onOpenChange}
            source={doc.source}
            markdown={doc.markdown}
            comments={comments.share}
            sections={sharedSections}
            level={level}
          />
        )}
        {inputs.tokenOpen && (
          <TokenDialog
            isOpen={inputs.tokenOpen}
            onOpenChange={inputs.setTokenOpen}
            onTokenChange={inputs.tokenChanged}
          />
        )}
        {overview.mounted && (
          <SlideOverview
            isOpen={overview.isOpen}
            onOpenChange={overview.onOpenChange}
            controller={controller}
            current={current?.address ?? null}
            onGoTo={goTo}
          />
        )}
        {sectionPicker.mounted && (
          <SectionPicker
            isOpen={sectionPicker.isOpen}
            onOpenChange={sectionPicker.onOpenChange}
            sections={pickerSections}
            chosen={selection.chosen}
            onApply={setSections}
          />
        )}
        {remoteAvailable && remoteOn && (
          <RemotePresenter
            controller={controller}
            doc={doc}
            level={slideLevel}
            mirror={mirrorFeed}
            countdown={presenterCountdown}
            mapView={view === "map"}
            mapFrame={view === "map" ? roomFrame(mapFrame) : null}
            mapNow={mapNow}
            onMapStep={onMapStep}
            onMapGoTo={onMapGoTo}
            onMapLaser={onMapLaser}
            isOpen={join.isOpen}
            onOpenChange={join.onOpenChange}
            edit={onEdit}
            setNotice={setNotice}
          />
        )}
        {clearMarks.mounted && (
          <ClearMarksDialog
            isOpen={clearMarks.isOpen}
            onOpenChange={clearMarks.onOpenChange}
            count={saved.count}
            onConfirm={deleteSavedMarks}
          />
        )}
        {sketch.request && doc && (
          <SketchDialog
            source={sketch.request.source}
            index={sketch.request.index}
            documentSource={doc.source}
            documentTitle={docTitle}
            onClose={sketch.close}
          />
        )}
        {follow && (
          <RemoteFollower
            controller={controller}
            onUpdate={onFollowUpdate}
            onDocument={onFollowDocument}
          />
        )}
      </Suspense>
    </div>
  );
}
