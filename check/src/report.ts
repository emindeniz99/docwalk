/** What docwalk-check found and the three forms it prints (decision 180). */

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
}

const KIND_NAMES = { "overflow-note": "overflow note", "diagram-error": "diagram error" } as const;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function imagesNotice(n: number): string {
  return n === 1
    ? "1 image was not loaded, so its height was not measured"
    : `${n} images were not loaded, so their height was not measured`;
}

const tally = (findings: readonly Finding[]) => ({
  errors: findings.filter((f) => f.severity === "error").length,
  warnings: findings.filter((f) => f.severity === "warning").length,
});

export function formatText(results: readonly FileResult[]): string {
  const lines: string[] = [];
  for (const { file, slides, findings, imagesNotLoaded } of results) {
    for (const f of findings) {
      const where = f.line === null ? file : `${file}:${f.line}`;
      const message = f.message.replaceAll(/\s+/g, " ").trim();
      lines.push(`${where}  ${f.severity}  ${KIND_NAMES[f.kind]}  ${f.address}  ${message}`);
    }
    if (findings.length === 0) {
      lines.push(`${file}: no findings in ${count(slides, "slide")}`);
    } else {
      const { errors, warnings } = tally(findings);
      const counts = [
        ...(errors > 0 ? [count(errors, "error")] : []),
        ...(warnings > 0 ? [count(warnings, "warning")] : []),
      ];
      lines.push(`${file}: ${counts.join(", ")} in ${count(slides, "slide")}`);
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
  for (const { file, findings, imagesNotLoaded } of results) {
    for (const f of findings) {
      const properties = [
        `file=${escapeProperty(file)}`,
        ...(f.line === null ? [] : [`line=${f.line}`]),
        `title=${escapeProperty(`docwalk ${KIND_NAMES[f.kind]} (${f.address})`)}`,
      ];
      lines.push(`::${f.severity} ${properties.join(",")}::${escapeData(f.message)}`);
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
  const report = { findings: all.length, ...tally(all), files: results };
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
