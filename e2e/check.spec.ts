import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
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

/**
 * Twenty nodes in a row: fitted to the slide's width, the diagram falls well
 * below the readable scale, so its slide carries the "too small to read" note.
 */
const WIDE_DIAGRAM = [
  "```mermaid",
  "flowchart LR",
  ...Array.from({ length: 20 }, (_, i) => `  n${i}[Step ${i}]`),
  ...Array.from({ length: 19 }, (_, i) => `  n${i} --> n${i + 1}`),
  "```",
].join("\n");

const TALL_CODE = Array.from({ length: 60 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");

/**
 * A code block stays whole (rule 3), and sixty lines are taller than an
 * empty slide, so its page must carry an overflow note. The second diagram's
 * arrow has no target, so Mermaid cannot draw it. The last diagram is drawn
 * but too small to read at slide size: a warning, not an error (decision 188).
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
  "## Text then code",
  "",
  "A paragraph that fits, ahead of a block that does not.",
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
  "## Wide diagram",
  "",
  WIDE_DIAGRAM,
  "",
].join("\n");
/** The line of the fence that opens the first block under `heading` (decision 261). */
const fenceUnder = (heading: string) => {
  const lines = FINDINGS_DOC.split("\n");
  const from = lines.indexOf(heading);
  return lines.findIndex((line, i) => i > from && line.startsWith("```")) + 1;
};
const TALL_CODE_LINE = fenceUnder("## Tall code");
// Not the paragraph above it, which fits, and not the section's heading.
const TEXT_THEN_CODE_LINE = fenceUnder("## Text then code");
const BROKEN_DIAGRAM_LINE = fenceUnder("## Broken diagram");
const WIDE_DIAGRAM_LINE = fenceUnder("## Wide diagram");

const CLEAN_DOC =
  "# Clean fixture\n\n## One\n\nA short paragraph.\n\n## Two\n\n```mermaid\nflowchart LR\n  A --> B\n```\n";

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the bin with `args` from `cwd` and waits for it to exit. */
function check(args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): Promise<Run> {
  expect(existsSync(BIN), "build docwalk-check first (pnpm build)").toBe(true);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(BIN), ...args], {
      cwd,
      env: { ...process.env, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

/** Writes `markdown` as `name` into the running test's own folder and returns that folder. */
function fixture(name: string, markdown: string): string {
  const dir = test.info().outputPath();
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}`, markdown);
  return dir;
}

test("a slide that does not fit and a diagram that cannot be drawn fail the check, each at its address", async () => {
  // Why: the team needs to know which slide to fix, in the form a docwalk
  // link takes (rule 7), and which block of the file causes it (decision 261).
  const dir = fixture("design.md", FINDINGS_DOC);
  const run = await check(["design.md"], dir);

  expect(run.stderr).toBe("");
  const lines = run.stdout.trimEnd().split("\n");
  expect(lines).toHaveLength(5);
  // The block cannot be cut, so it stays on its section's only page and overhangs it.
  expect(lines[0]).toMatch(
    new RegExp(
      `^design\\.md:${TALL_CODE_LINE}  error  overflow note  tall-code/1  Does not fit: \\d+ px too tall`,
    ),
  );
  // Here the paragraph keeps page 1 and the block is the page after it: the
  // address names the page that overflows, not only the section.
  expect(lines[1]).toMatch(
    new RegExp(
      `^design\\.md:${TEXT_THEN_CODE_LINE}  error  overflow note  text-then-code/2  Does not fit: \\d+ px too tall`,
    ),
  );
  expect(lines[2]).toMatch(
    new RegExp(
      `^design\\.md:${BROKEN_DIAGRAM_LINE}  error  diagram error  broken-diagram/1  This diagram could not be rendered: `,
    ),
  );
  // Listed, so the author sees it, but it does not fail the run (decision 188).
  expect(lines[3]).toBe(
    `design.md:${WIDE_DIAGRAM_LINE}  warning  overflow note  wide-diagram/1  1 diagram is too small to read here. Click to open full screen.`,
  );
  expect(lines[4]).toBe("design.md: 3 errors, 1 warning in 8 slides");
  // Why: a CI step fails on a non-zero exit, and 1 is kept apart from 2 so a
  // broken run is never read as "the document has findings".
  expect(run.code).toBe(1);
});

test("a diagram too small to read is a warning: exit 0, and exit 1 with --strict", async () => {
  // Why: the owner's rule (decision 188). A small diagram can still be read
  // by opening it full screen, so it must not block a pull request unless
  // the team asks for that with --strict.
  const dir = fixture("small.md", `# Small fixture\n\n## Pipeline\n\n${WIDE_DIAGRAM}\n`);
  const run = await check(["small.md"], dir);

  expect(run.stdout).toBe(
    [
      "small.md:5  warning  overflow note  pipeline/1  1 diagram is too small to read here. Click to open full screen.",
      "small.md: 1 warning in 2 slides",
      "",
    ].join("\n"),
  );
  expect(run.stderr).toBe("");
  expect(run.code).toBe(0);

  const strict = await check(["--strict", "small.md"], dir);
  expect(strict.stdout).toBe(run.stdout);
  expect(strict.code).toBe(1);
});

test("a document whose slides all fit passes with exit 0", async () => {
  // Why: a check that fails clean documents gets switched off. The drawable
  // diagram is here so "diagram present" is not what the check reports.
  const dir = fixture("clean.md", CLEAN_DOC);
  const run = await check(["clean.md"], dir);

  expect(run.stdout).toBe("clean.md: no findings in 3 slides\n");
  expect(run.stderr).toBe("");
  expect(run.code).toBe(0);
});

test("the JSON form carries the same findings for a script to read", async () => {
  const dir = fixture("design.md", FINDINGS_DOC);
  const run = await check(["--format", "json", "design.md"], dir);

  const report = JSON.parse(run.stdout) as {
    findings: number;
    errors: number;
    warnings: number;
    files: {
      file: string;
      slides: number;
      findings: {
        kind: string;
        severity: string;
        address: string;
        title: string;
        line: number;
        message: string;
      }[];
    }[];
  };
  expect(report.findings).toBe(4);
  expect(report.errors).toBe(3);
  expect(report.warnings).toBe(1);
  expect(report.files).toHaveLength(1);
  expect(report.files[0]?.file).toBe("design.md");
  expect(
    report.files[0]?.findings.map(({ kind, severity, title, line }) => ({
      kind,
      severity,
      title,
      line,
    })),
  ).toEqual([
    { kind: "overflow-note", severity: "error", title: "Tall code", line: TALL_CODE_LINE },
    {
      kind: "overflow-note",
      severity: "error",
      title: "Text then code",
      line: TEXT_THEN_CODE_LINE,
    },
    {
      kind: "diagram-error",
      severity: "error",
      title: "Broken diagram",
      line: BROKEN_DIAGRAM_LINE,
    },
    { kind: "overflow-note", severity: "warning", title: "Wide diagram", line: WIDE_DIAGRAM_LINE },
  ]);
  expect(report.files[0]?.findings.map((f) => f.address)).toEqual([
    "tall-code/1",
    "text-then-code/2",
    "broken-diagram/1",
    "wide-diagram/1",
  ]);
  expect(run.code).toBe(1);
});

test("the GitHub form prints one annotation per finding, on the block's line", async () => {
  // Why: GitHub shows a workflow command with a file and a line on the pull
  // request's diff, which is where the author of the change is looking.
  const dir = fixture("design.md", FINDINGS_DOC);
  const run = await check(["--format", "github", "design.md"], dir);

  const lines = run.stdout.trimEnd().split("\n");
  expect(lines[0]).toMatch(
    new RegExp(
      `^::error file=design\\.md,line=${TALL_CODE_LINE},title=docwalk overflow note \\(tall-code/1\\)::Does not fit`,
    ),
  );
  expect(lines[2]).toMatch(
    new RegExp(
      `^::error file=design\\.md,line=${BROKEN_DIAGRAM_LINE},title=docwalk diagram error \\(broken-diagram/1\\)::This diagram could not be rendered`,
    ),
  );
  expect(lines[3]).toBe(
    `::warning file=design.md,line=${WIDE_DIAGRAM_LINE},title=docwalk overflow note (wide-diagram/1)::1 diagram is too small to read here. Click to open full screen.`,
  );
  expect(lines).toHaveLength(4);
  expect(run.code).toBe(1);
});

test("a document that names another host makes no request to it", async () => {
  // Why: the check runs on pull requests from anyone, so a document must not
  // be able to make the CI machine call out (rules 5 and 8). An image is the
  // request Markdown can ask for; the script and the handler are what a
  // hostile author would add to get past the image rule.
  //
  // Two hosts, because one proof alone is weak. The first is a server of this
  // test's own that counts what reaches it; it speaks http, which the app's
  // content security policy refuses for images anyway. The second is an https
  // address, the kind the policy lets through: the bin lists every request
  // the page tried on another origin, so that list must stay empty. (With the
  // app's "always load remote images" setting forced on, the list named this
  // address four times.)
  const hits: string[] = [];
  const remote = createServer((request, response) => {
    hits.push(request.url ?? "");
    response.writeHead(200, { "content-type": "image/png" }).end();
  });
  await new Promise<void>((resolve) => remote.listen(0, "127.0.0.1", resolve));
  const { port } = remote.address() as { port: number };
  const host = `http://127.0.0.1:${port}`;
  const dir = fixture(
    "remote.md",
    [
      "# Remote fixture",
      "",
      "## Picture",
      "",
      `![chart](${host}/chart.png)`,
      "",
      "![secure chart](https://images.example.invalid/chart.png)",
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
    expect(report.files[0]?.blockedRequests).toEqual([]);
    expect(run.stderr).toBe("");
    // Why: an image that was not loaded was not measured, and the report says so.
    expect(report.files[0]?.imagesNotLoaded).toBe(3);
    expect(run.code).toBe(0);
  } finally {
    remote.close();
  }
});

/** An SVG image of `width` by `height` px: it has a natural size, like a PNG, and is one line of text. */
const picture = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#888"/></svg>`;

test("an image whose file does not answer is reported as not measured", async () => {
  // Why: the deck opens without it after 5 s (decision 223), and a check that then said
  // nothing would pass a slide it never measured. A folder on a network drive can hang so.
  const dir = fixture("stuck.md", "## Chart\n\n![Queue length](stuck.svg)\n");
  writeFileSync(`${dir}/stuck.svg`, picture(400, 1600));
  writeFileSync(
    `${dir}/hang.mjs`,
    `import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { PassThrough } from "node:stream";
    const read = fs.createReadStream;
    fs.createReadStream = (file, ...rest) =>
      String(file).endsWith("stuck.svg") ? new PassThrough() : read(file, ...rest);
    syncBuiltinESMExports();`,
  );
  const run = await check(["--format", "json", "stuck.md"], dir, {
    NODE_OPTIONS: `--import ${pathToFileURL(`${dir}/hang.mjs`).href}`,
  });
  const report = JSON.parse(run.stdout) as { files: { imagesNotLoaded: number }[] };
  expect(report.files[0]?.imagesNotLoaded).toBe(1);
});

test("an image next to the document loads, so a slide it makes too tall is reported", async () => {
  // Why: a design doc keeps its screenshots and charts beside it, and an
  // image is often what makes a slide too tall. Measured without it, the
  // slide fits and the check passes a talk that overflows (decision 188).
  // The 1600 px picture overflows only once it has loaded: its alt text
  // alone fits.
  const dir = test.info().outputPath();
  mkdirSync(`${dir}/docs/img`, { recursive: true });
  writeFileSync(`${dir}/docs/img/tall.svg`, picture(400, 1600));
  writeFileSync(
    `${dir}/docs/images.md`,
    "# Images fixture\n\n## Tall picture\n\n![a tall chart](img/tall.svg)\n",
  );
  const run = await check(["--format", "json", "docs/images.md"], dir);

  const report = JSON.parse(run.stdout) as {
    files: {
      findings: { severity: string; address: string; message: string }[];
      imagesNotLoaded: number;
      blockedRequests: string[];
    }[];
  };
  const [file] = report.files;
  expect(file?.findings.map(({ severity, address }) => ({ severity, address }))).toEqual([
    { severity: "error", address: "tall-picture/1" },
  ]);
  expect(file?.findings[0]?.message).toMatch(/^Does not fit: \d+ px too tall/);
  expect(file?.imagesNotLoaded).toBe(0);
  // Rule 8: the image came from this machine, and nothing else was asked for.
  expect(file?.blockedRequests).toEqual([]);
  expect(run.stderr).toBe("");
  expect(run.code).toBe(1);
});

test("an image outside the document's folder is not served, by `..`, an encoded slash or a symlink", async () => {
  // Why: the document comes from a pull request anyone can open. Its folder
  // is served so its own images load; a path that climbs out of it must not
  // reach the rest of the checkout or the machine. The picture outside is
  // tall, so serving it would have raised an overflow note.
  const dir = test.info().outputPath();
  mkdirSync(`${dir}/docs`, { recursive: true });
  writeFileSync(`${dir}/outside.svg`, picture(400, 1600));
  symlinkSync(`${dir}/outside.svg`, `${dir}/docs/link.svg`);
  writeFileSync(
    `${dir}/docs/escape.md`,
    [
      "# Escape fixture",
      "",
      "## Up",
      "",
      "![up](../outside.svg)",
      "",
      "## Encoded",
      "",
      "![encoded](..%2Foutside.svg)",
      "",
      "## Link",
      "",
      "![link](link.svg)",
      "",
    ].join("\n"),
  );
  const run = await check(["--format", "json", "docs/escape.md"], dir);

  const report = JSON.parse(run.stdout) as {
    files: { findings: unknown[]; imagesNotLoaded: number; blockedRequests: string[] }[];
  };
  expect(report.files[0]?.findings).toEqual([]);
  // Each of the three is counted as an image whose height was not measured.
  expect(report.files[0]?.imagesNotLoaded).toBe(3);
  expect(report.files[0]?.blockedRequests).toEqual([]);
  expect(run.code).toBe(0);
});

test("a document too long for a share link is still checked", async () => {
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
  const dir = fixture("long.md", markdown);
  const run = await check(["long.md"], dir);

  // Every section is at least one slide; how many pages each takes is the deck's business.
  const slides = Number(/^long\.md: no findings in (\d+) slides\n$/.exec(run.stdout)?.[1]);
  expect(slides).toBeGreaterThan(120);
  expect(run.code).toBe(0);
});

test("a list of accepted findings lets a known finding pass and nothing else", async () => {
  // Why: a team adopts the check on a document it cannot fix today (decision 262): the run
  // goes green, stays green through edits elsewhere, and still fails on a new finding.
  const dir = fixture("design.md", FINDINGS_DOC);
  const written = await check(["--write-accept", "ok.json", "design.md"], dir);
  expect(written.stderr).toBe("");
  expect(written.stdout).toBe("design.md: 4 accepted in 8 slides\n");
  expect(written.code).toBe(0);
  const list = readFileSync(`${dir}/ok.json`, "utf8");

  // Lines above and between move every finding; the list holds no line number.
  writeFileSync(
    `${dir}/design.md`,
    FINDINGS_DOC.replace("Fits on one slide.", "Fits on one slide.\n\nAnd so does this."),
  );
  const moved = await check(["--accept", "ok.json", "--strict", "design.md"], dir);
  expect(moved.stdout).toBe("design.md: 4 accepted in 8 slides\n");
  expect(moved.code).toBe(0);
  // Reading a list does not change it.
  expect(readFileSync(`${dir}/ok.json`, "utf8")).toBe(list);

  // A fixed block is named stale, and a new finding fails the run.
  const mended = FINDINGS_DOC.replace("  A -->\n", "  A --> B\n").replace(
    "## Wide diagram",
    "## New\n\n```mermaid\nflowchart LR\n  C -->\n```\n\n## Wide diagram",
  );
  writeFileSync(`${dir}/design.md`, mended);
  const changed = await check(["--accept", "ok.json", "design.md"], dir);
  const lines = changed.stdout.trimEnd().split("\n");
  expect(lines[0]).toMatch(/^design\.md:\d+  error  diagram error  new\/1  /);
  expect(lines[1]).toBe("design.md: 1 error, 3 accepted in 9 slides");
  expect(lines[2]).toMatch(
    /^design\.md: accepted finding no longer occurs: diagram error  broken-diagram\/1  /,
  );
  expect(lines).toHaveLength(3);
  expect(changed.code).toBe(1);
});

test("a list that is missing or malformed is a broken run, not an empty list", async () => {
  // Why: read as empty, a typo would fail every accepted finding, or pass none in silence.
  const dir = fixture("clean.md", CLEAN_DOC);
  writeFileSync(`${dir}/bad.json`, "{ not json");
  for (const name of ["absent.json", "bad.json"]) {
    const run = await check(["--accept", name, "clean.md"], dir);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain(name);
    expect(run.code).toBe(2);
  }
});

test("a path that cannot be read is a usage error, not a finding", async () => {
  const dir = fixture("clean.md", CLEAN_DOC);
  const run = await check(["missing.md"], dir);

  expect(run.stdout).toBe("");
  expect(run.stderr).toContain("missing.md");
  expect(run.code).toBe(2);
});
