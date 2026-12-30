import type { Root } from "mdast";
import {
  autoSlideLevel,
  type HeadingDepth,
  type Section,
  sectionize,
  type SectionPlan,
} from "../sectioning/sectionize";

/**
 * A frame is one slide wide (`SLIDE_SIZE.width` in src/deck/pages.ts), so its
 * text has the size it has on a slide (decision 139). Kept apart from
 * pages.ts, which pulls in the sanitizer and DOM measuring code.
 */
export const FRAME_WIDTH = 1280;

/**
 * One slide's height: a short section's frame is never smaller than the
 * slide the deck makes of it, and an unmeasured frame still has a slide's
 * room on the map. A frame that holds only its heading has no minimum once
 * measured (decision 191).
 */
export const MIN_FRAME_HEIGHT = 720;

/** Space between frames of one group, in slide units (5% of a frame's width). */
export const FRAME_GAP = 64;

/**
 * Space between two groups in the one column: three frame gaps, so a section's
 * frames read as one group (decision 174).
 */
export const COLUMN_GAP = 192;

/** One section of the plan on the map, addressed by the section's id (rule 7). */
export interface MapFrame {
  id: string;
  title: string;
  /** The depth of the section's heading; `null` for leading content and thematic-break parts. */
  depth: HeadingDepth | null;
  /** The frame holds its heading and nothing else (`headingOnly`, decision 191). */
  headingOnly: boolean;
}

export interface FrameRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 0-based group: a section with its parts, in document order (`mapColumns`). */
  column: number;
  /** 0-based place in the group, top to bottom. */
  row: number;
}

export interface MapPlacement {
  /** Every frame's rectangle, in document order. */
  frames: FrameRect[];
  /** The box from (0, 0) around every frame; 0 by 0 when there is none. */
  bounds: { width: number; height: number };
}

/**
 * The map's plan (decisions 140 and 141): sections at the document's own
 * level L, and at L + 1 when a top-level heading sits there, whatever follows
 * it. Every heading above L is a section, text or none, and the deck's cover
 * stays. A document with no L gets the plan of `auto`. Every caller sections
 * the map through here.
 */
export function mapPlan(root: Root): SectionPlan {
  const level = autoSlideLevel(root);
  if (level === null) return sectionize(root, "auto");
  const levels: HeadingDepth[] = [level];
  const deeper = root.children.some((n) => n.type === "heading" && n.depth === level + 1);
  if (deeper) levels.push((level + 1) as HeadingDepth);
  return sectionize(root, levels, { cover: true, emptyTitles: true });
}

/**
 * Whether a map section is its heading alone (decision 191): a `##` whose
 * text all sits in `###` parts, or a heading above the column level with no
 * text (decision 141). Read from the plan, so a comment counts as a body.
 */
export function headingOnly(section: Pick<Section, "heading" | "nodes">): boolean {
  return section.heading !== null && section.nodes.length === 0;
}

/**
 * The map's groups (decisions 139 and 140): a section whose heading is at the
 * plan's first level or above opens a group, and every later section down to
 * the next such heading belongs to it. Sections before the first such heading
 * form the first group. `placeFrames` lays the groups out one after the other
 * in a single column (decision 174). Pass `mapPlan`'s plan.
 */
export function mapColumns(plan: SectionPlan): MapFrame[][] {
  const columns: MapFrame[][] = [];
  const level = plan.levels[0];
  for (const section of plan.sections) {
    const depth = section.heading?.depth ?? null;
    const frame: MapFrame = {
      id: section.id,
      title: section.title,
      depth,
      headingOnly: headingOnly(section),
    };
    const last = columns.at(-1);
    const opens = depth !== null && level !== undefined && depth <= level;
    if (last && !opens) last.push(frame);
    else columns.push([frame]);
  }
  return columns;
}

/**
 * A measured height in whole units, rounded up so nothing is cut (rule 3),
 * never below the minimum unless the frame holds only its heading (decision
 * 191); a missing, broken or negative one gets the minimum.
 */
function frameHeight(measured: number | undefined, bare: boolean): number {
  if (measured === undefined || !Number.isFinite(measured) || measured < 0) return MIN_FRAME_HEIGHT;
  return Math.max(bare ? 0 : MIN_FRAME_HEIGHT, Math.ceil(measured));
}

/** The largest stored coordinate, in map units (decision 158). */
export const MAX_PLACE = 2 ** 20;

/** Where a reader put a frame on the map: its top-left corner, in map units (decision 158). */
export interface Place {
  x: number;
  y: number;
}

/** A stored coordinate in whole units from 0 to `MAX_PLACE`; NaN counts as 0. */
function placeCoordinate(n: number): number {
  return Number.isNaN(n) ? 0 : Math.round(Math.min(MAX_PLACE, Math.max(0, n)));
}

/** A place as the map draws it and a record stores it: whole units from 0 to `MAX_PLACE`. */
export function clampPlace({ x, y }: Place): Place {
  return { x: placeCoordinate(x), y: placeCoordinate(y) };
}

/** Which way each arrow key moves a frame (decision 158). */
const NUDGES: Readonly<Record<string, Place>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

type Box = Pick<FrameRect, "x" | "y" | "width" | "height">;

/** Whether two boxes on the map cover each other. */
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where an arrow key moves frame `id` of the placed `frames` (decision 158,
 * Keys): one frame gap that way, within whole units from 0 to `MAX_PLACE`.
 * `placeFrames` would push a frame drawn over an earlier one straight down, so
 * the move goes past the earlier frames in its way, a gap beyond the last; with
 * no room there the frame keeps its place. Null for any other key.
 */
export function nudge(frames: readonly FrameRect[], id: string, key: string): Place | null {
  const way = Object.hasOwn(NUDGES, key) ? NUDGES[key] : undefined;
  const n = frames.findIndex((f) => f.id === id);
  const from = frames[n];
  if (!way || !from) return null;
  const earlier = frames.slice(0, n);
  let to = clampPlace({ x: from.x + way.x * FRAME_GAP, y: from.y + way.y * FRAME_GAP });
  for (;;) {
    const at = { ...from, ...to };
    const other = earlier.find((f) => overlap(f, at));
    if (!other) return to;
    const past = {
      x: way.x < 0 ? other.x - at.width - FRAME_GAP : other.x + other.width + FRAME_GAP,
      y: way.y < 0 ? other.y - at.height - FRAME_GAP : other.y + other.height + FRAME_GAP,
    };
    const next = { x: way.x === 0 ? to.x : past.x, y: way.y === 0 ? to.y : past.y };
    to = clampPlace(next);
    if (to.x !== next.x || to.y !== next.y) return { x: from.x, y: from.y };
  }
}

/**
 * Rectangles for the groups from the measured content heights, keyed by frame
 * id (decision 174): one column, every frame at x = 0, top to bottom in
 * document order, a frame that holds only its heading at its own height
 * (decision 191). `FRAME_GAP` separates the frames of a group, `COLUMN_GAP` the
 * last frame of a group from the first of the next. A frame's place depends
 * only on the frames before it in document order.
 *
 * A frame with a stored place starts there instead, and its slot in the
 * column stays empty (decision 158). A frame that overlaps an earlier one
 * moves straight down below it, plus `FRAME_GAP`, taking the earlier frames
 * from the top down, until it overlaps none. `places` is never changed, so a
 * frame pushed by a neighbour that grew comes back when it shrinks.
 */
export function placeFrames(
  columns: readonly (readonly (Pick<MapFrame, "id"> & Partial<Pick<MapFrame, "headingOnly">>)[])[],
  heights: ReadonlyMap<string, number>,
  places: ReadonlyMap<string, Place> = new Map(),
): MapPlacement {
  const frames: FrameRect[] = [];
  const bounds = { width: 0, height: 0 };
  // Placed frames by top edge, so one pass from the top resolves a frame's overlaps.
  const byTop: FrameRect[] = [];
  let tallest = 0;
  let slotBottom = 0;
  columns.forEach((column, c) => {
    column.forEach(({ id, headingOnly: bare = false }, row) => {
      const height = frameHeight(heights.get(id), bare);
      // Every frame's height counts in the column, so a moved frame leaves a hole.
      const slot = frames.length === 0 ? 0 : slotBottom + (row === 0 ? COLUMN_GAP : FRAME_GAP);
      slotBottom = slot + height;
      const stored = places.get(id);
      const place = stored ? clampPlace(stored) : null;
      const x = place ? place.x : 0;
      let y = place ? place.y : slot;
      // A frame whose top is a whole frame height above `y` ends above it: skip those.
      for (let i = firstBelow(byTop, y - tallest); i < byTop.length; i++) {
        const other = byTop[i]!;
        // Sorted by top: once one starts below this frame, so do the rest.
        if (other.y >= y + height) break;
        const across = other.x < x + FRAME_WIDTH && x < other.x + other.width;
        if (across && y < other.y + other.height) y = other.y + other.height + FRAME_GAP;
      }
      const rect = { id, x, y, width: FRAME_WIDTH, height, column: c, row };
      frames.push(rect);
      byTop.splice(firstBelow(byTop, y), 0, rect);
      tallest = Math.max(tallest, height);
      bounds.width = Math.max(bounds.width, x + FRAME_WIDTH);
      bounds.height = Math.max(bounds.height, y + height);
    });
  });
  return { frames, bounds };
}

/** The index of the first rect in `byTop` whose top lies below `y`. */
function firstBelow(byTop: readonly FrameRect[], y: number): number {
  let low = 0;
  let high = byTop.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (byTop[mid]!.y <= y) low = mid + 1;
    else high = mid;
  }
  return low;
}
