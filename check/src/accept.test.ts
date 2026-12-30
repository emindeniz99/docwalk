import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { applyAccepted, formatAcceptList, parseAcceptList, type Accepted } from "./accept.ts";
import type { FileResult, Finding } from "./report.ts";

/**
 * The list of accepted findings (decision 262). A team that cannot fix a slide today
 * lists it, so the run stays green and a new finding still fails it. An edit elsewhere in
 * the file must not bring an accepted finding back, and a fixed one must be named so that
 * the list does not keep growing.
 */

const tall: Finding = {
  kind: "overflow-note",
  severity: "error",
  address: "tall-code/1",
  title: "Tall code",
  line: 9,
  message: "Does not fit: 480 px too tall. Scroll inside the slide.",
};
const broken: Finding = {
  kind: "diagram-error",
  severity: "error",
  address: "flow/1",
  title: "Flow",
  line: 40,
  message: "This diagram could not be rendered: Parse error on line 2:\n  A -->\n-------^",
};
const result = (file: string, findings: Finding[]): FileResult => ({
  file,
  slides: 12,
  findings,
  imagesNotLoaded: 0,
  blockedRequests: [],
});
const entry = (finding: Finding, file = "docs/a.md"): Accepted => ({
  file,
  kind: finding.kind,
  address: finding.address,
  note: finding.message,
});

const one = (found: Finding[], accepted: Accepted[], file = "docs/a.md") =>
  applyAccepted([result(file, found)], accepted)[0]!;

describe("applyAccepted", () => {
  it("takes an accepted finding out of the findings and keeps the rest", () => {
    const got = one([tall, broken], [entry(tall)]);
    expect(got.findings).toEqual([broken]);
    expect(got.accepted).toEqual([tall]);
    expect(got.stale).toEqual([]);
  });

  it("matches after the lines of the file moved, since it holds none", () => {
    expect(one([{ ...tall, line: 90 }], [entry(tall)]).findings).toEqual([]);
  });

  it("matches a slide that overflows by another number of pixels, which fonts decide", () => {
    const elsewhere = {
      ...tall,
      message: "Does not fit: 462 px too tall. Scroll inside the slide.",
    };
    expect(one([elsewhere], [entry(tall)]).findings).toEqual([]);
  });

  it("matches the same file, however its path is written", () => {
    expect(one([tall], [entry(tall, "./docs/a.md")]).findings).toEqual([]);
    expect(one([tall], [entry(tall)], resolve("docs/a.md")).findings).toEqual([]);
    expect(one([tall], [entry(tall)], "./docs/../docs/a.md").findings).toEqual([]);
  });

  it("does not match another file, kind, slide or note", () => {
    for (const other of [
      entry(tall, "docs/b.md"),
      { ...entry(tall), kind: "diagram-error" as const },
      { ...entry(tall), address: "tall-code/2" },
      { ...entry(tall), note: "Does not fit: 480 px too wide. Scroll inside the slide." },
    ]) {
      expect(one([tall], [other]).findings).toEqual([tall]);
    }
  });

  it("accepts one finding per entry: a second like it on the same slide is a new one", () => {
    expect(one([broken, broken], [entry(broken)]).findings).toEqual([broken]);
    expect(one([broken, broken], [entry(broken), entry(broken)]).findings).toEqual([]);
  });

  it("names an entry that matches nothing as stale, for the files of this run alone", () => {
    const gone = entry(broken);
    const elsewhere = entry(tall, "docs/other.md");
    expect(one([tall], [entry(tall), gone, elsewhere]).stale).toEqual([gone]);
  });

  it("does not report a stale entry twice for a file named twice", () => {
    const results = applyAccepted(
      [result("docs/a.md", []), result("./docs/a.md", [])],
      [entry(tall)],
    );
    expect(results.flatMap((r) => r.stale)).toEqual([entry(tall)]);
  });
});

describe("the list file", () => {
  it("is written in one order, whatever order the findings came in, and reads back", () => {
    const written = formatAcceptList([
      result("./docs/b.md", [tall]),
      result("docs/a.md", [tall, broken]),
    ]);
    expect(written).toBe(
      formatAcceptList([result("docs/a.md", [broken, tall]), result("docs/b.md", [tall])]),
    );
    expect(written.endsWith("\n")).toBe(true);
    expect(parseAcceptList(written)).toEqual([
      entry(broken),
      entry(tall),
      entry(tall, "docs/b.md"),
    ]);
    // No line numbers: an edit above would make the file change with no finding changing.
    expect(written).not.toContain('"line"');
  });

  it("writes accepted findings again, so that writing over a list keeps what still occurs", () => {
    const [applied] = applyAccepted([result("docs/a.md", [tall, broken])], [entry(tall)]);
    expect(parseAcceptList(formatAcceptList([applied!]))).toEqual([entry(broken), entry(tall)]);
  });

  it("refuses a file that is not such a list, so a typo does not accept nothing in silence", () => {
    const good = { version: 1, accepted: [entry(tall)] };
    expect(parseAcceptList(JSON.stringify(good))).toEqual([entry(tall)]);
    for (const bad of [
      "",
      "not json",
      "null",
      "[]",
      "{}",
      JSON.stringify({ accepted: [] }),
      JSON.stringify({ version: 2, accepted: [] }),
      JSON.stringify({ version: 1, accepted: {} }),
      JSON.stringify({ version: 1, accepted: [null] }),
      JSON.stringify({ version: 1, accepted: [{ ...entry(tall), note: 3 }] }),
      JSON.stringify({ version: 1, accepted: [{ ...entry(tall), kind: "typo" }] }),
      JSON.stringify({ version: 1, accepted: [{ file: "a.md" }] }),
    ]) {
      expect(() => parseAcceptList(bad)).toThrow(/^(it|entry) /);
    }
  });
});
