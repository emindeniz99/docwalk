import {
  Blend,
  Ellipsis,
  ImageOff,
  ListOrdered,
  Maximize,
  MoonStar,
  Music,
  PanelTopDashed,
  PenLine,
  Repeat,
  Signpost,
  type LucideIcon,
} from "lucide-react";
import {
  Header,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  Separator,
} from "react-aria-components";
import { COARSE_POINTER, setEditorChoice, useStoredEditorChoice } from "../editor/choice";
import { chooseLocale, localeName, locales, useLocale } from "../i18n/locale";
import { setStylusDraws, useStylusDraws } from "../annotate/stylus";
import { m } from "../paraglide/messages.js";
import { setLoadRemoteImages, useLoadRemoteImages } from "../render/remoteImages";
import { IconButton } from "./IconButton";
import {
  setAgendaSlide,
  setDarkSlides,
  setKeepChromeVisible,
  setPresentFrame,
  setSectionProgress,
  setSlideFade,
  setSlideTone,
  useAgendaSlide,
  useDarkSlides,
  useKeepChromeVisible,
  usePresentFrame,
  useSectionProgress,
  useSlideFadeOn,
  useSlideToneOn,
} from "./presentChrome";
import { ADVANCE_CHOICES } from "./useAutoAdvance";
import { useMediaQuery } from "./useMediaQuery";

export interface MoreAction {
  id: string;
  label: string;
  Icon: LucideIcon;
  run: () => void;
}

const LOAD_REMOTE_IMAGES = "load-remote-images";
const KEEP_CONTROLS = "keep-present-controls";
const FILL_SCREEN = "present-fill-screen";
const STYLUS_DRAWS = "stylus-draws";
const AGENDA_SLIDE = "agenda-slide";
const SECTION_PROGRESS = "section-progress";
const SLIDE_TONE = "slide-tone";
const DARK_SLIDES = "dark-slides";
const SLIDE_FADE = "slide-fade";
const LOOP = "loop";
const ADVANCE_OFF = "advance-off";

/** Secondary header actions in one React Aria menu, so the header fits a phone. */
export function MoreMenu({
  actions,
  loop,
  onLoopChange,
  advance,
  onAdvanceChange,
}: {
  actions: MoreAction[];
  /** Loop the deck (decision 241): the link's state, so the app holds it. */
  loop: boolean;
  onLoopChange: (on: boolean) => void;
  /** Seconds per slide (decision 251), or null; the link's state too. */
  advance: number | null;
  onAdvanceChange: (seconds: number | null) => void;
}) {
  const loadRemoteImages = useLoadRemoteImages();
  const keepControls = useKeepChromeVisible();
  const fillScreen = usePresentFrame() === "fill";
  const stylusDraws = useStylusDraws();
  const agendaSlide = useAgendaSlide();
  const sectionProgress = useSectionProgress();
  const slideTone = useSlideToneOn();
  const darkSlides = useDarkSlides();
  const slideFade = useSlideFadeOn();
  const editor = useStoredEditorChoice();
  const coarse = useMediaQuery(COARSE_POINTER);
  const locale = useLocale();
  // A link may carry a time of its own, shown with the rest so that one is always checked.
  const times = [...new Set([...ADVANCE_CHOICES, ...(advance === null ? [] : [advance])])].toSorted(
    (a, b) => a - b,
  );
  return (
    <MenuTrigger>
      <IconButton label={m.more_actions()}>
        <Ellipsis size={18} aria-hidden="true" />
      </IconButton>
      <Popover className="docwalk-popover" placement="bottom end">
        <Menu
          aria-label={m.more_actions()}
          className="docwalk-menu docwalk-more-menu"
          onAction={(key) => actions.find((a) => a.id === key)?.run()}
        >
          <MenuSection items={actions}>
            {({ id, label, Icon }) => (
              <MenuItem id={id} textValue={label} className="docwalk-menu-item">
                <Icon size={16} aria-hidden="true" />
                {label}
              </MenuItem>
            )}
          </MenuSection>
          {/* Checkbox items (decision 33's "always load" setting, decision 75's
              presenting controls, decision 77's frame, decision 183's agenda and
              progress mark, decision 209's tone, decision 241's loop, decision 273's dark
              slides, decision 274's fade), so their state is announced. */}
          <MenuSection
            selectionMode="multiple"
            selectedKeys={[
              ...(loadRemoteImages ? [LOAD_REMOTE_IMAGES] : []),
              ...(keepControls ? [KEEP_CONTROLS] : []),
              ...(fillScreen ? [FILL_SCREEN] : []),
              ...(stylusDraws ? [STYLUS_DRAWS] : []),
              ...(agendaSlide ? [AGENDA_SLIDE] : []),
              ...(sectionProgress ? [SECTION_PROGRESS] : []),
              ...(slideTone ? [SLIDE_TONE] : []),
              ...(darkSlides ? [DARK_SLIDES] : []),
              ...(slideFade ? [SLIDE_FADE] : []),
              ...(loop ? [LOOP] : []),
            ]}
            onSelectionChange={(keys) => {
              const on = (key: string) => keys === "all" || keys.has(key);
              if (on(LOAD_REMOTE_IMAGES) !== loadRemoteImages)
                setLoadRemoteImages(on(LOAD_REMOTE_IMAGES));
              if (on(KEEP_CONTROLS) !== keepControls) setKeepChromeVisible(on(KEEP_CONTROLS));
              if (on(FILL_SCREEN) !== fillScreen)
                setPresentFrame(on(FILL_SCREEN) ? "fill" : "card");
              if (on(STYLUS_DRAWS) !== stylusDraws) setStylusDraws(on(STYLUS_DRAWS));
              if (on(AGENDA_SLIDE) !== agendaSlide) setAgendaSlide(on(AGENDA_SLIDE));
              if (on(SECTION_PROGRESS) !== sectionProgress)
                setSectionProgress(on(SECTION_PROGRESS));
              if (on(SLIDE_TONE) !== slideTone) setSlideTone(on(SLIDE_TONE));
              if (on(DARK_SLIDES) !== darkSlides) setDarkSlides(on(DARK_SLIDES));
              if (on(SLIDE_FADE) !== slideFade) setSlideFade(on(SLIDE_FADE));
              if (on(LOOP) !== loop) onLoopChange(on(LOOP));
            }}
          >
            <MenuItem
              id={LOAD_REMOTE_IMAGES}
              textValue={m.more_remote_images()}
              className="docwalk-menu-item"
            >
              <ImageOff size={16} aria-hidden="true" />
              {m.more_remote_images()}
            </MenuItem>
            <MenuItem
              id={KEEP_CONTROLS}
              textValue={m.more_keep_controls()}
              className="docwalk-menu-item"
            >
              <PanelTopDashed size={16} aria-hidden="true" />
              {m.more_keep_controls()}
            </MenuItem>
            <MenuItem
              id={FILL_SCREEN}
              textValue={m.more_fill_screen()}
              className="docwalk-menu-item"
            >
              <Maximize size={16} aria-hidden="true" />
              {m.more_fill_screen()}
            </MenuItem>
            <MenuItem id={STYLUS_DRAWS} textValue={m.more_stylus()} className="docwalk-menu-item">
              <PenLine size={16} aria-hidden="true" />
              {m.more_stylus()}
            </MenuItem>
            {/* Decision 183: the agenda slide (off by default) and the section progress mark. */}
            <MenuItem id={AGENDA_SLIDE} textValue={m.more_agenda()} className="docwalk-menu-item">
              <ListOrdered size={16} aria-hidden="true" />
              {m.more_agenda()}
            </MenuItem>
            <MenuItem
              id={SECTION_PROGRESS}
              textValue={m.more_section_progress()}
              className="docwalk-menu-item"
            >
              <Signpost size={16} aria-hidden="true" />
              {m.more_section_progress()}
            </MenuItem>
            <MenuItem id={SLIDE_TONE} textValue={m.more_tone()} className="docwalk-menu-item">
              <Music size={16} aria-hidden="true" />
              {m.more_tone()}
            </MenuItem>
            <MenuItem id={DARK_SLIDES} textValue={m.more_dark()} className="docwalk-menu-item">
              <MoonStar size={16} aria-hidden="true" />
              {m.more_dark()}
            </MenuItem>
            <MenuItem id={SLIDE_FADE} textValue={m.more_fade()} className="docwalk-menu-item">
              <Blend size={16} aria-hidden="true" />
              {m.more_fade()}
            </MenuItem>
            <MenuItem id={LOOP} textValue={m.more_loop()} className="docwalk-menu-item">
              <Repeat size={16} aria-hidden="true" />
              {m.more_loop()}
            </MenuItem>
          </MenuSection>
          {/* Radio items (decision 251), so the time in use is announced. */}
          <Separator className="docwalk-menu-separator" />
          <MenuSection
            aria-label={m.more_advance()}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[advance ?? ADVANCE_OFF]}
            onSelectionChange={(keys) => {
              const [key] = keys === "all" ? [] : [...keys];
              if (key !== undefined) onAdvanceChange(typeof key === "number" ? key : null);
            }}
          >
            <Header className="docwalk-menu-header">{m.more_advance()}</Header>
            <MenuItem
              id={ADVANCE_OFF}
              textValue={m.more_advance_off()}
              className="docwalk-menu-item docwalk-menu-item-inset"
            >
              {m.more_advance_off()}
            </MenuItem>
            {times.map((seconds) => (
              <MenuItem
                key={seconds}
                id={seconds}
                textValue={m.more_advance_every({ seconds })}
                className="docwalk-menu-item docwalk-menu-item-inset"
              >
                {m.more_advance_every({ seconds })}
              </MenuItem>
            ))}
          </MenuSection>
          {/* Radio items (decision 53), so the current editor is announced; touch
              screens keep CodeMirror and never see the choice. */}
          {!coarse && <Separator className="docwalk-menu-separator" />}
          {!coarse && (
            <MenuSection
              aria-label={m.more_editor()}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[editor]}
              onSelectionChange={(keys) => {
                const [key] = keys === "all" ? [] : [...keys];
                if (key === "codemirror" || key === "monaco") setEditorChoice(key);
              }}
            >
              <Header className="docwalk-menu-header">{m.more_editor()}</Header>
              <MenuItem
                id="codemirror"
                textValue="CodeMirror"
                className="docwalk-menu-item docwalk-menu-item-inset"
              >
                CodeMirror
              </MenuItem>
              <MenuItem
                id="monaco"
                textValue="Monaco"
                className="docwalk-menu-item docwalk-menu-item-inset"
              >
                Monaco
              </MenuItem>
            </MenuSection>
          )}
          {/* Radio items (decision 56): the language in use is announced, and a
              switch keeps the draft and the slide (decision 30). */}
          <Separator className="docwalk-menu-separator" />
          <MenuSection
            aria-label={m.more_language()}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[locale]}
            onSelectionChange={(keys) => {
              const [key] = keys === "all" ? [] : [...keys];
              const next = locales.find((l) => l === key);
              if (next) chooseLocale(next);
            }}
          >
            <Header className="docwalk-menu-header">{m.more_language()}</Header>
            {locales.map((l) => (
              <MenuItem
                key={l}
                id={l}
                textValue={localeName(l)}
                lang={l}
                className="docwalk-menu-item docwalk-menu-item-inset"
              >
                {localeName(l)}
              </MenuItem>
            ))}
          </MenuSection>
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
