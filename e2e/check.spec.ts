import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { docLink } from "./helpers";

/**
 * docwalk-check (decision 180): the overflow check a team runs on a pull
 * request. The spec runs the built bin the way a CI step runs it, as a
 * child process with a file path, and reads its exit code and output, so
 * it tests what a team installs. The bin starts its own Chromium, which is
 * why these tests run in the Chromium project only.
 */

const BIN = new URL("../check/dist/docwalk-check.js", import.meta.url);

test.skip(({ browserName }) => browserName !== "chromium", "the check renders in Chromium");
// Each test starts a second browser from the bin: one after another, not side by side.
test.describe.configure({ mode: "default" });

const TALL_CODE = Array.from({ length: 60 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");

/**
 * A code block stays whole (rule 3), and sixty lines are taller than an
 * empty slide, so its page must carry an overflow note. The second diagram's
 * arrow has no target, so Mermaid cannot draw it.
 */
const FINDINGS_DOC = [
  "# Check fixture",
  "",
  "## Short section",
  "",
  "Fits on one slide.",
  "",
  "## Tall code",
  "",
  "```js",
  TALL_CODE,
  "```",
  "",
  "## Good diagram",
  "",
  "```mermaid",
  "flowchart LR",
  "  A --> B",
  "```",
  "",
  "## Broken diagram",
  "",
  "```mermaid",
  "flowchart LR",
  "  A -->",
  "```",
  "",
].join("\n");
const TALL_CODE_LINE = 7;
const BROKEN_DIAGRAM_LINE = FINDINGS_DOC.split("\n").indexOf("## Broken diagram") + 1;

const CLEAN_DOC =
  "# Clean fixture\n\n## One\n\nA short paragraph.\n\n## Two\n\n```mermaid\nflowchart LR\n  A --> B\n```\n";

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the bin with `args` from `cwd` and waits for it to exit. */
function check(args: string[], cwd: string): Promise<Run> {
  expect(existsSync(BIN), "build docwalk-check first (pnpm build)").toBe(true);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(BIN), ...args], { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

/** Writes `markdown` as `name` into the test's own folder and returns that folder. */
function fixture(dir: string, name: string, markdown: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}`, markdown);
  return dir;
}

test("a slide with an overflow note and a diagram that cannot be drawn fail the check, each at its address", async ({}, info) => {
  // Why: the team needs to know which slide to fix, in the form a docwalk
  // link takes (rule 7), and where its section starts in the file.
  const dir = fixture(info.outputPath(), "design.md", FINDINGS_DOC);
  const run = await check(["design.md"], dir);

  expect(run.stderr).toBe("");
  const lines = run.stdout.trimEnd().split("\n");
  expect(lines).toHaveLength(3);
  // The heading takes page 1; the block that cannot be cut is the page after it.
  expect(lines[0]).toMatch(
    new RegExp(
      `^design\\.md:${TALL_CODE_LINE}  overflow note  tall-code/\\d  Does not fit: \\d+ px too tall`,
    ),
  );
  expect(lines[1]).toMatch(
    new RegExp(
      `^design\\.md:${BROKEN_DIAGRAM_LINE}  diagram error  broken-diagram/1  Diagram error: `,
    ),
  );
  expect(lines[2]).toMatch(
    /^design\.md: 2 findings in \d+ slides \(1 overflow note, 1 diagram error\)$/,
  );
  // Why: a CI step fails on a non-zero exit, and 1 is kept apart from 2 so a
  // broken run is never read as "the document has findings".
  expect(run.code).toBe(1);
});

test("a document whose slides all fit passes with exit 0", async ({}, info) => {
  // Why: a check that fails clean documents gets switched off. The drawable
  // diagram is here so "diagram present" is not what the check reports.
  const dir = fixture(info.outputPath(), "clean.md", CLEAN_DOC);
  const run = await check(["clean.md"], dir);

  expect(run.stdout).toBe("clean.md: no findings in 3 slides\n");
  expect(run.stderr).toBe("");
  expect(run.code).toBe(0);
});

test("the JSON form carries the same findings for a script to read", async ({}, info) => {
  const dir = fixture(info.outputPath(), "design.md", FINDINGS_DOC);
  const run = await check(["--format", "json", "design.md"], dir);

  const report = JSON.parse(run.stdout) as {
    findings: number;
    files: {
      file: string;
      slides: number;
      findings: { kind: string; address: string; title: string; line: number; message: string }[];
    }[];
  };
  expect(report.findings).toBe(2);
  expect(report.files).toHaveLength(1);
  expect(report.files[0]?.file).toBe("design.md");
  expect(report.files[0]?.findings.map(({ kind, title, line }) => ({ kind, title, line }))).toEqual(
    [
      { kind: "overflow-note", title: "Tall code", line: TALL_CODE_LINE },
      { kind: "diagram-error", title: "Broken diagram", line: BROKEN_DIAGRAM_LINE },
    ],
  );
  expect(report.files[0]?.findings[1]?.address).toBe("broken-diagram/1");
  expect(run.code).toBe(1);
});

test("the GitHub form prints one annotation per finding, on the section's line", async ({}, info) => {
  // Why: GitHub shows a workflow command with a file and a line on the pull
  // request's diff, which is where the author of the change is looking.
  const dir = fixture(info.outputPath(), "design.md", FINDINGS_DOC);
  const run = await check(["--format", "github", "design.md"], dir);

  const lines = run.stdout.trimEnd().split("\n");
  expect(lines[0]).toMatch(
    new RegExp(
      `^::error file=design\\.md,line=${TALL_CODE_LINE},title=docwalk overflow note \\(tall-code/\\d\\)::Does not fit`,
    ),
  );
  expect(lines[1]).toMatch(
    new RegExp(
      `^::error file=design\\.md,line=${BROKEN_DIAGRAM_LINE},title=docwalk diagram error \\(broken-diagram/1\\)::Diagram error`,
    ),
  );
  expect(run.code).toBe(1);
});

test("a document that names another host makes no request to it", async ({}, info) => {
  // Why: the check runs on pull requests from anyone, so a document must not
  // be able to make the CI machine call out (rules 5 and 8). The "remote"
  // host is a server of this test's own; it counts what reaches it. An image
  // is the request Markdown can ask for; the script and the handler are what
  // a hostile author would add to get past the image rule.
  const hits: string[] = [];
  const remote = createServer((request, response) => {
    hits.push(request.url ?? "");
    response.writeHead(200, { "content-type": "image/png" }).end();
  });
  await new Promise<void>((resolve) => remote.listen(0, "127.0.0.1", resolve));
  const { port } = remote.address() as { port: number };
  const host = `http://127.0.0.1:${port}`;
  const dir = fixture(
    info.outputPath(),
    "remote.md",
    [
      "# Remote fixture",
      "",
      "## Picture",
      "",
      `![chart](${host}/chart.png)`,
      "",
      `<img src="${host}/raw.png" onerror="fetch('${host}/onerror')">`,
      "",
      `<script>fetch("${host}/script")</script>`,
      "",
    ].join("\n"),
  );
  try {
    const run = await check(["--format", "json", "remote.md"], dir);
    const report = JSON.parse(run.stdout) as {
      files: { imagesNotLoaded: number; blockedRequests: string[] }[];
    };

    expect(hits).toEqual([]);
    // The page did not even try: the app kept both images as placeholders,
    // so the check's own block had nothing to stop.
    expect(report.files[0]?.blockedRequests).toEqual([]);
    // Why: an image that was not loaded was not measured, and the report says so.
    expect(report.files[0]?.imagesNotLoaded).toBe(2);
    expect(run.code).toBe(0);
  } finally {
    remote.close();
  }
});

test("a document too long for a share link is still checked", async ({}, info) => {
  // Why: the document enters as the draft, not as a `#doc=` link, because a
  // link stops at 60,000 characters and long documents are where overflow
  // hides. Random hex does not compress, so this one would need a longer link.
  let seed = 7;
  const word = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return (seed >>> 8).toString(16);
  };
  const paragraph = () => Array.from({ length: 60 }, word).join(" ");
  const sections = Array.from(
    { length: 120 },
    (_, i) => `## Part ${i + 1}\n\n${paragraph()}\n\n${paragraph()}\n\n${paragraph()}\n`,
  );
  const markdown = `# Long fixture\n\n${sections.join("\n")}`;
  expect(docLink(markdown).length, "the fixture must not fit a link").toBeGreaterThan(60_000);
  const dir = fixture(info.outputPath(), "long.md", markdown);
  const run = await check(["long.md"], dir);

  expect(run.stdout).toBe("long.md: no findings in 121 slides\n");
  expect(run.code).toBe(0);
});

test("a path that cannot be read is a usage error, not a finding", async ({}, info) => {
  const dir = fixture(info.outputPath(), "clean.md", CLEAN_DOC);
  const run = await check(["missing.md"], dir);

  expect(run.stdout).toBe("");
  expect(run.stderr).toContain("missing.md");
  expect(run.code).toBe(2);
});
