import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAccepted, formatAcceptList, parseAcceptList, type Accepted } from "./accept.ts";
import { parseArgs, USAGE, type Options } from "./args.ts";
import { CheckError, MAX_DOCUMENT_BYTES, startChecker, type Checker } from "./render.ts";
import { exitCode, formatGithub, formatJson, formatText, type FileResult } from "./report.ts";

/** The bin: `docwalk-check [options] <file.md>...` (decision 180). */

const FORMATTERS = { text: formatText, json: formatJson, github: formatGithub };

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The list at `path`; a missing or malformed one is a broken run, never an empty list. */
function readAccepted(path: string): Accepted[] {
  try {
    return parseAcceptList(readFileSync(path, "utf8"));
  } catch (error) {
    throw new CheckError(`cannot use ${path} as a list of accepted findings: ${reason(error)}`);
  }
}

async function run(options: Options): Promise<number> {
  // Before the browser starts, so that a bad list fails at once.
  let accepted = options.accept === undefined ? null : readAccepted(options.accept);
  const documents = options.files.map((file) => {
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
    } catch (error) {
      throw new CheckError(`cannot read ${file}: ${reason(error)}`);
    }
    if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
      throw new CheckError(`${file} is larger than docwalk's 2 MB document limit`);
    }
    return { file, markdown: bytes.toString("utf8") };
  });

  let checker: Checker | null = null;
  const results: FileResult[] = [];
  try {
    for (const { file, markdown } of documents) {
      if (markdown === "") {
        // An empty file has no slides, and the app keeps no empty draft.
        results.push({ file, slides: 0, findings: [], imagesNotLoaded: 0, blockedRequests: [] });
        continue;
      }
      checker ??= await startChecker({
        appDir: fileURLToPath(new URL("./app/", import.meta.url)),
        level: options.level,
        timeoutMs: options.timeoutMs,
      });
      let result;
      try {
        result = await checker.check(markdown, dirname(resolve(file)));
      } catch (error) {
        if (error instanceof CheckError) throw new CheckError(`${file}: ${error.message}`);
        throw error;
      }
      for (const url of result.blockedRequests) {
        process.stderr.write(
          `docwalk-check: warning: ${file} tried to reach ${url}; the request was blocked\n`,
        );
      }
      results.push({ file, ...result });
    }
  } finally {
    await checker?.close();
  }
  if (options.writeAccept !== undefined) {
    // What was found now is what the list accepts, so the report shows it as accepted.
    const list = formatAcceptList(results);
    try {
      writeFileSync(options.writeAccept, list);
    } catch (error) {
      throw new CheckError(`cannot write ${options.writeAccept}: ${reason(error)}`);
    }
    accepted = parseAcceptList(list);
  }
  const report = accepted === null ? results : applyAccepted(results, accepted);
  process.stdout.write(FORMATTERS[options.format](report));
  return exitCode(report, options);
}

const parsed = parseArgs(process.argv.slice(2));
if (parsed.kind === "help") {
  process.stdout.write(USAGE);
} else if (parsed.kind === "error") {
  process.stderr.write(`docwalk-check: ${parsed.message}\n\n${USAGE}`);
  process.exitCode = 2;
} else {
  try {
    process.exitCode = await run(parsed.options);
  } catch (error) {
    process.stderr.write(`docwalk-check: ${reason(error)}\n`);
    process.exitCode = 2;
  }
}
