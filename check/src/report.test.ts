import { describe, expect, it } from "vitest";
import { exitCode, formatGithub, formatJson, formatText, type FileResult } from "./report.ts";

/**
 * What docwalk-check prints (decision 180). People read the text form in a
 * terminal, GitHub reads the workflow commands, scripts read the JSON; all
 * three must name the slide by its address (rule 7) and carry the note.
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
      address: "tall-code/2",
      title: "Tall code",
      line: 7,
      message: "Does not fit: 480 px too tall. Scroll inside the slide.",
    },
    {
      kind: "diagram-error",
      address: "flow/1",
      title: "Flow",
      line: 40,
      message: "This diagram could not be rendered: Parse error on line 2:\n  A -->\n-------^",
    },
  ],
  imagesNotLoaded: 2,
  blockedRequests: [],
};

describe("formatText", () => {
  it("prints one line per finding as file:line, kind, address and note, then a summary", () => {
    expect(formatText([flagged])).toBe(
      [
        "docs/design.md:7  overflow note  tall-code/2  Does not fit: 480 px too tall. Scroll inside the slide.",
        // A parse error has several lines; one finding stays one line.
        "docs/design.md:40  diagram error  flow/1  This diagram could not be rendered: Parse error on line 2: A --> -------^",
        "docs/design.md: 2 findings in 12 slides (1 overflow note, 1 diagram error)",
        "docs/design.md: 2 images were not loaded, so their height was not measured",
        "",
      ].join("\n"),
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
        "docs/design.md  overflow note  tall-code/2  Does not fit: 480 px too tall. Scroll inside the slide.",
        "docs/design.md: 1 finding in 12 slides (1 overflow note)",
        "docs/design.md: 1 image was not loaded, so its height was not measured",
        "",
      ].join("\n"),
    );
  });
});

describe("formatGithub", () => {
  it("prints an error command per finding and a notice for unmeasured images", () => {
    expect(formatGithub([clean, flagged])).toBe(
      [
        "::error file=docs/design.md,line=7,title=docwalk overflow note (tall-code/2)::Does not fit: 480 px too tall. Scroll inside the slide.",
        "::error file=docs/design.md,line=40,title=docwalk diagram error (flow/1)::This diagram could not be rendered: Parse error on line 2:%0A  A -->%0A-------^",
        "::notice file=docs/design.md,title=docwalk-check::2 images were not loaded, so their height was not measured",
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
  it("is one object with the total and each file's result unchanged", () => {
    expect(JSON.parse(formatJson([clean, flagged]))).toEqual({
      findings: 2,
      files: [clean, flagged],
    });
  });
});

describe("exitCode", () => {
  it("is 0 only when no file has a finding", () => {
    expect(exitCode([clean])).toBe(0);
    expect(exitCode([clean, flagged])).toBe(1);
    // Unmeasured images are a notice: they do not fail the run.
    expect(exitCode([{ ...clean, imagesNotLoaded: 4 }])).toBe(0);
  });
});
