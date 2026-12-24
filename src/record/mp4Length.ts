/** The header comes first in the file and takes about 1.2 kB. */
const HEADER_BYTES = 65_536;
/** The boxes that hold the ones below. */
const PARENTS = ["moov", "trak", "mdia"];
/** The boxes that say how long the film (`mvhd`) or a track is. */
const LENGTHS = ["mvhd", "tkhd", "mdhd"];

/**
 * Writes the length of a recording into its MP4 header. The browser writes the
 * header before it knows the length: 0 for the film, and the first few seconds
 * for a track. Firefox and Safari's engine believe it and cannot seek further
 * (decision 219). The numbers change in place, so nothing in the file moves,
 * and only the header is read: the rest of the file is passed on as it is.
 *
 * A file that is not laid out as expected in any one place comes back as it
 * was: a wrong length is better than a talk that no longer opens.
 */
export async function withLength(file: Blob, seconds: number): Promise<Blob> {
  const header = new DataView(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const edits: (() => void)[] = [];
  const found = { mvhd: 0, tkhd: 0, mdhd: 0, trak: 0, moov: 0 };
  let filmScale = 0;

  /** Reads the boxes from `from` to `to`; false when one of them is not understood. */
  const walk = (from: number, to: number): boolean => {
    let at = from;
    while (at < to) {
      if (at + 8 > to) return false;
      const size = header.getUint32(at);
      // 0 is "to the end of the file" and 1 a 64-bit size: neither is a header this was made for.
      if (size < 8 || at + size > to) return false;
      const name = String.fromCharCode(...[4, 5, 6, 7].map((i) => header.getUint8(at + i)));
      if (name in found) found[name as keyof typeof found]++;
      if (PARENTS.includes(name) && !walk(at + 8, at + size)) return false;
      if (LENGTHS.includes(name) && !length(name, at, size)) return false;
      // The rest of the file is the recording itself.
      if (name === "moov") return true;
      at += size;
    }
    return true;
  };

  const length = (name: string, at: number, size: number): boolean => {
    // After the size, the name, the version and the flags stand two dates, of 4 or 8 bytes.
    const version = size > 8 ? header.getUint8(at + 8) : -1;
    if (version !== 0 && version !== 1) return false;
    const wide = version === 1;
    const scaleAt = at + 12 + (wide ? 16 : 8);
    // In a track's own box its number and an empty field come first, and it counts in the film's units.
    const field = scaleAt + (name === "tkhd" ? 8 : 4);
    if (field + (wide ? 8 : 4) > at + size) return false;
    const scale = name === "tkhd" ? filmScale : header.getUint32(scaleAt);
    if (name === "mvhd") filmScale = scale;
    const value = Math.round(seconds * scale);
    // All ones means "unknown".
    if (scale === 0 || (!wide && value >= 0xffff_ffff)) return false;
    edits.push(() =>
      wide ? header.setBigUint64(field, BigInt(value)) : header.setUint32(field, value),
    );
    return true;
  };

  const understood =
    walk(0, header.byteLength) &&
    found.moov === 1 &&
    found.mvhd === 1 &&
    found.trak > 0 &&
    found.tkhd === found.trak &&
    found.mdhd === found.trak;
  if (!understood) return file;
  for (const edit of edits) edit();
  return new Blob([header, file.slice(HEADER_BYTES)], { type: file.type });
}
