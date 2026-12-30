import {
  Cast,
  KeyRound,
  ListChecks,
  LogIn,
  MonitorPlay,
  Search,
  Trash,
  type LucideIcon,
} from "lucide-react";
import { setEditorChoice, type EditorKind } from "../editor/choice";
import { chooseLocale, localeName, locales, type Locale } from "../i18n/locale";
import { m } from "../paraglide/messages.js";
import type { LevelOption } from "../sectioning/sectionize";
import { workspaceCommands } from "../workspace/commands";
import type { Workspace } from "../workspace/useWorkspace";
import type { Command } from "./CommandPalette";
import type { MoreAction } from "./MoreMenu";
import { isApplePlatform } from "./platform";
import {
  setAgendaSlide,
  setDarkSlides,
  setPresentFrame,
  setSectionProgress,
  setSlideFade,
  setSlideTone,
  type PresentFrame,
} from "./presentChrome";
import { ADVANCE_CHOICES } from "./useAutoAdvance";
import type { ThemeChoice } from "./theme";
import type { View } from "./view";

const LEVELS: { label: string; value: LevelOption }[] = [
  { label: "H1", value: 1 },
  { label: "H2", value: 2 },
  { label: "H3", value: 3 },
];

export const NEXT_THEME: Record<ThemeChoice, ThemeChoice> = {
  system: "light",
  light: "dark",
  dark: "system",
};

interface Opener {
  open: () => void;
}

/** The command palette's commands, in the order it lists them. */
export function appCommands({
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
  toggleMapLaser,
  mapArrange,
  switchMapArrange,
  mapMoved,
  resetMapLayout,
  show,
  coarse,
  storedEditor,
  share,
  exportDeck,
  hasNotes,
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
  agenda,
  sectionProgress,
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
}: {
  present: () => Promise<void>;
  presentMap: () => Promise<void>;
  mapPresented: boolean;
  openPresenter: () => void;
  overview: Opener;
  sectionPicker: Opener;
  layerReady: number;
  view: View;
  boardPage: string | null;
  toggleBoard: () => void;
  mapLaser: boolean;
  toggleMapLaser: () => void;
  mapArrange: boolean;
  switchMapArrange: (on: boolean) => void;
  /** Frames the map shows at a stored place (decision 158). */
  mapMoved: number;
  resetMapLayout: () => void;
  show: (next: View) => void;
  coarse: boolean;
  storedEditor: EditorKind;
  share: Opener;
  exportDeck: ((job: "pdf" | "pptx" | "pptx-notes") => void) | null;
  hasNotes: boolean;
  comments: { command: Command | null; selectionCommand: Command | null };
  saved: { count: number };
  clearMarks: Opener;
  inputs: { setTokenOpen: (open: boolean) => void };
  oauthClientId: string | undefined;
  signIn: () => void;
  remoteAvailable: boolean;
  openRemote: () => void;
  theme: ThemeChoice;
  setTheme: (t: ThemeChoice) => void;
  frame: PresentFrame;
  agenda: boolean;
  sectionProgress: boolean;
  slideTone: boolean;
  darkSlides: boolean;
  slideFade: boolean;
  loop: boolean;
  setLoop: (on: boolean) => void;
  advance: number | null;
  setAdvance: (seconds: number | null) => void;
  resolved: string;
  setLevel: (level: LevelOption) => void;
  locale: Locale;
  workspace: Workspace;
}): Command[] {
  return [
    { id: "present", label: m.cmd_present(), run: () => void present() },
    // Presenting the map (decision 154) is the presenter's own map: it exists only on the map,
    // and Exit and Escape leave it, so there is nothing to offer while it is presented.
    ...(view === "map" && !mapPresented
      ? [
          { id: "present-map", label: m.cmd_present_map(), run: () => void presentMap() },
          // Arranging frames (decision 158): on the map, and never while it is presented.
          mapArrange
            ? {
                id: "map-arrange-off",
                label: m.cmd_map_arrange_off(),
                run: () => switchMapArrange(false),
              }
            : { id: "map-arrange-on", label: m.map_arrange(), run: () => switchMapArrange(true) },
        ]
      : []),
    // Not while the map is presented, where the bar and Arrange are hidden too.
    ...(view === "map" && !mapPresented && mapMoved > 0
      ? [{ id: "map-layout-reset", label: m.cmd_map_layout_reset(), run: resetMapLayout }]
      : []),
    { id: "presenter", label: m.cmd_presenter(), run: openPresenter },
    { id: "overview", label: m.cmd_overview(), hint: "O", run: overview.open },
    { id: "sections", label: m.cmd_sections(), run: sectionPicker.open },
    // The deck pane is hidden in the document view and the map: a board there would be on nothing.
    ...(layerReady > 0 && view !== "document" && view !== "map"
      ? [
          boardPage !== null
            ? { id: "board-close", label: m.cmd_board_close(), hint: "W", run: toggleBoard }
            : { id: "board-open", label: m.cmd_board_open(), hint: "W", run: toggleBoard },
        ]
      : []),
    { id: "view-edit", label: m.cmd_show_editor(), run: () => show("edit") },
    { id: "view-document", label: m.cmd_show_document(), run: () => show("document") },
    { id: "view-map", label: m.cmd_show_map(), run: () => show("map") },
    // The map's own laser (decision 149) exists only on the map.
    ...(view === "map"
      ? [
          mapLaser
            ? { id: "map-laser-off", label: m.cmd_map_laser_off(), hint: "L", run: toggleMapLaser }
            : { id: "map-laser-on", label: m.cmd_map_laser_on(), hint: "L", run: toggleMapLaser },
        ]
      : []),
    // Touch screens keep CodeMirror and are not offered Monaco.
    ...(coarse
      ? []
      : [
          storedEditor === "monaco"
            ? {
                id: "editor-codemirror",
                label: m.cmd_editor({ editor: "CodeMirror" }),
                run: () => setEditorChoice("codemirror"),
              }
            : {
                id: "editor-monaco",
                label: m.cmd_editor({ editor: "Monaco" }),
                run: () => setEditorChoice("monaco"),
              },
        ]),
    { id: "share", label: m.cmd_share(), run: share.open },
    // The Export menu's print (decision 270) and two PowerPoint jobs (207), with its settings.
    // In the document view the key prints the document, so the command shows no key there.
    ...(exportDeck
      ? [
          {
            id: "export-pdf",
            label: m.export_pdf(),
            ...(view === "document" ? {} : { hint: isApplePlatform() ? "⌘P" : "Ctrl+P" }),
            run: () => exportDeck("pdf"),
          },
          { id: "export-pptx", label: m.export_pptx(), run: () => exportDeck("pptx") },
        ]
      : []),
    ...(exportDeck && hasNotes
      ? [
          {
            id: "export-pptx-notes",
            label: m.export_pptx_notes(),
            run: () => exportDeck("pptx-notes"),
          },
        ]
      : []),
    ...(comments.command ? [comments.command] : []),
    ...(comments.selectionCommand ? [comments.selectionCommand] : []),
    ...(saved.count > 0
      ? [{ id: "delete-marks", label: m.marks_clear_command(), run: clearMarks.open }]
      : []),
    { id: "token", label: m.cmd_token(), run: () => inputs.setTokenOpen(true) },
    ...(oauthClientId ? [{ id: "sign-in", label: m.cmd_sign_in(), run: signIn }] : []),
    ...(remoteAvailable ? [{ id: "remote", label: m.cmd_remote(), run: openRemote }] : []),
    {
      id: "theme",
      label: m.theme_switch({ next: NEXT_THEME[theme] }),
      run: () => setTheme(NEXT_THEME[theme]),
    },
    frame === "fill"
      ? { id: "frame-card", label: m.cmd_present_card(), run: () => setPresentFrame("card") }
      : { id: "frame-fill", label: m.cmd_present_fill(), run: () => setPresentFrame("fill") },
    // The More menu's two switches of decision 183, here too so they work while presenting.
    agenda
      ? { id: "agenda-off", label: m.cmd_agenda_off(), run: () => setAgendaSlide(false) }
      : { id: "agenda-on", label: m.cmd_agenda_on(), run: () => setAgendaSlide(true) },
    sectionProgress
      ? { id: "progress-off", label: m.cmd_progress_off(), run: () => setSectionProgress(false) }
      : { id: "progress-on", label: m.cmd_progress_on(), run: () => setSectionProgress(true) },
    // Here too, so a presenter can switch it during the talk (decision 209).
    slideTone
      ? { id: "tone-off", label: m.cmd_tone_off(), run: () => setSlideTone(false) }
      : { id: "tone-on", label: m.cmd_tone_on(), run: () => setSlideTone(true) },
    // For a room whose lights go down during the talk (decision 273).
    darkSlides
      ? { id: "dark-off", label: m.cmd_dark_off(), run: () => setDarkSlides(false) }
      : { id: "dark-on", label: m.cmd_dark_on(), run: () => setDarkSlides(true) },
    slideFade
      ? { id: "fade-off", label: m.cmd_fade_off(), run: () => setSlideFade(false) }
      : { id: "fade-on", label: m.cmd_fade_on(), run: () => setSlideFade(true) },
    loop
      ? { id: "loop-off", label: m.cmd_loop_off(), run: () => setLoop(false) }
      : { id: "loop-on", label: m.cmd_loop_on(), run: () => setLoop(true) },
    // The times not in use (decision 251), so one can be set or dropped during the talk.
    ...(advance === null
      ? []
      : [{ id: "advance-off", label: m.cmd_advance_off(), run: () => setAdvance(null) }]),
    ...ADVANCE_CHOICES.filter((seconds) => seconds !== advance).map((seconds) => ({
      id: `advance-${seconds}`,
      label: m.cmd_advance_every({ seconds }),
      run: () => setAdvance(seconds),
    })),
    {
      id: "level-auto",
      label: m.level_command({ level: m.level_auto_resolved({ resolved }) }),
      run: () => setLevel("auto"),
    },
    ...LEVELS.map((l) => ({
      id: `level-${String(l.value)}`,
      label: m.level_command({ level: l.label }),
      run: () => setLevel(l.value),
    })),
    // The language switch (decision 56) offers the languages not in use, each named in itself.
    ...locales
      .filter((l) => l !== locale)
      .map((l: Locale) => ({
        id: `locale-${l}`,
        label: m.cmd_language({ language: localeName(l) }),
        run: () => chooseLocale(l),
      })),
    ...workspaceCommands(workspace),
  ];
}

/** The More menu's actions; on a phone it also takes the palette trigger and the theme. */
export function appMoreActions({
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
}: {
  phone: boolean;
  setPaletteOpen: (open: boolean) => void;
  inputs: { setTokenOpen: (open: boolean) => void };
  oauthClientId: string | undefined;
  signIn: () => void;
  remoteAvailable: boolean;
  openRemote: () => void;
  openPresenter: () => void;
  sectionPicker: Opener;
  comments: { moreAction: MoreAction | null };
  saved: { count: number };
  clearMarks: Opener;
  theme: ThemeChoice;
  setTheme: (t: ThemeChoice) => void;
  ThemeIcon: LucideIcon;
}): MoreAction[] {
  return [
    ...(phone
      ? [
          {
            id: "palette",
            label: m.cmd_palette(),
            Icon: Search,
            run: () => setPaletteOpen(true),
          },
        ]
      : []),
    { id: "token", label: m.cmd_token(), Icon: KeyRound, run: () => inputs.setTokenOpen(true) },
    ...(oauthClientId ? [{ id: "sign-in", label: m.cmd_sign_in(), Icon: LogIn, run: signIn }] : []),
    ...(remoteAvailable
      ? [{ id: "remote", label: m.cmd_remote(), Icon: Cast, run: openRemote }]
      : []),
    { id: "presenter", label: m.cmd_presenter(), Icon: MonitorPlay, run: openPresenter },
    { id: "sections", label: m.cmd_sections(), Icon: ListChecks, run: sectionPicker.open },
    ...(comments.moreAction ? [comments.moreAction] : []),
    ...(saved.count > 0
      ? [{ id: "delete-marks", label: m.marks_clear_command(), Icon: Trash, run: clearMarks.open }]
      : []),
    ...(phone
      ? [
          {
            id: "theme",
            label: m.theme_switch({ next: NEXT_THEME[theme] }),
            Icon: ThemeIcon,
            run: () => setTheme(NEXT_THEME[theme]),
          },
        ]
      : []),
  ];
}
