import { useCallback, useEffect, useState } from "react";
import type { MirrorFeed } from "../annotate/mirrorFeed";
import type { DeckController } from "../deck/controller";
import type { LoadedDocument } from "../inputs/types";
import type { Countdown } from "../presenter/pacing";
import type { LevelOption } from "../sectioning/sectionize";
import { JoinDialog } from "../remote/JoinDialog";
import { useRemoteHost } from "../remote/host";
import { m } from "../paraglide/messages.js";
import { agentWrites } from "../share/draft";
import { buildShareLink } from "../share/link";
import type { Notice } from "./useDocument";
import { useStageLaser } from "./useStageLaser";

interface RemotePresenterProps {
  controller: DeckController | null;
  doc: LoadedDocument | null;
  /** The deck's slide level, which followers must use to get the same slide addresses. */
  level: LevelOption;
  /** The laser, marks and diagram focus view to mirror to followers (decision 88). */
  mirror: MirrorFeed;
  /** The presenter window's countdown, which phone remotes show (decision 112); null or absent when there is none. */
  countdown?: Countdown | null;
  /** True while the presenter is in the map view, which follow screens show too (decision 150). */
  mapView?: boolean;
  /** The map's current frame id while it shows, null until the map has reported one (decision 153). */
  mapFrame?: string | null;
  /** The map's frame and its title as they are now, for a state built before the next render (host.ts). */
  mapNow: () => { frame: string | null; title: string | null };
  /** A remote's Next or Previous while the presenter is on the map; false when the map did not take it (decision 152). */
  onMapStep: (direction: 1 | -1) => boolean;
  /** A remote's goto reached this section while the presenter is on the map (decision 152). */
  onMapGoTo: (sectionId: string) => void;
  /** A remote's laser point while the presenter is on the map, or null when it goes off (256). */
  onMapLaser: (point: { x: number; y: number } | null) => void;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** Applies an agent's write the way an edit in the editor would (decision 59). */
  edit: (markdown: string) => void;
  setNotice: (notice: Notice | null) => void;
}

/**
 * The presenter's side of remote control (decision 8), loaded and mounted
 * only after the presenter turns it on, and only when the Worker offers
 * "remote": the room, the join dialog and the laser on the stage. Mounted
 * once, in the main view; a duplicated tab gets a room of its own (host.ts),
 * so a room never gets a second presenter.
 *
 * An agent's write (decision 59) becomes an ordinary edit, and a notice says
 * which agent made it; a write refused because agent edits are off says how
 * to allow them.
 */
export function RemotePresenter({
  controller,
  doc,
  level,
  mirror,
  countdown = null,
  mapView = false,
  mapFrame = null,
  mapNow,
  onMapStep,
  onMapGoTo,
  onMapLaser,
  isOpen,
  onOpenChange,
  edit,
  setNotice,
}: RemotePresenterProps) {
  // Undefined until the first link is built, so followers wait instead of
  // being told the document is too long to send.
  const [docLink, setDocLink] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    // Debounced: typing while presenting must not re-encode the document on every key.
    const timer = setTimeout(() => {
      void buildShareLink({ source: doc.source, markdown: doc.markdown, base: location.href })
        .then((r) => (r.ok ? r.link.url : null))
        .catch(() => null)
        .then((url) => {
          if (!cancelled) setDocLink(url);
        });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [doc]);

  const onAgentEdit = useCallback(
    (markdown: string, name: string) => {
      // First, so the draft warning an edit can raise replaces it: that one asks for a decision.
      setNotice({ message: m.agent_changed({ name }), tone: "info" });
      // The drafts tell an agent's rewrite from a person's paste (decision 276).
      agentWrites(markdown);
      edit(markdown);
    },
    [edit, setNotice],
  );
  // The text of a folder deck is in no file, so nothing may write it (decision 215).
  const readOnly = doc?.source.kind === "folder-deck";
  const onAgentEditRefused = useCallback(
    (name: string) =>
      setNotice(
        readOnly
          ? { message: m.agent_refused_deck({ name }), tone: "info" }
          : {
              message: m.agent_refused({ name }),
              tone: "info",
              action: { label: m.remote_control(), run: () => onOpenChange(true) },
            },
      ),
    [setNotice, onOpenChange, readOnly],
  );

  const remote = useRemoteHost({
    controller,
    docLink,
    level,
    enabled: true,
    markdown: doc?.markdown ?? null,
    readOnly,
    onAgentEdit,
    onAgentEditRefused,
    mirror,
    countdown,
    mapView,
    mapFrame,
    mapNow,
    onMapStep,
    onMapGoTo,
  });
  useStageLaser(controller, remote.laser);
  // The map hides the deck's stage, so the phone's laser is drawn on the map too (decision 256).
  useEffect(() => {
    if (mapView) onMapLaser(remote.laser);
  }, [mapView, remote.laser, onMapLaser]);
  return <JoinDialog isOpen={isOpen} onOpenChange={onOpenChange} host={remote} />;
}
