/** The command line of docwalk-check (decision 180). */

export const FORMATS = ["text", "json", "github"] as const;
export type Format = (typeof FORMATS)[number];

export interface Options {
  files: string[];
  format: Format;
  /** What the app's `?level=` takes: `auto`, one heading depth, or a list. */
  level: string;
  timeoutMs: number;
  /** Warnings fail the run too (decision 188). */
  strict: boolean;
  /** A list of accepted findings to read (decision 262). */
  accept?: string;
  /** Where to write the current findings as such a list. */
  writeAccept?: string;
}

export type Parsed =
  | { kind: "run"; options: Options }
  | { kind: "help" }
  | { kind: "error"; message: string };

export const USAGE = `Usage: docwalk-check [options] <file.md>...

Renders each Markdown file with docwalk's own pagination in headless
Chromium and reports every slide that carries an overflow note or a diagram
that could not be drawn.

Options:
  --format <text|json|github>  output form (default: text)
  --level <auto|1-6|1,3>       slide level, as the app's ?level= (default: auto)
  --timeout <seconds>          longest wait for one document (default: 60)
  --strict                     fail on warnings too
  --accept <file>              list of accepted findings that do not fail the run
  --write-accept <file>        write the current findings to that list
  -h, --help                   show this text

A diagram too small to read at slide size is a warning; a slide whose
content does not fit and a diagram that cannot be drawn are errors.

Exit codes: 0 no errors (warnings allowed unless --strict), 1 errors, or
warnings with --strict, 2 usage or render error.
`;

const VALUED = ["--format", "--level", "--timeout", "--accept", "--write-accept"];
const LEVEL = /^(auto|[1-6](,[1-6])*)$/;
const isFormat = (value: string): value is Format => (FORMATS as readonly string[]).includes(value);

const error = (message: string): Parsed => ({ kind: "error", message });

export function parseArgs(argv: readonly string[]): Parsed {
  const options: Options = {
    files: [],
    format: "text",
    level: "auto",
    timeoutMs: 60_000,
    strict: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") {
      options.files.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "--help" || arg === "-h") return { kind: "help" };
    if (arg === "--strict") {
      options.strict = true;
      continue;
    }
    if (!arg.startsWith("-")) {
      options.files.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const name = equals < 0 ? arg : arg.slice(0, equals);
    if (name === "--strict") return error("--strict takes no value");
    if (!VALUED.includes(name)) return error(`unknown option ${name}`);
    const value = equals < 0 ? argv[++i] : arg.slice(equals + 1);
    if (value === undefined) return error(`${name} needs a value`);
    if (name === "--accept") {
      options.accept = value;
    } else if (name === "--write-accept") {
      options.writeAccept = value;
    } else if (name === "--format") {
      if (!isFormat(value)) return error(`--format takes ${FORMATS.join(", ")}; got ${value}`);
      options.format = value;
    } else if (name === "--level") {
      if (!LEVEL.test(value)) return error(`--level takes auto, 1 to 6 or a list like 1,3`);
      options.level = value;
    } else {
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds <= 0) {
        return error(`--timeout takes a number of seconds above 0; got ${value}`);
      }
      options.timeoutMs = seconds * 1000;
    }
  }
  if (options.files.length === 0) return error("no file to check");
  return { kind: "run", options };
}
