import { fc, test as fcTest } from "@fast-check/vitest";
import { describe, expect, test } from "vitest";
import { inFormOf, toLineFeeds } from "./lineEndings";

/**
 * Both editors work in `\n` and never see a byte order mark. A Windows file
 * that comes back without its own line endings shows every line as changed in
 * the writer's next diff, so a save writes the text the way the file had it.
 */
describe("a saved file keeps the line endings and the byte order mark it had", () => {
  test("a CRLF file with a byte order mark differs only in the typed letter", () => {
    expect(inFormOf("\uFEFF# Plan\r\n\r\nOne.\r\n", "# Plan\n\nOne!.\n")).toBe(
      "\uFEFF# Plan\r\n\r\nOne!.\r\n",
    );
  });

  test("a new line in a CRLF file ends as the others do", () => {
    expect(inFormOf("a\r\nb", "a\nnew\nb\n")).toBe("a\r\nnew\r\nb\r\n");
  });

  test("a file with no line break, and an empty one, take the text as it is", () => {
    expect(inFormOf("a", "a\nb\n")).toBe("a\nb\n");
    expect(inFormOf("", "a\nb\n")).toBe("a\nb\n");
  });

  test("in a mixed file edits at both ends leave the lines between them alone", () => {
    const before = "one\r\ntwo\nthree\r\nfour\nfive\r\nsix\n";
    // A line added near the top, one removed near the end, one changed in place.
    expect(inFormOf(before, "one\nadded\ntwo\nthree!\nfour\nsix\n")).toBe(
      "one\r\nadded\r\ntwo\nthree!\r\nfour\nsix\n",
    );
  });

  test("a lone carriage return before an empty line does not swallow it", () => {
    // "\r" and then the "\n" of an empty line would read as one Windows line break.
    expect(toLineFeeds(inFormOf("\ra\n", "\n\n"))).toBe("\n\n");
  });

  test("a mixed file too long to compare line by line still keeps the untouched ends", () => {
    const lines = Array.from({ length: 6000 }, (_, i) => `line ${i}`);
    const before = lines.map((l, i) => l + (i % 2 ? "\r\n" : "\n")).join("");
    const after = ["line 0", "x", ...lines.slice(2, -2).map((l) => `${l}.`), ...lines.slice(-2)];
    const saved = inFormOf(before, `${after.join("\n")}\n`);
    expect(saved.startsWith("line 0\nx")).toBe(true);
    expect(saved.endsWith("line 5998\nline 5999\r\n")).toBe(true);
    expect(toLineFeeds(saved)).toBe(`${after.join("\n")}\n`);
  });

  const line = fc.constantFrom("", "a", "b", "# c", "- d");
  const lines = fc.array(fc.tuple(line, fc.constantFrom("\n", "\r\n", "\r")), { maxLength: 12 });
  fcTest.prop([lines, fc.array(line, { maxLength: 12 }), fc.boolean()])(
    "never changes the text itself, and a save without an edit writes the same bytes",
    (old, next, bom) => {
      const before = (bom ? "\uFEFF" : "") + old.map(([text, end]) => text + end).join("");
      const text = next.join("\n");
      const saved = inFormOf(before, text);
      expect(toLineFeeds(saved.replace(/^\uFEFF/, ""))).toBe(text);
      expect(saved.startsWith("\uFEFF")).toBe(bom);
      expect(inFormOf(before, toLineFeeds(before.replace(/^\uFEFF/, "")))).toBe(before);
    },
  );
});
