import { describe, expect, test, vi } from "vitest";
import { withLength } from "./mp4Length";

/**
 * The length fields of a recorded MP4 (decision 219). Two things matter: every
 * field is right, because each engine believes another one, and a file the
 * code does not know comes back byte for byte, because it is the only copy of
 * a talk.
 */

const be = (value: number | bigint, bytes: number) =>
  Array.from({ length: bytes }, (_, i) =>
    Number((BigInt(value) >> BigInt(8 * (bytes - 1 - i))) & 255n),
  );
const box = (name: string, ...content: number[][]) => {
  const body = content.flat();
  return [...be(body.length + 8, 4), ...[...name].map((c) => c.charCodeAt(0)), ...body];
};
const time = (version: number) => (version === 1 ? 8 : 4);
const dates = (version: number) => [
  version,
  0,
  0,
  0,
  ...be(7, time(version)),
  ...be(8, time(version)),
];
const mvhd = (version: number, scale = 1000) =>
  box("mvhd", dates(version), be(scale, 4), be(0, time(version)), be(0x10000, 4));
const mdhd = (version: number, scale: number) =>
  box("mdhd", dates(version), be(scale, 4), be(scale * 5, time(version)), be(0x55c40000, 4));
const tkhd = (version: number, id: number) =>
  box("tkhd", dates(version), be(id, 4), be(0, 4), be(5000, time(version)), be(0, 8));
const track = (version: number, id: number, scale: number) =>
  box("trak", tkhd(version, id), box("mdia", mdhd(version, scale), box("hdlr", be(0, 4))));
const FTYP = box("ftyp", be(0x69736f6d, 4));
const REST = [...box("moof", be(3, 8)), ...box("mdat", be(9, 8))];
const film = (version: number) => [
  ...FTYP,
  ...box("moov", mvhd(version), track(version, 1, 30_000), track(version, 2, 48_000), box("mvex")),
  ...REST,
];

const blob = (bytes: number[]) => new Blob([new Uint8Array(bytes)], { type: "video/mp4" });
const bytesOf = async (file: Blob) => [...new Uint8Array(await file.arrayBuffer())];

/** What each length box says, in seconds, and the box's place. */
async function lengths(file: Blob, version: number) {
  const bytes = await bytesOf(file);
  const text = String.fromCharCode(...bytes);
  const read = (at: number, n: number) => bytes.slice(at, at + n).reduce((v, b) => v * 256 + b, 0);
  const t = time(version);
  return ["mvhd", "tkhd", "mdhd"].flatMap((name) =>
    [...text.matchAll(new RegExp(name, "g"))].map(({ index }) => {
      const after = index + 8 + 2 * t;
      return name === "tkhd"
        ? [name, read(after + 8, t) / 1000]
        : [name, read(after + 4, t) / read(after, 4)];
    }),
  );
}

test.for([0, 1])("every length says how long the talk was (version %i boxes)", async (version) => {
  const before = film(version);
  const after = await withLength(blob(before), 3604.25);
  expect(await lengths(after, version)).toEqual([
    ["mvhd", 3604.25],
    ["tkhd", 3604.25],
    ["tkhd", 3604.25],
    ["mdhd", 3604.25],
    ["mdhd", 3604.25],
  ]);
  expect(after.type).toBe("video/mp4");
  // In place: the fragments' offsets count from the start of the file, so nothing may move.
  const bytes = await bytesOf(after);
  expect(bytes.length).toBe(before.length);
  const changed = bytes.flatMap((b, i) => (b === before[i] ? [] : [i]));
  expect(changed.length).toBeGreaterThan(0);
  expect(changed.length).toBeLessThanOrEqual(5 * time(version));
});

test("a long recording is not read: only its header is", async () => {
  const read: number[] = [];
  const original = Blob.prototype.arrayBuffer;
  const spy = vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(function (this: Blob) {
    read.push(this.size);
    return original.call(this);
  });
  const piece = new Blob([new Uint8Array(1_000_000)]);
  const file = new Blob([new Uint8Array(film(1)), ...Array.from({ length: 200 }, () => piece)]);
  const after = await withLength(file, 3600);
  spy.mockRestore();
  expect(read).toEqual([65_536]);
  expect(after.size).toBe(file.size);
  expect((await lengths(after.slice(0, 2000), 1))[0]).toEqual(["mvhd", 3600]);
});

describe("a file it does not know comes back byte for byte", () => {
  const moov = (...content: number[][]) => [...FTYP, ...box("moov", ...content), ...REST];
  const wide = (bytes: number[]) => [
    ...be(1, 4),
    ...bytes.slice(4, 8),
    ...be(bytes.length + 8, 8),
    ...bytes.slice(8),
  ];
  const cases: Record<string, number[]> = {
    WebM: [0x1a, 0x45, 0xdf, 0xa3, ...be(5, 60)],
    "nothing at all": [],
    "a few bytes": [0, 0, 0],
    "the header after the video": [
      ...FTYP,
      ...box("mdat", Array(70_000).fill(1)),
      ...film(1).slice(FTYP.length),
    ],
    "a header with a 64-bit size": [
      ...FTYP,
      ...wide(box("moov", mvhd(1), track(1, 1, 30_000))),
      ...REST,
    ],
    "a 64-bit size inside the header": moov(mvhd(1), wide(track(1, 1, 30_000))),
    "a box that runs to the end of the file": [
      ...FTYP,
      ...be(0, 4),
      ...film(1).slice(FTYP.length + 4),
    ],
    "a box longer than the one around it": moov(mvhd(1), [
      ...be(9999, 4),
      ...track(1, 1, 30_000).slice(4),
    ]),
    "a version from later": moov(mvhd(1), track(2, 1, 30_000)),
    "a length box cut short": moov(
      mvhd(1),
      box("trak", tkhd(1, 1), box("mdia", box("mdhd", [1, 0, 0, 0]))),
    ),
    "a track before the film's own box": moov(track(1, 1, 30_000), mvhd(1)),
    "a track with no length of its own": moov(mvhd(1), box("trak", tkhd(1, 1))),
    "a clock that does not tick": moov(mvhd(1, 0), track(1, 1, 30_000)),
    "no tracks": moov(mvhd(1)),
    "a header cut off": film(1).slice(0, FTYP.length + 100),
  };
  test.for(Object.entries(cases))("%s", async ([, bytes]) => {
    const file = blob(bytes);
    expect(await bytesOf(await withLength(file, 3600))).toEqual(bytes);
  });

  test("a length its fields cannot hold", async () => {
    // 32 bits at 48 kHz end after 24.8 hours; wrapped round, the file would claim minutes.
    const bytes = film(0);
    expect(await bytesOf(await withLength(blob(bytes), 90_000))).toEqual(bytes);
  });
});
