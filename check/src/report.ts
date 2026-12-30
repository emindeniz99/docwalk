/** What docwalk-check found and the three forms it prints (decision 180). */
import type { Accepted } from "./accept.ts";

export interface Finding {
  kind: "overflow-note" | "diagram-error";
  /**
   * An error fails the run. A warning is listed and fails it only under
   * `--strict`: a note that reports nothing but a diagram too small to read
   * (decision 188).
   */
  severity: "error" | "warning";
  /** The slide's address, `<section-id>/<n>` (rule 7). */
  address: string;
  /** The section's title. */
  title: string;
  /**
   * The source line of the block the finding is about, else where the slide's section starts
   * (decision 261); `null` when the deck knows neither.
   */
  line: number | null;
  /** The note as the slide shows it. */
  message: string;
}

export interface FileResult {
  /** The path as given on the command line. */
  file: string;
  slides: number;
  findings: Finding[];
  /** Blocked remote images and images with no file behind them: their height was not measured. */
  imagesNotLoaded: number;
  /** Addresses on another origin the page tried to reach; the check aborted each. */
  blockedRequests: string[];
  /** With a list of accepted findings (decision 262): the ones it took out of `findings`. */
  accepted?: Finding[];
  /** And its entries for this file that no finding matched. */
  stale?: Accepted[];
}

const KIND_NAMES = { "overflow-note": "overflow note", "diagram-error": "diagram error" } as const;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function imagesNotice(n: number): string {
  return n === 1
    ? "1 image was not loaded, so its height was not measured"
    : `${n} images were not loaded, so their height was not measured`;
}

const oneLine = (text: string) => text.replaceAll(/\s+/g, " ").trim();

const tally = (findings: readonly Finding[]) => ({
  errors: findings.filter((f) => f.severity === "error").length,
  warnings: findings.filter((f) => f.severity === "warning").length,
});

export function formatText(results: readonly FileResult[]): string {
  const lines: string[] = [];
  for (const { file, slides, findings, imagesNotLoaded, accepted = [], stale = [] } of results) {
    for (const f of findings) {
      const where = f.line === null ? file : `${file}:${f.line}`;
      const message = oneLine(f.message);
      lines.push(`${where}  ${f.severity}  ${KIND_NAMES[f.kind]}  ${f.address}  ${message}`);
    }
    const { errors, warnings } = tally(findings);
    const counts = [
      ...(errors > 0 ? [count(errors, "error")] : []),
      ...(warnings > 0 ? [count(warnings, "warning")] : []),
      ...(accepted.length > 0 ? [`${accepted.length} accepted`] : []),
    ];
    lines.push(`${file}: ${counts.join(", ") || "no findings"} in ${count(slides, "slide")}`);
    for (const { kind, address, note } of stale) {
      lines.push(
        `${file}: accepted finding no longer occurs: ${KIND_NAMES[kind]}  ${address}  ${oneLine(note)}`,
      );
    }
    if (imagesNotLoaded > 0) lines.push(`${file}: ${imagesNotice(imagesNotLoaded)}`);
  }
  return lines.map((line) => `${line}\n`).join("");
}

/** GitHub's escaping for a workflow command's message. */
const escapeData = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
/** And for a property value, where `:` and `,` also end the value. */
const escapeProperty = (text: string) =>
  escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

/** Workflow commands: GitHub shows each as an annotation on the pull request. */
export function formatGithub(results: readonly FileResult[]): string {
  const lines: string[] = [];
  for (const { file, findings, imagesNotLoaded, stale = [] } of results) {
    for (const f of findings) {
      const properties = [
        `file=${escapeProperty(file)}`,
        ...(f.line === null ? [] : [`line=${f.line}`]),
        `title=${escapeProperty(`docwalk ${KIND_NAMES[f.kind]} (${f.address})`)}`,
      ];
      lines.push(`::${f.severity} ${properties.join(",")}::${escapeData(f.message)}`);
    }
    for (const { kind, address, note } of stale) {
      const message = `Accepted finding no longer occurs: ${KIND_NAMES[kind]} at ${address}: ${note}`;
      lines.push(
        `::notice file=${escapeProperty(file)},title=docwalk-check::${escapeData(message)}`,
      );
    }
    if (imagesNotLoaded > 0) {
      lines.push(
        `::notice file=${escapeProperty(file)},title=docwalk-check::${imagesNotice(imagesNotLoaded)}`,
      );
    }
  }
  return lines.map((line) => `${line}\n`).join("");
}

export function formatJson(results: readonly FileResult[]): string {
  const all = results.flatMap((r) => r.findings);
  const listed = results.some((r) => r.accepted !== undefined);
  const report = {
    findings: all.length,
    ...tally(all),
    ...(listed
      ? {
          accepted: results.flatMap((r) => r.accepted ?? []).length,
          stale: results.flatMap((r) => r.stale ?? []).length,
        }
      : {}),
    files: results,
  };
  return `${JSON.stringify(report, null, 2)}\n`;
}

/**
 * 1 when any file has an error, or a warning under `--strict`; 0 otherwise.
 * 2 is the caller's, for a run that broke.
 */
export function exitCode(results: readonly FileResult[], options: { strict: boolean }): 0 | 1 {
  const { errors, warnings } = tally(results.flatMap((r) => r.findings));
  return errors > 0 || (options.strict && warnings > 0) ? 1 : 0;
}
