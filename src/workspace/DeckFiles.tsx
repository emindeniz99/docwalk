import { FileText, Layers } from "lucide-react";
import { Button } from "react-aria-components";
import type { FolderDeckSource } from "../inputs/types";
import { m } from "../paraglide/messages.js";
import { baseName } from "./names";
import "./workspace.css";

/** Under the title of a folder deck (decision 215), where a file says whether it is saved. */
export function DeckBanner({ deck }: { deck: FolderDeckSource }) {
  return (
    <p className="docwalk-source-banner">
      <Layers size={14} aria-hidden="true" />
      <span className="docwalk-source-label">{m.ws_deck_banner({ count: deck.files.length })}</span>
    </p>
  );
}

/**
 * The files of a folder deck, in the editor's place: the joined text is in no
 * file, so there is nothing to edit here, and a press opens the file itself.
 */
export function DeckFiles({
  deck,
  line,
  onOpen,
}: {
  deck: FolderDeckSource;
  /** The line of the joined text where the section on screen starts, if one shows. */
  line: number | undefined;
  onOpen: (path: string) => void;
}) {
  const shown = line === undefined ? -1 : deck.files.findLastIndex((f) => f.line <= line);
  return (
    <div className="docwalk-deck-files">
      <p>{m.ws_deck_note()}</p>
      <ol>
        {deck.files.map(({ path }, i) => (
          <li key={path}>
            <Button
              className="docwalk-deck-file"
              onPress={() => onOpen(path)}
              {...(i === shown ? { "aria-current": "true" as const } : {})}
            >
              <FileText size={15} aria-hidden="true" className="docwalk-files-icon" />
              <span className="docwalk-files-name">{baseName(path)}</span>
            </Button>
          </li>
        ))}
      </ol>
      {deck.leftOut.length > 0 && (
        <div className="docwalk-deck-left-out">
          <p>{m.ws_deck_left_out({ count: deck.leftOut.length })}</p>
          <ul>
            {deck.leftOut.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
