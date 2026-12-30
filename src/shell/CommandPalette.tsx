import { useMemo, useState, type KeyboardEvent } from "react";
import {
  Autocomplete,
  Dialog,
  Input,
  Menu,
  MenuItem,
  MenuSection,
  Header,
  Modal,
  ModalOverlay,
  SearchField,
  useLocale,
} from "react-aria-components";
import type { SlideInfo } from "../deck/controller";
import { m } from "../paraglide/messages.js";
import { AGENDA_ID } from "../sectioning/agenda";
import { searchText, titleMatches } from "./slideSearch";

export interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface CommandPaletteProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  slides: SlideInfo[];
  commands: Command[];
  onGoTo: (address: string) => void;
}

/**
 * ⌘K / Ctrl+K: jump to any slide by title or by what it says, or run any
 * command (decision 81).
 */
export function CommandPalette({
  isOpen,
  onOpenChange,
  slides,
  commands,
  onGoTo,
}: CommandPaletteProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="docwalk-palette-overlay"
    >
      <Modal className="docwalk-palette">
        <Dialog aria-label={m.palette_label()} className="docwalk-palette-dialog">
          <PaletteBody
            onOpenChange={onOpenChange}
            slides={slides}
            commands={commands}
            onGoTo={onGoTo}
          />
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/** Keys of text hits start with this; the filter leaves them alone (they are matched already). */
const TEXT_KEY = "text:";

const slideLabel = (s: SlideInfo) => (s.page > 1 ? `${s.title} · ${s.page}` : s.title);

/** `slideLabel` on the screen: the name in its own direction, the page after it (decision 266). */
const shownLabel = (s: SlideInfo) => (
  <span>
    <bdi>{s.title}</bdi>
    {s.page > 1 && ` · ${s.page}`}
  </span>
);

/** Mounted with the dialog, so the query starts empty each time the palette opens. */
function PaletteBody({
  onOpenChange,
  slides,
  commands,
  onGoTo,
}: Omit<CommandPaletteProps, "isOpen">) {
  const { locale } = useLocale();
  const [query, setQuery] = useState("");
  const slideItems = slides.map((s) => ({
    id: `slide:${s.address}`,
    label: slideLabel(s),
    shown: shownLabel(s),
    hint: `${s.index + 1}`,
    run: () => onGoTo(s.address),
  }));
  const slideById = useMemo(() => new Map(slides.map((s) => [`slide:${s.address}`, s])), [slides]);
  // Slides whose title matches are in the Slides list already; the rest are
  // searched by their text. Each slide's title and text are folded once per
  // deck, and a keystroke runs `indexOf` over them (decisions 116 and 123).
  // The agenda's text is the section titles, so it is never searched: a title
  // query would list it beside the section it names (decision 188).
  const text = useMemo(
    () =>
      searchText(
        slides,
        query,
        locale,
        (s) => s.sectionId === AGENDA_ID || titleMatches(slideLabel(s), query, locale, s),
      ),
    [slides, query, locale],
  );

  const run = (key: React.Key) => {
    const id = String(key);
    const hit = id.startsWith(TEXT_KEY)
      ? text.hits.find((h) => `${TEXT_KEY}${h.slide.address}` === id)
      : undefined;
    const item = hit
      ? { run: () => onGoTo(hit.slide.address) }
      : [...commands, ...slideItems].find((c) => c.id === id);
    onOpenChange(false);
    item?.run();
  };

  // React Aria hands Enter to the element of the marked item, which it remembers by its id. An
  // item that was marked before the query (the mouse rests on it) and stays first is drawn anew
  // under another id, and Enter then lands on the list itself, which does nothing with it.
  const onListKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.target as Element).matches('[role="menu"]')) return;
    const marked = event.currentTarget.querySelector<HTMLElement>("[data-focused][data-key]");
    if (marked?.dataset["key"]) run(marked.dataset["key"]);
  };

  return (
    <div onKeyDown={onListKey}>
      <Autocomplete
        filter={(textValue, input, node) =>
          String(node.key).startsWith(TEXT_KEY) ||
          titleMatches(textValue, input, locale, slideById.get(String(node.key)))
        }
        inputValue={query}
        onInputChange={setQuery}
      >
        <SearchField aria-label={m.palette_search()} autoFocus className="docwalk-palette-search">
          <Input placeholder={m.palette_placeholder()} />
        </SearchField>
        <Menu
          onAction={run}
          className="docwalk-palette-menu"
          renderEmptyState={() => <p className="docwalk-palette-empty">{m.palette_empty()}</p>}
        >
          <MenuSection className="docwalk-palette-section">
            <Header className="docwalk-overline">{m.palette_commands()}</Header>
            {commands.map((c) => (
              <MenuItem key={c.id} id={c.id} textValue={c.label} className="docwalk-palette-item">
                <span>{c.label}</span>
                {c.hint && <kbd>{c.hint}</kbd>}
              </MenuItem>
            ))}
          </MenuSection>
          <MenuSection className="docwalk-palette-section">
            <Header className="docwalk-overline">{m.palette_slides()}</Header>
            {slideItems.map((s) => (
              <MenuItem key={s.id} id={s.id} textValue={s.label} className="docwalk-palette-item">
                {s.shown}
                <span className="docwalk-palette-hint">{s.hint}</span>
              </MenuItem>
            ))}
          </MenuSection>
          {text.hits.length > 0 && (
            <MenuSection className="docwalk-palette-section">
              <Header className="docwalk-overline">{m.palette_text()}</Header>
              {text.hits.map(({ slide: s, snippet }) => (
                <MenuItem
                  key={s.address}
                  id={`${TEXT_KEY}${s.address}`}
                  textValue={slideLabel(s)}
                  className="docwalk-palette-item docwalk-palette-text-item"
                >
                  {shownLabel(s)}
                  <span className="docwalk-palette-hint">{s.index + 1}</span>
                  {/* Page text goes in as text nodes only: it is never read as HTML (rule 5). */}
                  <span className="docwalk-palette-snippet" dir="auto">
                    {snippet.before}
                    <mark>{snippet.match}</mark>
                    {snippet.after}
                  </span>
                </MenuItem>
              ))}
            </MenuSection>
          )}
        </Menu>
      </Autocomplete>
      {text.total > text.hits.length && (
        <p className="docwalk-palette-more">
          {m.palette_more({ count: text.total - text.hits.length })}
        </p>
      )}
    </div>
  );
}
