/**
 * The map's camera (decision 142): one transform on the frame layer, a
 * translation and a scale. Pure functions on plain numbers, so the unit tests
 * run without a DOM; the view composes them.
 *
 * The view hands over only what it measures: a pane's `clientWidth` and
 * `clientHeight` (0 by 0 while hidden, at most about 2^25 px), the map's box
 * from `placeFrames` (0 by 0 with no frames), and the finite numbers a
 * browser puts on wheel and pointer events. From those, every function
 * returns finite numbers. Two inputs may still be broken, and `zoomAt` reads
 * them: a pointer the view could not place (NaN) and the factor of Safari's
 * gesture.
 */

import {
  panDelta,
  type Point,
  type WheelDelta,
  wheelPixels,
  zoomDelta,
  zoomFactor,
} from "../deck/wheelGesture";
import type { FrameRect, MapPlacement } from "./layout";

/**
 * Where the map is drawn in the pane. `x` and `y` are where the map's origin
 * (0, 0) lands, in CSS pixels from the pane's top-left corner, and `scale` is
 * CSS pixels per map unit. A map point `m` is drawn at `m * scale + (x, y)`,
 * and the pane point `p` shows the map point `(p - (x, y)) / scale`. This is
 * the CSS transform `translate(x px, y px) scale(scale)` on a layer with
 * `transform-origin: 0 0`; `cameraTransform` writes it.
 */
export interface Camera {
  x: number;
  y: number;
  scale: number;
}

export interface Size {
  width: number;
  height: number;
}

/** The largest scale (decision 142). */
export const MAX_SCALE = 2;

/**
 * The smallest scale whatever the map's size. A map too big to fit above it
 * stops here, so dividing by the scale never overflows. The map is one column
 * (decision 174), so only its height gets there: about 1000 panes, some 1000
 * frames, and at this scale a frame is a pixel high.
 */
export const SCALE_FLOOR = 1e-3;

/**
 * CSS pixels kept between a fitted frame or map and the pane's edges, so a
 * frame's border is not flush with the pane and does not read as cut off
 * (rule 3). At most a quarter of the pane, so a tiny pane keeps half its
 * size for the content.
 */
export const FIT_MARGIN = 24;

/**
 * "At least a part of the map's box stays in the pane" (decision 142): on
 * each axis the map's box and the pane overlap by at least this many CSS
 * pixels, or by the whole map or the whole pane when either is shorter. A map
 * shorter than this on an axis therefore stays whole in the pane on that axis,
 * anywhere inside it.
 */
export const OVERLAP = 64;

export interface WheelInput extends WheelDelta {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  /** The pointer's position in the pane, in CSS pixels from its top-left corner. */
  x: number;
  y: number;
}

/** The margin on one axis of the pane. */
function margin(pane: number): number {
  return Math.min(FIT_MARGIN, pane / 4);
}

/** The CSS transform for a camera, translation first. */
export function cameraTransform({ x, y, scale }: Camera): string {
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

/**
 * The smallest scale: the one that fits the whole map, with `FIT_MARGIN`
 * around it, in the pane, but never above 1 (a small map is not blown up)
 * and never below `SCALE_FLOOR`. An axis with no pane or no map does not
 * limit; with neither axis limiting it is 1.
 */
export function minScale(bounds: Size, pane: Size): number {
  let fit = 1;
  if (pane.width > 0 && bounds.width > 0)
    fit = Math.min(fit, (pane.width - 2 * margin(pane.width)) / bounds.width);
  if (pane.height > 0 && bounds.height > 0)
    fit = Math.min(fit, (pane.height - 2 * margin(pane.height)) / bounds.height);
  return Math.max(SCALE_FLOOR, fit);
}

/** One axis of the overlap rule: the range of positions that keeps `OVERLAP` of the map in the pane. */
function clampAxis(pos: number, mapLength: number, pane: number, scale: number): number {
  const scaled = mapLength * scale;
  const overlap = Math.min(OVERLAP, scaled, pane);
  return Math.min(pane - overlap, Math.max(overlap - scaled, pos));
}

function clampScale(scale: number, min: number): number {
  return Math.min(MAX_SCALE, Math.max(min, scale));
}

/**
 * The camera inside its limits: the scale between `minScale` and `MAX_SCALE`,
 * then the position moved the least it must for the map's box and the pane
 * to overlap by `OVERLAP` on each axis. Clamping a clamped camera changes
 * nothing.
 */
export function clamp(camera: Camera, bounds: Size, pane: Size): Camera {
  const scale = clampScale(camera.scale, minScale(bounds, pane));
  return {
    x: clampAxis(camera.x, bounds.width, pane.width, scale),
    y: clampAxis(camera.y, bounds.height, pane.height, scale),
    scale,
  };
}

/**
 * The scale that fits a frame `frameWidth` map units wide to the pane's width
 * inside `FIT_MARGIN`, never above 1: the reading scale (decisions 142 and
 * 176). A pane with no width or a frame with no width gives 1.
 */
export function fitScale(frameWidth: number, pane: Size): number {
  const inner = pane.width - 2 * margin(pane.width);
  return pane.width > 0 && frameWidth > 0 ? Math.min(1, inner / frameWidth) : 1;
}

/**
 * The opening camera (decision 142): the frame at `fitScale`, its top
 * `FIT_MARGIN` below the pane's top and centred across. The result is clamped.
 */
export function fitFrame(
  rect: Pick<FrameRect, "x" | "y" | "width">,
  bounds: Size,
  pane: Size,
): Camera {
  const scale = fitScale(rect.width, pane);
  const camera = {
    x: (pane.width - rect.width * scale) / 2 - rect.x * scale,
    y: margin(pane.height) - rect.y * scale,
    scale,
  };
  return clamp(camera, bounds, pane);
}

/**
 * Where a reader's own pan or zoom leaves the camera: clamped, and, zoomed out
 * past the column's reading scale (decision 190's `0`), centred on each axis
 * the map fits, so it does not hang past an edge (decision 258). `clamp` alone
 * does not centre: a frame dropped or a height that settles leaves the camera
 * where it was (decisions 155 and 158).
 */
function settle(camera: Camera, bounds: Size, pane: Size): Camera {
  const c = clamp(camera, bounds, pane);
  if (c.scale >= fitScale(bounds.width, pane)) return c;
  const centred = (pos: number, mapLength: number, paneLength: number) => {
    const scaled = mapLength * c.scale;
    return scaled <= paneLength ? (paneLength - scaled) / 2 : pos;
  };
  return {
    x: centred(c.x, bounds.width, pane.width),
    y: centred(c.y, bounds.height, pane.height),
    scale: c.scale,
  };
}

/** The map moved by (dx, dy) CSS pixels, as far as a hand may move it (`settle`). */
export function pan(camera: Camera, dx: number, dy: number, bounds: Size, pane: Size): Camera {
  const c = clamp(camera, bounds, pane);
  return settle({ x: c.x + dx, y: c.y + dy, scale: c.scale }, bounds, pane);
}

/**
 * The scale multiplied by `factor` around the pane point `point`: the scale
 * is clamped first, and the map point under `point` stays under it unless
 * the overlap rule then moves the camera. A broken or non-positive factor
 * does not zoom: Safari's gesture hands its own `scale` over (MapView's
 * `onGesture`). A broken pointer coordinate reads as the pane's centre:
 * MapView's `local` gives NaN for an event without `clientX` or `clientY`.
 */
export function zoomAt(
  camera: Camera,
  factor: number,
  point: Point,
  bounds: Size,
  pane: Size,
): Camera {
  const c = clamp(camera, bounds, pane);
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const scale = clampScale(c.scale * f, minScale(bounds, pane));
  const k = scale / c.scale;
  const px = Number.isFinite(point.x) ? point.x : pane.width / 2;
  const py = Number.isFinite(point.y) ? point.y : pane.height / 2;
  return settle({ x: px - (px - c.x) * k, y: py - (py - c.y) * k, scale }, bounds, pane);
}

/**
 * One wheel event (decisions 127 and 142): without Ctrl/Cmd it pans against
 * the delta, as a page scrolls, and with Shift a vertical wheel pans
 * sideways; with Ctrl/Cmd, which is also how a trackpad pinch arrives, it
 * zooms around the pointer by `zoomFactor`.
 */
export function wheel(camera: Camera, input: WheelInput, bounds: Size, pane: Size): Camera {
  const pixels = wheelPixels(input, pane);
  if (input.ctrlKey || input.metaKey) {
    const factor = zoomFactor(zoomDelta(pixels));
    return zoomAt(camera, factor, { x: input.x, y: input.y }, bounds, pane);
  }
  const delta = panDelta(pixels, input.shiftKey);
  return pan(camera, -delta.x, -delta.y, bounds, pane);
}

/**
 * Two fingers from `startTouches` (with `startCamera`) to `touches`: the
 * scale follows the ratio of the fingers' distances and the map point under
 * the start midpoint sits under the current midpoint, then the result is
 * clamped. Fingers that started on one point only pan.
 */
export function pinch(
  startCamera: Camera,
  startTouches: readonly [Point, Point],
  touches: readonly [Point, Point],
  bounds: Size,
  pane: Size,
): Camera {
  const c = clamp(startCamera, bounds, pane);
  const [a0, b0] = startTouches;
  const [a1, b1] = touches;
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const ratio = d0 > 0 ? d1 / d0 : 1;
  const scale = clampScale(c.scale * ratio, minScale(bounds, pane));
  const k = scale / c.scale;
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  return settle({ x: m1.x - (m0.x - c.x) * k, y: m1.y - (m0.y - c.y) * k, scale }, bounds, pane);
}

/**
 * What the pane shows, in map units: the map point at the pane's top-left
 * corner and the pane's size over the scale. A pane not laid out gives a
 * rectangle of 0 by 0.
 */
export function visibleRect({ x, y, scale }: Camera, pane: Size): Size & Point {
  return {
    x: (0 - x) / scale,
    y: (0 - y) / scale,
    width: pane.width / scale,
    height: pane.height / scale,
  };
}

/**
 * The ids of the frames within one viewport of what the camera shows
 * (decision 142's lazy diagrams): every frame whose rectangle overlaps the
 * visible rectangle grown by its own size in every direction, in document
 * order. A pane not laid out shows nothing, so nothing is near.
 */
export function framesNear(
  placement: Pick<MapPlacement, "frames">,
  camera: Camera,
  pane: Size,
): string[] {
  const v = visibleRect(camera, pane);
  if (v.width <= 0 || v.height <= 0) return [];
  // Grown edge by edge, so the grown rectangle holds the visible one under rounding.
  const left = v.x - v.width;
  const right = v.x + v.width + v.width;
  const top = v.y - v.height;
  const bottom = v.y + v.height + v.height;
  return placement.frames
    .filter((f) => f.x < right && left < f.x + f.width && f.y < bottom && top < f.y + f.height)
    .map((f) => f.id);
}

/**
 * The frame a height change keeps in place (decision 155): `current` while any
 * of it is in the pane, otherwise the first frame in document order that is.
 * `frames` are the rectangles as they were before the change, seen by
 * `camera`. Null when no frame is in the pane or the pane has no area.
 */
export function anchorFrame(
  frames: readonly FrameRect[],
  camera: Camera,
  pane: Size,
  current: string | null,
): string | null {
  const v = visibleRect(camera, pane);
  if (v.width <= 0 || v.height <= 0) return null;
  const shown = (f: FrameRect) =>
    f.x < v.x + v.width && v.x < f.x + f.width && f.y < v.y + v.height && v.y < f.y + f.height;
  const kept = current === null ? undefined : frames.find((f) => f.id === current);
  if (kept && shown(kept)) return kept.id;
  return frames.find(shown)?.id ?? null;
}

/**
 * The camera moved so a frame whose top-left corner stood at `from` and now
 * stands at `to` keeps that corner's place on screen (decisions 155 and 158:
 * a stored layout can move it sideways too). The scale does not change.
 */
export function holdCorner({ x, y, scale }: Camera, from: Point, to: Point): Camera {
  return { x: x + (from.x - to.x) * scale, y: y + (from.y - to.y) * scale, scale };
}

/**
 * How far to move one axis so a span starting at `start` CSS px, `length`
 * long, lies inside the pane's margins; a span longer than that room puts
 * its start on the margin, so its start and as much of it as fits show.
 */
function intoView(start: number, length: number, pane: number): number {
  const m = margin(pane);
  const last = Math.max(m, pane - m - length);
  return Math.min(last, Math.max(m, start)) - start;
}

/**
 * The camera panned the least it must so `rect` lies inside the pane with
 * `FIT_MARGIN` around it (decision 158: a frame moved with the arrow keys
 * stays in view). A rect larger than the pane on an axis gets its top or
 * left edge on the margin. The scale stays; the result is clamped.
 */
export function keepInView(
  camera: Camera,
  rect: Pick<FrameRect, "x" | "y" | "width" | "height">,
  bounds: Size,
  pane: Size,
): Camera {
  const c = clamp(camera, bounds, pane);
  const dx = intoView(c.x + rect.x * c.scale, rect.width * c.scale, pane.width);
  const dy = intoView(c.y + rect.y * c.scale, rect.height * c.scale, pane.height);
  return clamp({ x: c.x + dx, y: c.y + dy, scale: c.scale }, bounds, pane);
}
