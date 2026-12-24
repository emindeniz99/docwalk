import { useCallback, useEffect, useRef, useState } from "react";
import type { MirrorFeed } from "../annotate/mirrorFeed";
import type { AgentComments } from "../comments/forAgents";
import type { DeckController } from "../deck/controller";
import type { LoadedDocument } from "../inputs/types";
import type { Countdown } from "../presenter/pacing";
import type { LevelOption } from "../sectioning/sectionize";
import { JoinDialog } from "../remote/JoinDialog";
import { useRemoteHost } from "../remote/host";
import { useAgentPoint } from "../remote/useAgentPoint";
import { m } from "../paraglide/messages.js";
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
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** Applies an agent's write the way an edit in the editor would (decision 59). */
  edit: (markdown: string) => void;
  /** The document's comments, for the agents the presenter allows (decision 212). */
  agentComments: AgentComments;
  /** Told how many agents ask for the comments and how many can read them, for the status bar. */
  onAgents: (now: AgentCounts) => void;
  /** True while slides or the map are presented: no text a sender chose shows then (decision 212). */
  presenting: boolean;
  setNotice: (notice: Notice | null) => void;
}

export interface AgentCounts {
  asking: number;
  reading: number;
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
 * to allow them. An agent that asks for the comments (decision 212) is named
 * in a notice that leads to the question in the dialog. What an agent points
 * at is boxed on the slide and said once in a polite status.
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
  isOpen,
  onOpenChange,
  edit,
  agentComments,
  onAgents,
  presenting,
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
      setNotice({ message: m.agent_changed({ name }), tone: "info", offStage: true });
      edit(markdown);
    },
    [edit, setNotice],
  );
  // The text of a folder deck is in no file, so nothing may write it (decision 215).
  const readOnly = doc?.source.kind === "folder-deck";
  const onAgentEditRefused = useCallback(
    (name: string) =>
      setNotice({
        tone: "info",
        offStage: true,
        ...(readOnly
          ? { message: m.agent_refused_deck({ name }) }
          : {
              message: m.agent_refused({ name }),
              action: { label: m.remote_control(), run: () => onOpenChange(true) },
            }),
      }),
    [setNotice, onOpenChange, readOnly],
  );

  const { point, said } = useAgentPoint({ controller, index: agentComments.index, mirror });

  const remote = useRemoteHost({
    controller,
    docLink,
    level,
    enabled: true,
    markdown: doc?.markdown ?? null,
    readOnly,
    onAgentEdit,
    onAgentEditRefused,
    agentComments,
    onAgentPoint: point,
    mirror,
    countdown,
    mapView,
    mapFrame,
    mapNow,
    onMapStep,
    onMapGoTo,
  });
  useStageLaser(controller, remote.laser);

  const { consents } = remote;
  const asking = consents.filter((c) => c.state === "waiting").length;
  const reading = consents.filter((c) => c.state === "allowed").length;
  useEffect(() => {
    onAgents({ asking, reading });
    return () => onAgents({ asking: 0, reading: 0 });
  }, [asking, reading, onAgents]);
  // Said once per question; during a talk it waits for the end, and the dialog shows it to nobody else.
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const fresh = consents.filter((c) => c.state === "waiting" && !announced.current.has(c.id));
    const last = fresh.at(-1);
    if (presenting || !last) return;
    for (const c of fresh) announced.current.add(c.id);
    if (isOpen) return;
    setNotice({
      message: m.agent_asks({ name: last.name }),
      tone: "info",
      offStage: true,
      action: {
        label: m.agent_asks_answer(),
        run: () => {
          setNotice(null);
          onOpenChange(true);
        },
      },
    });
  }, [consents, presenting, isOpen, setNotice, onOpenChange]);
  return (
    <>
      <JoinDialog
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        host={remote}
        presenting={presenting}
      />
      {/* Mounted while the room is, so what an agent points at is announced (WCAG 4.1.3). */}
      <p role="status" className="docwalk-board-status" data-testid="agent-points">
        {said}
      </p>
    </>
  );
}
