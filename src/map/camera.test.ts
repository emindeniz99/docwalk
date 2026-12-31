import { fc, test as fcTest } from "@fast-check/vitest";
import { describe, expect, test } from "vitest";
import {
  anchorFrame,
  type Camera,
  cameraTransform,
  clamp,
  FIT_MARGIN,
  fitFrame,
  fitScale,
  framesNear,
  holdCorner,
  keepInView,
  MAX_SCALE,
  minScale,
  OVERLAP,
  pan,
  pinch,
  SCALE_FLOOR,
  type Size,
  visibleRect,
  wheel,
  type WheelInput,
  zoomAt,
} from "./camera";
import { FRAME_WIDTH, type FrameRect, type MapPlacement, placeFrames } from "./layout";

/**
 * The map's camera (decision 142): one translation and one scale on the
 * frame layer, kept between the scale that fits the whole map and 2, and
 * never further from the map than a strip of it in the pane. Every function
 * is pure, so these run without a DOM.
 */

const PANE: Size = { width: 1000, height: 800 };
const BIG: Size = { width: 8000, height: 6000 };
const BAD = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

/** A matcher for a camera equal to `expected` up to rounding. */
const near = (expected: Camera) => ({
  x: expect.closeTo(expected.x, 9),
  y: expect.closeTo(expected.y, 9),
  scale: expect.closeTo(expected.scale, 12),
});

/** Every field finite and the scale positive: a camera the view can draw and divide by. */
const isFiniteCamera = (c: Camera) =>
  Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.scale) && c.scale > 0;

/** The map point shown at a pane point: the inverse of `translate(x, y) scale(s)`. */
const mapPoint = (c: Camera, p: { x: number; y: number }) => ({
  x: (p.x - c.x) / c.scale,
  y: (p.y - c.y) / c.scale,
});

const wheelInput = (over: Partial<WheelInput>): WheelInput => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  x: 500,
  y: 400,
  ...over,
});

// A camera in the middle of a big map, far from every limit.
const MIDDLE: Camera = { x: -2000, y: -1500, scale: 0.5 };

describe("cameraTransform", () => {
  test("the translation comes before the scale, so a map point m lands at m * scale + (x, y)", () => {
    // CSS applies the rightmost function first: scale, then translate. With
    // transform-origin 0 0 a map point m is drawn at m * scale + (x, y).
    expect(cameraTransform({ x: 12.5, y: -40, scale: 0.75 })).toBe(
      "translate(12.5px, -40px) scale(0.75)",
    );
  });
});

describe("minScale", () => {
  test("a big map fits in the pane with a margin on its tightest axis", () => {
    const expected = Math.min(
      (PANE.width - 2 * FIT_MARGIN) / BIG.width,
      (PANE.height - 2 * FIT_MARGIN) / BIG.height,
    );
    expect(minScale(BIG, PANE)).toBeCloseTo(expected, 12);
  });

  test("a map smaller than the pane is not forced to zoom in: the minimum is never above 1", () => {
    // The opening view is never above scale 1 (row 142), so the minimum cannot be either.
    expect(minScale({ width: 300, height: 200 }, PANE)).toBe(1);
  });

  test("the minimum never exceeds the maximum", () => {
    expect(MAX_SCALE).toBe(2);
    expect(minScale({ width: 1, height: 1 }, { width: 1e6, height: 1e6 })).toBeLessThanOrEqual(
      MAX_SCALE,
    );
  });

  test("a pane not laid out yet or a map with no frames gives 1, not 0 or Infinity", () => {
    expect(minScale(BIG, { width: 0, height: 0 })).toBe(1);
    expect(minScale({ width: 0, height: 0 }, PANE)).toBe(1);
  });

  test("an axis with no pane or no map does not limit; the other axis still does", () => {
    expect(minScale({ width: 0, height: 6000 }, PANE)).toBeCloseTo(
      (PANE.height - 2 * FIT_MARGIN) / 6000,
      12,
    );
  });

  test("a map too big to fit stops at the floor, so the camera's arithmetic stays finite", () => {
    expect(minScale({ width: 1e12, height: 1e12 }, PANE)).toBe(SCALE_FLOOR);
  });
});

describe("fitFrame: the opening camera", () => {
  const frame = { x: 0, y: 0, width: FRAME_WIDTH, height: 900 };

  test("a frame wider than the pane fits its width with a margin, its top at the pane's top", () => {
    const scale = (PANE.width - 2 * FIT_MARGIN) / FRAME_WIDTH;
    expect(fitFrame(frame, BIG, PANE)).toEqual(near({ x: FIT_MARGIN, y: FIT_MARGIN, scale }));
  });

  test("in a wide pane the scale stays at 1 and the frame is centred across", () => {
    const pane = { width: 2000, height: 1000 };
    expect(fitFrame(frame, BIG, pane)).toEqual(
      near({
        x: (2000 - FRAME_WIDTH) / 2,
        y: FIT_MARGIN,
        scale: 1,
      }),
    );
  });

  test("a frame further in the map is fitted the same way, at its own place", () => {
    const pane = { width: 2000, height: 1000 };
    const later = { x: 2944, y: 784, width: FRAME_WIDTH, height: 720 };
    expect(fitFrame(later, BIG, pane)).toEqual(
      near({
        x: (2000 - FRAME_WIDTH) / 2 - 2944,
        y: FIT_MARGIN - 784,
        scale: 1,
      }),
    );
  });

  test("a fitted frame's scale is fitScale exactly, on a phone too", () => {
    // The view draws diagrams at `fitScale` and above (decision 176) by comparing the camera's
    // scale with it, so the two must be the same number, not only close.
    for (const width of [320, 360, 390, 1200]) {
      const pane = { width, height: 640 };
      const fitted = fitFrame(frame, { width: FRAME_WIDTH, height: 5000 }, pane);
      expect(fitted.scale, `${width} px`).toBe(fitScale(FRAME_WIDTH, pane));
    }
    expect(fitScale(FRAME_WIDTH, { width: 360, height: 640 }) * FRAME_WIDTH).toBeCloseTo(312);
    expect(fitScale(FRAME_WIDTH, { width: 0, height: 0 })).toBe(1);
  });

  test("a pane narrower than four margins keeps half its width for the frame", () => {
    // The margin is at most a quarter of the pane, so a tiny pane still shows the frame.
    const pane = { width: 40, height: 40 };
    expect(fitFrame(frame, BIG, pane).scale).toBeCloseTo(
      Math.max(20 / FRAME_WIDTH, minScale(BIG, pane)),
      12,
    );
  });

  test("a pane not laid out gives a finite camera at scale 1", () => {
    const c = fitFrame(frame, BIG, { width: 0, height: 0 });
    expect(isFiniteCamera(c)).toBe(true);
    expect(c.scale).toBe(1);
  });

  test("the result obeys the camera's limits", () => {
    const c = fitFrame(frame, { width: FRAME_WIDTH, height: 720 }, { width: 1300, height: 800 });
    expect(clamp(c, { width: FRAME_WIDTH, height: 720 }, { width: 1300, height: 800 })).toEqual(c);
  });
});

describe("clamp", () => {
  test("a camera inside the limits is left as it is", () => {
    expect(clamp(MIDDLE, BIG, PANE)).toEqual(MIDDLE);
  });

  test("the scale is held between the minimum and 2", () => {
    expect(clamp({ ...MIDDLE, scale: 5 }, BIG, PANE).scale).toBe(MAX_SCALE);
    expect(clamp({ ...MIDDLE, scale: 0.0001 }, BIG, PANE).scale).toBe(minScale(BIG, PANE));
    expect(clamp({ ...MIDDLE, scale: -3 }, BIG, PANE).scale).toBe(minScale(BIG, PANE));
  });

  test("the camera cannot leave the map: a strip of OVERLAP pixels of the map's box stays", () => {
    // Map pushed far right: its left edge stops OVERLAP px before the pane's right edge.
    expect(clamp({ x: 1e6, y: 0, scale: 1 }, BIG, PANE).x).toBe(PANE.width - OVERLAP);
    // Map pushed far up: its bottom edge stops OVERLAP px below the pane's top.
    expect(clamp({ x: 0, y: -1e6, scale: 1 }, BIG, PANE).y).toBe(OVERLAP - BIG.height);
  });

  test("a map smaller than the strip stays whole in the pane, anywhere inside it", () => {
    const tiny = { width: 30, height: 20 };
    expect(clamp({ x: 5000, y: -5000, scale: 1 }, tiny, PANE)).toEqual({ x: 970, y: 0, scale: 1 });
    expect(clamp({ x: 100, y: 200, scale: 1 }, tiny, PANE)).toEqual({ x: 100, y: 200, scale: 1 });
  });

  test("a pane of 0 by 0 or a map of 0 by 0 still has a finite answer", () => {
    expect(isFiniteCamera(clamp(MIDDLE, BIG, { width: 0, height: 0 }))).toBe(true);
    expect(isFiniteCamera(clamp(MIDDLE, { width: 0, height: 0 }, PANE))).toBe(true);
    expect(isFiniteCamera(clamp(MIDDLE, { width: 0, height: 0 }, { width: 0, height: 0 }))).toBe(
      true,
    );
  });
});

describe("zoomed out past the column (decision 258)", () => {
  // Zoomed out by hand until the column is narrower than the pane, a map left where the
  // pointer put it could hang half past an edge. It is centred on each axis it fits.
  const long = { width: FRAME_WIDTH, height: 5000 };
  const short = { width: FRAME_WIDTH, height: 720 };

  test("a pan centres a column narrower than the pane across, and still pans a longer one down", () => {
    const c = pan({ x: 900, y: -700, scale: 0.5 }, 0, 0, long, PANE);
    expect(c).toEqual({ x: (PANE.width - 640) / 2, y: -700, scale: 0.5 });
    expect(pan(c, 300, -100, long, PANE)).toEqual({ x: c.x, y: -800, scale: 0.5 });
  });

  test("a column shorter than the pane too is centred both ways, and a zoom keeps it there", () => {
    const low = { width: 1000, height: 400 };
    const centred = { x: (low.width - 640) / 2, y: (low.height - 360) / 2, scale: 0.5 };
    expect(pan({ x: -400, y: 700, scale: 0.5 }, 5, 5, short, low)).toEqual(centred);
    // A zoom around a corner of the pane: the corner does not pull the column off.
    const out = zoomAt(centred, 0.99, { x: 0, y: 0 }, short, low);
    expect(out.x).toBeCloseTo((low.width - 633.6) / 2, 9);
    expect(out.y).toBeCloseTo((low.height - 356.4) / 2, 9);
    const fingers = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ] as const;
    const narrower = [
      { x: 0, y: 0 },
      { x: 98, y: 0 },
    ] as const;
    expect(pinch(centred, fingers, narrower, short, low).x).toBeCloseTo(
      (low.width - 1280 * 0.49) / 2,
      9,
    );
  });

  test("at the column's reading scale a pan leaves it where the hand put it", () => {
    const wide = { width: 2000, height: 800 };
    expect(pan({ x: 0, y: 0, scale: 1 }, 1e6, 0, long, wide).x).toBe(wide.width - OVERLAP);
  });

  test("clamp alone centres nothing, so a dropped frame or a settling height moves no camera", () => {
    const c = { x: 900, y: 100, scale: 0.5 };
    expect(clamp(c, long, PANE)).toEqual(c);
  });
});

describe("pan", () => {
  test("the map moves by the pixels given", () => {
    expect(pan(MIDDLE, 30, -40, BIG, PANE)).toEqual({ x: -1970, y: -1540, scale: 0.5 });
  });

  test("a pan stops where the map would leave the pane", () => {
    expect(pan(MIDDLE, 1e9, 0, BIG, PANE).x).toBe(PANE.width - OVERLAP);
  });
});

describe("zoomAt", () => {
  test("the map point under the pointer stays under it", () => {
    const point = { x: 300, y: 200 };
    const before = mapPoint(MIDDLE, point);
    const next = zoomAt(MIDDLE, 1.5, point, BIG, PANE);
    expect(next.scale).toBeCloseTo(0.75, 12);
    const after = mapPoint(next, point);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  test("at the maximum the scale stops and the point under the pointer still stays", () => {
    const point = { x: 300, y: 200 };
    const before = mapPoint(MIDDLE, point);
    const next = zoomAt(MIDDLE, 100, point, BIG, PANE);
    expect(next.scale).toBe(MAX_SCALE);
    expect(mapPoint(next, point).x).toBeCloseTo(before.x, 9);
    expect(mapPoint(next, point).y).toBeCloseTo(before.y, 9);
  });

  test("a broken or non-positive factor does not zoom", () => {
    for (const f of [...BAD, 0, -2])
      expect(zoomAt(MIDDLE, f, { x: 1, y: 2 }, BIG, PANE)).toEqual(MIDDLE);
  });

  test("a broken pointer zooms around the pane's centre", () => {
    const centre = { x: PANE.width / 2, y: PANE.height / 2 };
    expect(zoomAt(MIDDLE, 2, { x: Number.NaN, y: Number.POSITIVE_INFINITY }, BIG, PANE)).toEqual(
      near(zoomAt(MIDDLE, 2, centre, BIG, PANE)),
    );
  });
});

describe("wheel", () => {
  test("a plain wheel pans against the delta, as a page scrolls", () => {
    expect(wheel(MIDDLE, wheelInput({ deltaX: 10, deltaY: 20 }), BIG, PANE)).toEqual({
      x: -2010,
      y: -1520,
      scale: 0.5,
    });
  });

  test("with Shift a vertical wheel pans sideways", () => {
    expect(wheel(MIDDLE, wheelInput({ deltaY: 20, shiftKey: true }), BIG, PANE)).toEqual({
      x: -2020,
      y: -1500,
      scale: 0.5,
    });
  });

  test("a line of a line-mode wheel counts 16 px and a page one pane", () => {
    expect(wheel(MIDDLE, wheelInput({ deltaY: 3, deltaMode: 1 }), BIG, PANE).y).toBe(-1548);
    expect(wheel(MIDDLE, wheelInput({ deltaY: 1, deltaMode: 2 }), BIG, PANE).y).toBe(-2300);
  });

  test("Ctrl or Cmd zooms around the pointer by decision 127's factor", () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      const input = wheelInput({ deltaY: -5, x: 250, y: 600, ...mod });
      const next = wheel(MIDDLE, input, BIG, PANE);
      expect(next).toEqual(near(zoomAt(MIDDLE, Math.exp(0.05), { x: 250, y: 600 }, BIG, PANE)));
    }
  });

  test("forty small pinch events zoom by about e^0.8, not forty steps", () => {
    // Decision 127: a trackpad pinch arrives as dozens of small ctrlKey wheel events.
    let c = MIDDLE;
    for (let i = 0; i < 40; i++) c = wheel(c, wheelInput({ deltaY: -2, ctrlKey: true }), BIG, PANE);
    expect(c.scale).toBeCloseTo(MIDDLE.scale * Math.exp(0.8), 6);
  });
});

describe("pinch", () => {
  const start: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: 400, y: 400 },
    { x: 600, y: 400 },
  ];

  test("fingers spread to twice their distance double the scale around their midpoint", () => {
    const touches = [
      { x: 300, y: 400 },
      { x: 700, y: 400 },
    ] as const;
    const next = pinch(MIDDLE, start, touches, BIG, PANE);
    expect(next.scale).toBeCloseTo(1, 12);
    const before = mapPoint(MIDDLE, { x: 500, y: 400 });
    expect(mapPoint(next, { x: 500, y: 400 }).x).toBeCloseTo(before.x, 9);
    expect(mapPoint(next, { x: 500, y: 400 }).y).toBeCloseTo(before.y, 9);
  });

  test("both fingers moved together pan the map with them", () => {
    const touches = [
      { x: 430, y: 380 },
      { x: 630, y: 380 },
    ] as const;
    expect(pinch(MIDDLE, start, touches, BIG, PANE)).toEqual(
      near({ x: -1970, y: -1520, scale: 0.5 }),
    );
  });

  test("fingers that started on one point only pan, since there is no distance to compare", () => {
    const same = [
      { x: 500, y: 400 },
      { x: 500, y: 400 },
    ] as const;
    const touches = [
      { x: 400, y: 400 },
      { x: 700, y: 400 },
    ] as const;
    expect(pinch(MIDDLE, same, touches, BIG, PANE)).toEqual(
      near({ x: -1950, y: -1500, scale: 0.5 }),
    );
  });
});

describe("visibleRect", () => {
  test("the pane in map units: the top-left map point and the pane's size over the scale", () => {
    expect(visibleRect(MIDDLE, PANE)).toEqual({ x: 4000, y: 3000, width: 2000, height: 1600 });
  });

  test("a pane not laid out shows nothing", () => {
    expect(visibleRect(MIDDLE, { width: 0, height: 0 })).toEqual({
      x: 4000,
      y: 3000,
      width: 0,
      height: 0,
    });
  });
});

describe("framesNear: which frames Mermaid may draw", () => {
  // Three groups of three frames, 720 units tall each, in one column (decision 174).
  const columns = [0, 1, 2].map((c) => [0, 1, 2].map((r) => ({ id: `c${c}r${r}` })));
  const placement = placeFrames(columns, new Map());

  test("at scale 1 on the first frame, frames within one pane around it are near", () => {
    // Visible: x 0..1000, y 0..800. Grown by one pane: x -1000..2000, y -800..1600.
    // The column's frames start at y 0, 784 and 1568; the next group at 2480.
    const ids = framesNear(placement, { x: 0, y: 0, scale: 1 }, PANE);
    expect(ids).toEqual(["c0r0", "c0r1", "c0r2"]);
  });

  test("a frame further than one pane from the view is not near", () => {
    const ids = framesNear(placement, { x: 0, y: 0, scale: 1 }, PANE);
    expect(ids).not.toContain("c1r0");
    expect(ids).not.toContain("c2r0");
  });

  test("a pane not laid out shows nothing, so nothing is near", () => {
    expect(framesNear(placement, { x: 0, y: 0, scale: 1 }, { width: 0, height: 0 })).toEqual([]);
  });

  test("an empty map has no frames near", () => {
    const empty: MapPlacement = { frames: [], bounds: { width: 0, height: 0 } };
    expect(framesNear(empty, { x: 0, y: 0, scale: 1 }, PANE)).toEqual([]);
  });
});

/** A frame's top-left corner at map y `y`, in the column. */
const columnAt = (y: number) => ({ x: 0, y });
/** A frame's rectangle at (x, y). */
const frame = (x: number, y: number, height = 720) => ({ x, y, width: FRAME_WIDTH, height });

/** A camera with the map point (0, `top`) at the pane's top-left corner, at scale 1. */
const viewAt = (top: number): Camera => ({ x: 0, y: -top, scale: 1 });

describe("anchorFrame and holdCorner: what stays in place when a height or a layout changes (decisions 155 and 158)", () => {
  // Five frames of 720 units in one column, tops at 0, 784, 1568, 2352, 3136 (one group each frame gap).
  const rects: FrameRect[] = placeFrames(
    [[...Array(5).keys()].map((i) => ({ id: `f${i}` }))],
    new Map(),
  ).frames;

  test("the current frame, while any of it is in the pane", () => {
    // Pane 800 tall at map y 700..1500 shows the tail of f0 and f1 (784 to 1504).
    expect(anchorFrame(rects, viewAt(700), PANE, "f1")).toBe("f1");
    expect(anchorFrame(rects, viewAt(700), PANE, "f0")).toBe("f0");
  });

  test("otherwise the first frame in document order that is in the pane", () => {
    expect(anchorFrame(rects, viewAt(700), PANE, "f4")).toBe("f0");
    expect(anchorFrame(rects, viewAt(700), PANE, null)).toBe("f0");
    expect(anchorFrame(rects, viewAt(800), PANE, "f4")).toBe("f1");
  });

  test("a frame that only touches the pane's edge is not in it", () => {
    // f0 ends at 720; a pane starting at 720 shows none of it.
    expect(anchorFrame(rects, viewAt(720), PANE, "f0")).toBe("f1");
  });

  test("no frame in the pane, no pane or no frames: no anchor", () => {
    expect(anchorFrame(rects, viewAt(1e6), PANE, "f0")).toBeNull();
    expect(anchorFrame(rects, viewAt(0), { width: 0, height: 0 }, "f0")).toBeNull();
    expect(anchorFrame([], viewAt(0), PANE, null)).toBeNull();
  });

  test("an unknown current frame falls back to the first one in the pane", () => {
    expect(anchorFrame(rects, viewAt(0), PANE, "gone")).toBe("f0");
  });

  test("holdCorner moves the camera by the anchor's change in y, scaled, and keeps x when x did not change", () => {
    expect(holdCorner({ x: 5, y: 10, scale: 0.5 }, columnAt(800), columnAt(1000))).toEqual({
      x: 5,
      y: -90,
      scale: 0.5,
    });
    expect(holdCorner({ x: 5, y: 10, scale: 0.5 }, columnAt(1000), columnAt(800))).toEqual({
      x: 5,
      y: 110,
      scale: 0.5,
    });
    expect(holdCorner(viewAt(100), columnAt(300), columnAt(300))).toEqual(viewAt(100));
  });

  test("holdCorner keeps a frame's top-left on screen when it moves on x and y", () => {
    // Row 158: a layout read after opening can move the frame being read sideways too.
    const camera: Camera = { x: 12, y: -300, scale: 0.8 };
    const next = holdCorner(camera, { x: 0, y: 784 }, { x: 1400, y: 1584 });
    expect(1400 * next.scale + next.x).toBeCloseTo(camera.x, 9);
    expect(1584 * next.scale + next.y).toBeCloseTo(784 * camera.scale + camera.y, 9);
    expect(next.scale).toBe(camera.scale);
  });
});

describe("keepInView: the current frame stays in the pane while it moves (decision 158)", () => {
  // At scale 0.5 a frame is 640 by 360 px; the pane is 1000 by 800, its inner box 24..976 by 24..776.
  const camera: Camera = { x: -100, y: -200, scale: 0.5 };

  test("keepInView does not move a camera that already shows the rect", () => {
    expect(keepInView(camera, frame(400, 600), BIG, PANE)).toEqual(camera);
    // Its edges on the margin still count as shown.
    expect(keepInView(camera, frame(248, 448), BIG, PANE)).toEqual(camera);
    expect(keepInView(camera, frame(872, 1232), BIG, PANE)).toEqual(camera);
  });

  test("a rect past the right edge pans left just enough", () => {
    // Its right edge would be at -100 + (2000 + 1280) * 0.5 = 1540 px: 564 px past 976.
    expect(keepInView(camera, frame(2000, 600), BIG, PANE)).toEqual({ ...camera, x: -664 });
  });

  test("a rect past the left edge pans right just enough", () => {
    expect(keepInView(camera, frame(0, 600), BIG, PANE)).toEqual({ ...camera, x: 24 });
  });

  test("past the top pans down, and past the bottom pans up, just enough", () => {
    expect(keepInView(camera, frame(400, 0), BIG, PANE)).toEqual({ ...camera, y: 24 });
    // Its bottom would be at -200 + (2000 + 720) * 0.5 = 1160 px: 384 px past 776.
    expect(keepInView(camera, frame(400, 2000), BIG, PANE)).toEqual({ ...camera, y: -584 });
  });

  test("a rect larger than the pane shows its top-left corner at the margin, and as much of it as fits", () => {
    const tall = frame(400, 600, 4000);
    // 2000 px tall at this scale: its top goes to the margin, however far down it was seen.
    expect(keepInView(camera, tall, BIG, PANE)).toEqual({ ...camera, y: 24 - 300 });
    const seenInside = { ...camera, y: -1000 };
    expect(keepInView(seenInside, tall, BIG, PANE)).toEqual({ ...camera, y: 24 - 300 });
    const wide = keepInView({ x: 0, y: 0, scale: 1 }, frame(100, 0), BIG, PANE);
    expect(wide).toEqual({ x: 24 - 100, y: 24, scale: 1 });
  });

  test("the result is clamped", () => {
    // A rect outside a small map's box: the camera stops where the overlap rule holds.
    const small: Size = { width: FRAME_WIDTH, height: 720 };
    const start = fitFrame(frame(0, 0), small, PANE);
    const next = keepInView(start, frame(50_000, 50_000), small, PANE);
    expect(clamp(next, small, PANE)).toEqual(next);
    expect(next.scale).toBe(start.scale);
    // A camera handed in outside the limits comes back inside them.
    const lost = keepInView({ x: 1e6, y: 1e6, scale: 50 }, frame(400, 600), BIG, PANE);
    expect(clamp(lost, BIG, PANE)).toEqual(lost);
    expect(lost.scale).toBe(MAX_SCALE);
  });
});

// ---- Properties ----------------------------------------------------------

// Sizes as a layout or a resize can deliver them: 0 while hidden or with no frames.
const length = (max: number, huge: number) =>
  fc.oneof(
    { weight: 4, arbitrary: fc.double({ min: 0, max, noNaN: true }) },
    { weight: 1, arbitrary: fc.constantFrom(0, huge) },
  );
const size = (max: number) =>
  fc.record({ width: length(max, max), height: length(max, max) }) as fc.Arbitrary<Size>;

/**
 * The widest pane a browser lays out: Chromium holds a box's size in 1/64 px
 * steps in 32 bits, about 2^25 px (`clientWidth` reads 33554428 for a box set
 * to 1e300px), and Firefox stops lower. The pane is read from `clientWidth`
 * and `clientHeight`, so it is never wider.
 */
const WIDEST_PANE = 2 ** 25;
const paneSize = fc.record({
  width: length(5000, WIDEST_PANE),
  height: length(5000, WIDEST_PANE),
}) as fc.Arbitrary<Size>;
// Pointer places and wheel deltas: the browser refuses a non-finite one on any event.
const anyNumber = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: -1e5, max: 1e5, noNaN: true }) },
  { weight: 1, arbitrary: fc.constantFrom(0, WIDEST_PANE, -WIDEST_PANE) },
);
// Safari's gesture hands its own scale over, so a zoom factor may be anything.
const anyFactor = fc.oneof(
  { weight: 4, arbitrary: anyNumber },
  { weight: 1, arbitrary: fc.constantFrom(...BAD, 1e300, -1e300) },
);
const point = fc.record({ x: anyNumber, y: anyNumber });
const op = fc.oneof(
  fc.record({ kind: fc.constant("pan" as const), dx: anyNumber, dy: anyNumber }),
  fc.record({ kind: fc.constant("zoom" as const), factor: anyFactor, at: point }),
  fc.record({
    kind: fc.constant("wheel" as const),
    input: fc.record({
      deltaX: anyNumber,
      deltaY: anyNumber,
      deltaMode: fc.constantFrom(0, 1, 2, 7),
      ctrlKey: fc.boolean(),
      metaKey: fc.boolean(),
      shiftKey: fc.boolean(),
      x: anyNumber,
      y: anyNumber,
    }),
  }),
  fc.record({
    kind: fc.constant("pinch" as const),
    from: fc.tuple(point, point),
    to: fc.tuple(point, point),
  }),
);
const start = fc.record({ x: anyNumber, y: anyNumber, scale: anyNumber });

type Op = typeof op extends fc.Arbitrary<infer T> ? T : never;

const apply = (c: Camera, o: Op, b: Size, p: Size): Camera => {
  switch (o.kind) {
    case "pan":
      return pan(c, o.dx, o.dy, b, p);
    case "zoom":
      return zoomAt(c, o.factor, o.at, b, p);
    case "wheel":
      return wheel(c, o.input, b, p);
    default:
      return pinch(c, o.from, o.to, b, p);
  }
};

const holdsLimits = (c: Camera, b: Size, p: Size) => {
  expect(isFiniteCamera(c)).toBe(true);
  const min = minScale(b, p);
  expect(min).toBeLessThanOrEqual(MAX_SCALE);
  expect(c.scale).toBeGreaterThanOrEqual(min);
  expect(c.scale).toBeLessThanOrEqual(MAX_SCALE);
  for (const [pos, mapLen, paneLen] of [
    [c.x, b.width, p.width],
    [c.y, b.height, p.height],
  ] as const) {
    const scaled = mapLen * c.scale;
    const overlap = Math.min(pos + scaled, paneLen) - Math.max(pos, 0);
    const need = Math.min(OVERLAP, scaled, paneLen);
    expect(overlap).toBeGreaterThanOrEqual(need - 1e-6 * Math.max(1, scaled));
  }
};

/** A zoom by `f` around `at` with no clamp at all, to tell when clamping moved the camera. */
const unclampedZoom = (c: Camera, f: number, at: { x: number; y: number }): Camera => ({
  x: at.x - (at.x - c.x) * f,
  y: at.y - (at.y - c.y) * f,
  scale: c.scale * f,
});
const same = (a: Camera, b: Camera) =>
  Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.scale - b.scale) < 1e-12;

describe("properties", () => {
  fcTest.prop([start, fc.array(op, { maxLength: 30 }), size(1e7), paneSize])(
    "after any gestures the camera is finite, its scale within the limits and a strip of the map in view",
    (c0, ops, b, p) => {
      let c = clamp(c0, b, p);
      holdsLimits(c, b, p);
      for (const o of ops) {
        c = apply(c, o, b, p);
        holdsLimits(c, b, p);
      }
    },
  );

  fcTest.prop([start, size(1e7), size(5000)])(
    "clamping twice is clamping once, so zoomAt and pan can clamp their input safely",
    (c0, b, p) => {
      const once = clamp(c0, b, p);
      expect(clamp(once, b, p)).toEqual(once);
    },
  );

  fcTest.prop([size(1e7), paneSize])(
    "the opening and the overview cameras obey the limits",
    (b, p) => {
      holdsLimits(fitFrame({ x: 0, y: 0, width: b.width }, b, p), b, p);
      holdsLimits(fitFrame({ x: 0, y: 0, width: FRAME_WIDTH }, b, p), b, p);
    },
  );

  test("a hidden pane, 0 px tall, still gives an opening and an overview inside the limits", () => {
    const b = { width: FRAME_WIDTH, height: 720 };
    for (const p of [
      { width: 1000, height: 0 },
      { width: 0, height: 800 },
    ]) {
      for (const c of [
        fitFrame({ x: 0, y: 0, width: b.width }, b, p),
        fitFrame({ x: 0, y: 0, width: FRAME_WIDTH }, b, p),
      ]) {
        expect(isFiniteCamera(c)).toBe(true);
        holdsLimits(c, b, p);
      }
    }
  });

  // A big map in an ordinary pane, so most zooms are not clamped.
  const roomy = {
    camera: fc.record({
      x: fc.double({ min: -6000, max: 0, noNaN: true }),
      y: fc.double({ min: -6000, max: 0, noNaN: true }),
      scale: fc.double({ min: 0.2, max: 1.5, noNaN: true }),
    }),
    factor: fc.double({ min: 0.5, max: 2, noNaN: true }),
    at: fc.record({
      x: fc.double({ min: 0, max: PANE.width, noNaN: true }),
      y: fc.double({ min: 0, max: PANE.height, noNaN: true }),
    }),
  };
  fcTest.prop([roomy.camera, roomy.factor, roomy.at])(
    "zoomAt keeps the map point under the pointer when the position was not clamped",
    (c0, f, at) => {
      const c = clamp(c0, BIG, PANE);
      const next = zoomAt(c, f, at, BIG, PANE);
      const k = next.scale / c.scale;
      fc.pre(same(next, unclampedZoom(c, k, at)));
      const before = mapPoint(c, at);
      const after = mapPoint(next, at);
      expect(Math.abs(after.x - before.x)).toBeLessThan(1e-6);
      expect(Math.abs(after.y - before.y)).toBeLessThan(1e-6);
    },
  );

  fcTest.prop([roomy.camera, roomy.factor, roomy.at])(
    "zooming by f and back by 1/f around one point returns to the start when nothing was clamped",
    (c0, f, at) => {
      const c = clamp(c0, BIG, PANE);
      const there = zoomAt(c, f, at, BIG, PANE);
      fc.pre(same(there, unclampedZoom(c, f, at)));
      const back = zoomAt(there, 1 / f, at, BIG, PANE);
      fc.pre(same(back, unclampedZoom(there, 1 / f, at)));
      expect(same(back, c)).toBe(true);
    },
  );

  const placement = fc
    .array(
      fc.array(fc.option(fc.integer({ min: 0, max: 4000 }), { nil: undefined }), {
        minLength: 1,
        maxLength: 6,
      }),
      {
        maxLength: 8,
      },
    )
    .map((cols) => {
      let n = 0;
      const heights = new Map<string, number>();
      const columns = cols.map((col) =>
        col.map((h) => {
          const id = `f${n++}`;
          if (h !== undefined) heights.set(id, h);
          return { id };
        }),
      );
      return placeFrames(columns, heights);
    });

  fcTest.prop([placement, start, size(5000)])(
    "framesNear never misses a frame in view and lists frames in document order",
    (pl, c0, p) => {
      const c = clamp(c0, pl.bounds, p);
      const ids = framesNear(pl, c, p);
      const v = visibleRect(c, p);
      // A pane with no area shows nothing: a rectangle of no area overlaps no frame.
      const shows = v.width > 0 && v.height > 0;
      for (const f of pl.frames) {
        const inView =
          shows &&
          f.x < v.x + v.width &&
          v.x < f.x + f.width &&
          f.y < v.y + v.height &&
          v.y < f.y + f.height;
        if (inView) expect(ids).toContain(f.id);
      }
      const order = pl.frames.map((f) => f.id);
      const indices = ids.map((id) => order.indexOf(id));
      expect(indices.every((i) => i >= 0)).toBe(true);
      expect(indices).toEqual(indices.toSorted((a, b) => a - b));
      expect(new Set(ids).size).toBe(ids.length);
    },
  );
});
