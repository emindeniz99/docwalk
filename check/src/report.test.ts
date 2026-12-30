import { describe, expect, it } from "vitest";
import { exitCode, formatGithub, formatJson, formatText, type FileResult } from "./report.ts";

/**
 * What docwalk-check prints (decision 180). People read the text form in a
 * terminal, GitHub reads the workflow commands, scripts read the JSON; all
 * three must name the slide by its address (rule 7), carry the note and say
 * whether it fails the run (an error) or is only listed (a warning,
 * decision 188).
 */
const clean: FileResult = {
  file: "docs/clean.md",
  slides: 3,
  findings: [],
  imagesNotLoaded: 0,
  blockedRequests: [],
};
const flagged: FileResult = {
  file: "docs/design.md",
  slides: 12,
  findings: [
    {
      kind: "overflow-note",
      severity: "error",
      address: "tall-code/2",
      title: "Tall code",
      line: 7,
      message: "Does not fit: 480 px too tall. Scroll inside the slide.",
    },
    {
      kind: "diagram-error",
      severity: "error",
      address: "flow/1",
      title: "Flow",
      line: 40,
      message: "This diagram could not be rendered: Parse error on line 2:\n  A -->\n-------^",
    },
  ],
  imagesNotLoaded: 2,
  blockedRequests: [],
};
const small: FileResult = {
  file: "docs/map.md",
  slides: 4,
  findings: [
    {
      kind: "overflow-note",
      severity: "warning",
      address: "pipeline/1",
      title: "Pipeline",
      line: 12,
      message: "1 diagram is too small to read here. Click to open full screen.",
    },
  ],
  imagesNotLoaded: 0,
  blockedRequests: [],
};

describe("formatText", () => {
  it("prints one line per finding as file:line, severity, kind, address and note, then a summary", () => {
    expect(formatText([flagged])).toBe(
      [
        "docs/design.md:7  error  overflow note  tall-code/2  Does not fit: 480 px too tall. Scroll inside the slide.",
        // A parse error has several lines; one finding stays one line.
        "docs/design.md:40  error  diagram error  flow/1  This diagram could not be rendered: Parse error on line 2: A --> -------^",
        "docs/design.md: 2 errors in 12 slides",
        "docs/design.md: 2 images were not loaded, so their height was not measured",
        "",
      ].join("\n"),
    );
  });

  it("lists a warning and counts errors and warnings apart in the summary", () => {
    // Why: a reader must see from the summary whether the file fails the run.
    expect(formatText([small])).toBe(
      [
        "docs/map.md:12  warning  overflow note  pipeline/1  1 diagram is too small to read here. Click to open full screen.",
        "docs/map.md: 1 warning in 4 slides",
        "",
      ].join("\n"),
    );
    const both = {
      ...flagged,
      findings: [...flagged.findings, ...small.findings],
      imagesNotLoaded: 0,
    };
    expect(formatText([both]).trimEnd().split("\n").at(-1)).toBe(
      "docs/design.md: 2 errors, 1 warning in 12 slides",
    );
  });

  it("says a clean file is clean and how many slides were measured", () => {
    expect(formatText([clean])).toBe("docs/clean.md: no findings in 3 slides\n");
    expect(formatText([{ ...clean, slides: 1 }])).toBe("docs/clean.md: no findings in 1 slide\n");
  });

  it("leaves the line out when the slide has none", () => {
    const [finding] = flagged.findings;
    const result = { ...flagged, findings: [{ ...finding!, line: null }], imagesNotLoaded: 1 };
    expect(formatText([result])).toBe(
      [
        "docs/design.md  error  overflow note  tall-code/2  Does not fit: 480 px too tall. Scroll inside the slide.",
        "docs/design.md: 1 error in 12 slides",
        "docs/design.md: 1 image was not loaded, so its height was not measured",
        "",
      ].join("\n"),
    );
  });
});

describe("formatGithub", () => {
  it("prints an error or warning command per finding and a notice for unmeasured images", () => {
    expect(formatGithub([clean, flagged, small])).toBe(
      [
        "::error file=docs/design.md,line=7,title=docwalk overflow note (tall-code/2)::Does not fit: 480 px too tall. Scroll inside the slide.",
        "::error file=docs/design.md,line=40,title=docwalk diagram error (flow/1)::This diagram could not be rendered: Parse error on line 2:%0A  A -->%0A-------^",
        "::notice file=docs/design.md,title=docwalk-check::2 images were not loaded, so their height was not measured",
        // GitHub shows a warning annotation in yellow, apart from the errors that fail the job.
        "::warning file=docs/map.md,line=12,title=docwalk overflow note (pipeline/1)::1 diagram is too small to read here. Click to open full screen.",
        "",
      ].join("\n"),
    );
  });

  it("escapes what a document could use to forge a second command", () => {
    // The address and the note come from the document: a heading or a diagram
    // source with a line break or `::` must stay inside its own annotation.
    const hostile: FileResult = {
      ...clean,
      file: "a,b:c.md",
      findings: [
        {
          kind: "diagram-error",
          severity: "error",
          address: "x,y:z/1",
          title: "x",
          line: 3,
          message: "50% done\r\n::error::forged",
        },
      ],
    };
    expect(formatGithub([hostile])).toBe(
      "::error file=a%2Cb%3Ac.md,line=3,title=docwalk diagram error (x%2Cy%3Az/1)::50%25 done%0D%0A::error::forged\n",
    );
  });

  it("prints nothing for clean files", () => {
    expect(formatGithub([clean])).toBe("");
  });
});

describe("formatJson", () => {
  it("is one object with the totals and each file's result unchanged", () => {
    expect(JSON.parse(formatJson([clean, flagged, small]))).toEqual({
      findings: 3,
      errors: 2,
      warnings: 1,
      files: [clean, flagged, small],
    });
  });
});

describe("accepted findings (decision 262)", () => {
  const [tall, flow] = flagged.findings;
  const applied: FileResult = {
    ...flagged,
    findings: [flow!],
    accepted: [tall!],
    stale: [
      { file: "docs/design.md", kind: "overflow-note", address: "old/1", note: "Gone: 3 px." },
    ],
  };
  const clear: FileResult = { ...clean, accepted: [tall!], stale: [] };

  it("counts them in the summary, prints none as an error, and names the stale ones", () => {
    expect(formatText([applied, clear])).toBe(
      [
        "docs/design.md:40  error  diagram error  flow/1  This diagram could not be rendered: Parse error on line 2: A --> -------^",
        "docs/design.md: 1 error, 1 accepted in 12 slides",
        "docs/design.md: accepted finding no longer occurs: overflow note  old/1  Gone: 3 px.",
        "docs/design.md: 2 images were not loaded, so their height was not measured",
        "docs/clean.md: 1 accepted in 3 slides",
        "",
      ].join("\n"),
    );
  });

  it("annotates a stale entry as a notice, and no accepted finding", () => {
    expect(formatGithub([applied, clear]).split("\n")).toEqual([
      expect.stringMatching(/^::error /),
      "::notice file=docs/design.md,title=docwalk-check::Accepted finding no longer occurs: overflow note at old/1: Gone: 3 px.",
      expect.stringMatching(/^::notice .*images were not loaded/),
      "",
    ]);
  });

  it("carries the totals in the JSON form", () => {
    expect(JSON.parse(formatJson([applied, clear]))).toMatchObject({
      findings: 1,
      errors: 1,
      warnings: 0,
      accepted: 2,
      stale: 1,
    });
  });

  it("does not fail the run for accepted or stale entries", () => {
    expect(exitCode([clear], { strict: true })).toBe(0);
    expect(exitCode([{ ...applied, findings: [] }], { strict: true })).toBe(0);
  });
});

describe("exitCode", () => {
  it("is 1 when any file has an error, and 0 when there are only warnings", () => {
    expect(exitCode([clean], { strict: false })).toBe(0);
    expect(exitCode([clean, flagged], { strict: false })).toBe(1);
    // Decision 188: a diagram too small to read is listed, never a failure.
    expect(exitCode([clean, small], { strict: false })).toBe(0);
    // Unmeasured images are a notice: they do not fail the run.
    expect(exitCode([{ ...clean, imagesNotLoaded: 4 }], { strict: false })).toBe(0);
  });

  it("fails on warnings too with --strict", () => {
    // Why: a team that wants every diagram readable at slide size asks for it.
    expect(exitCode([clean, small], { strict: true })).toBe(1);
    expect(exitCode([clean], { strict: true })).toBe(0);
    expect(exitCode([{ ...clean, imagesNotLoaded: 4 }], { strict: true })).toBe(0);
  });
});
