import {
  Check,
  Ellipsis,
  ImageOff,
  ListOrdered,
  Maximize,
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
  setKeepChromeVisible,
  setPresentFrame,
  setSectionProgress,
  setSlideTone,
  useAgendaSlide,
  useKeepChromeVisible,
  usePresentFrame,
  useSectionProgress,
  useSlideToneOn,
} from "./presentChrome";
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
const LOOP = "loop";

/** Secondary header actions in one React Aria menu, so the header fits a phone. */
export function MoreMenu({
  actions,
  loop,
  onLoopChange,
}: {
  actions: MoreAction[];
  /** Loop the deck (decision 241): the link's state, so the app holds it. */
  loop: boolean;
  onLoopChange: (on: boolean) => void;
}) {
  const loadRemoteImages = useLoadRemoteImages();
  const keepControls = useKeepChromeVisible();
  const fillScreen = usePresentFrame() === "fill";
  const stylusDraws = useStylusDraws();
  const agendaSlide = useAgendaSlide();
  const sectionProgress = useSectionProgress();
  const slideTone = useSlideToneOn();
  const editor = useStoredEditorChoice();
  const coarse = useMediaQuery(COARSE_POINTER);
  const locale = useLocale();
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
              progress mark, decision 209's tone, decision 241's loop), so their state is announced. */}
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
              if (on(LOOP) !== loop) onLoopChange(on(LOOP));
            }}
          >
            <MenuItem
              id={LOAD_REMOTE_IMAGES}
              textValue={m.more_remote_images()}
              className="docwalk-menu-item"
            >
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <ImageOff size={16} aria-hidden="true" />
                  )}
                  {m.more_remote_images()}
                </>
              )}
            </MenuItem>
            <MenuItem
              id={KEEP_CONTROLS}
              textValue={m.more_keep_controls()}
              className="docwalk-menu-item"
            >
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <PanelTopDashed size={16} aria-hidden="true" />
                  )}
                  {m.more_keep_controls()}
                </>
              )}
            </MenuItem>
            <MenuItem
              id={FILL_SCREEN}
              textValue={m.more_fill_screen()}
              className="docwalk-menu-item"
            >
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <Maximize size={16} aria-hidden="true" />
                  )}
                  {m.more_fill_screen()}
                </>
              )}
            </MenuItem>
            <MenuItem id={STYLUS_DRAWS} textValue={m.more_stylus()} className="docwalk-menu-item">
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <PenLine size={16} aria-hidden="true" />
                  )}
                  {m.more_stylus()}
                </>
              )}
            </MenuItem>
            {/* Decision 183: the agenda slide (off by default) and the section progress mark. */}
            <MenuItem id={AGENDA_SLIDE} textValue={m.more_agenda()} className="docwalk-menu-item">
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <ListOrdered size={16} aria-hidden="true" />
                  )}
                  {m.more_agenda()}
                </>
              )}
            </MenuItem>
            <MenuItem
              id={SECTION_PROGRESS}
              textValue={m.more_section_progress()}
              className="docwalk-menu-item"
            >
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <Signpost size={16} aria-hidden="true" />
                  )}
                  {m.more_section_progress()}
                </>
              )}
            </MenuItem>
            <MenuItem id={SLIDE_TONE} textValue={m.more_tone()} className="docwalk-menu-item">
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <Music size={16} aria-hidden="true" />
                  )}
                  {m.more_tone()}
                </>
              )}
            </MenuItem>
            <MenuItem id={LOOP} textValue={m.more_loop()} className="docwalk-menu-item">
              {({ isSelected }) => (
                <>
                  {isSelected ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <Repeat size={16} aria-hidden="true" />
                  )}
                  {m.more_loop()}
                </>
              )}
            </MenuItem>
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
