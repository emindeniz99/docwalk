import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { MirrorFeed } from "../annotate/mirrorFeed";
import { MirrorStore } from "../annotate/mirrorStore";
import { pointStroke } from "../annotate/mirrorTypes";
import { attachMirror } from "../annotate/mirrorView";
import type { AnchorIndex } from "../comments/anchors";
import type { DeckController } from "../deck/controller";
import { pointTarget, type PlaceKind } from "../deck/pointTarget";
import { m } from "../paraglide/messages.js";
import type { PointRefusal } from "./agent";
import type { AgentPlace } from "./types";

/** How long the box an agent points with stays on the slide. */
export const POINT_MS = 5000;

const SAY: Record<PlaceKind, (name: string, label: string, line: number) => string> = {
  heading: (name, label) => m.agent_points_heading({ name, label }),
  node: (name, label) => m.agent_points_node({ name, label }),
  diagram: (name) => m.agent_points_diagram({ name }),
  code: (name) => m.agent_points_code({ name }),
  line: (name, _label, line) => m.agent_points_line({ name, line }),
};

/**
 * Boxes the place an agent points at (decision 212), on the presenter's
 * slide and, through the mirror, on every follower's and the presenter
 * window's. The presenter's box is drawn by the same view that draws a
 * follower's. It moves nothing and takes no focus or pointer; it goes after
 * `POINT_MS`, with a change of slide and with a rebuilt deck. `said` is the
 * text for a polite status, once per point.
 */
export function useAgentPoint({
  controller,
  index,
  mirror,
}: {
  controller: DeckController | null;
  index: AnchorIndex;
  mirror: MirrorFeed;
}): { point: (place: AgentPlace, name: string) => PointRefusal | null; said: string } {
  const [said, setSaid] = useState("");
  const clear = useRef<(() => void) | null>(null);

  // The box belongs to one deck: a rebuild moves what it was around. In the commit that brings
  // the new deck: an effect that ran later would take a box already drawn on it.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  useLayoutEffect(() => () => clear.current?.(), [controller, mirror]);

  const point = useCallback(
    (place: AgentPlace, name: string): PointRefusal | null => {
      const slide = controller?.current();
      if (!controller || !slide) return { error: "not-shown" };
      const stage = controller.stage();
      const target = pointTarget(stage, index, place);
      if (!target) return { error: "no-place" };
      // The map and the document view hide the deck, and a hidden element has no box.
      if (mirror.covered || stage.getClientRects().length === 0) return { error: "not-shown" };
      if (target.address !== slide.address) return { error: "elsewhere", at: target.address };
      const corners = target.corners();
      if (!corners) return { error: "not-shown" };

      clear.current?.();
      const store = new MirrorStore();
      store.apply(pointStroke(slide.address, corners));
      const view = attachMirror(stage, store, () => controller.current()?.address ?? null);
      mirror.point(slide.address, corners);
      setSaid(SAY[target.kind](name, target.label, place.line ?? 1));
      const off = () => {
        if (clear.current !== off) return;
        clear.current = null;
        clearTimeout(timer);
        stop();
        view.destroy();
        mirror.pointOff();
        setSaid("");
      };
      clear.current = off;
      const timer = setTimeout(off, POINT_MS);
      const stop = controller.onChange((now) => {
        if (now.address !== slide.address) off();
      });
      return null;
    },
    [controller, index, mirror],
  );
  return { point, said };
}
