import { describe, expect, it } from "vitest";
import { parseArgs } from "./args.ts";

/**
 * The command line of docwalk-check (decision 180). A CI step passes these
 * arguments unattended, so a mistake must stop the run (exit 2) instead of
 * checking something other than what the team asked for.
 */
describe("parseArgs", () => {
  it("checks the named files as text, at the app's own level, for 60 seconds at most", () => {
    expect(parseArgs(["docs/design.md", "README.md"])).toEqual({
      kind: "run",
      options: {
        files: ["docs/design.md", "README.md"],
        format: "text",
        level: "auto",
        timeoutMs: 60_000,
        strict: false,
      },
    });
  });

  it("makes warnings fail the run with --strict", () => {
    // Decision 188: a diagram too small to read is a warning unless the team asks otherwise.
    expect(parseArgs(["--strict", "a.md"])).toMatchObject({ options: { strict: true } });
    expect(parseArgs(["a.md", "--strict"])).toMatchObject({ options: { strict: true } });
    // A flag takes no value: `--strict=no` must not pass as strict or as a file.
    expect(parseArgs(["--strict=no", "a.md"])).toMatchObject({ kind: "error" });
  });

  it("takes a list of accepted findings to read, to write or both (decision 262)", () => {
    expect(parseArgs(["--accept", "ok.json", "a.md"])).toMatchObject({
      options: { accept: "ok.json", files: ["a.md"] },
    });
    expect(parseArgs(["--write-accept=ok.json", "a.md"])).toMatchObject({
      options: { writeAccept: "ok.json" },
    });
    expect(parseArgs(["--accept", "a.json", "--write-accept", "b.json", "a.md"])).toMatchObject({
      options: { accept: "a.json", writeAccept: "b.json" },
    });
    // Without its file name the run would check the list as a document.
    expect(parseArgs(["a.md", "--accept"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["a.md", "--write-accept"])).toMatchObject({ kind: "error" });
  });

  it("takes the format, the slide level and the timeout", () => {
    expect(parseArgs(["--format", "github", "--level", "1,3", "--timeout", "120", "a.md"])).toEqual(
      {
        kind: "run",
        options: {
          files: ["a.md"],
          format: "github",
          level: "1,3",
          timeoutMs: 120_000,
          strict: false,
        },
      },
    );
    expect(parseArgs(["--format=json", "a.md"])).toMatchObject({ options: { format: "json" } });
  });

  it("refuses a run with no file: a check of nothing would pass", () => {
    expect(parseArgs([])).toMatchObject({ kind: "error" });
    expect(parseArgs(["--format", "json"])).toMatchObject({ kind: "error" });
  });

  it("refuses an option it does not know, so a typo is not read as a file or dropped", () => {
    const result = parseArgs(["--fromat", "json", "a.md"]);
    expect(result).toMatchObject({ kind: "error" });
    expect(result.kind === "error" && result.message).toContain("--fromat");
  });

  it("refuses a format, level or timeout the check cannot honour", () => {
    expect(parseArgs(["--format", "xml", "a.md"])).toMatchObject({ kind: "error" });
    // The level goes into the app's address: only what `?level=` accepts may pass.
    expect(parseArgs(["--level", "7", "a.md"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["--level", "2&src=x", "a.md"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["--timeout", "0", "a.md"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["--timeout", "soon", "a.md"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["--timeout"])).toMatchObject({ kind: "error" });
  });

  it("answers --help before anything else", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["a.md", "-h"])).toEqual({ kind: "help" });
  });

  it("reads everything after -- as a file, so a file may start with a dash", () => {
    expect(parseArgs(["--", "--draft.md"])).toMatchObject({
      options: { files: ["--draft.md"] },
    });
  });
});
