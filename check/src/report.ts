/** What docwalk-check found and the three forms it prints (decision 180). */

export interface Finding {
  kind: "overflow-note" | "diagram-error";
  /** The slide's address, `<section-id>/<n>` (rule 7). */
  address: string;
  /** The section's title. */
  title: string;
  /** The source line where the slide's section starts, when the deck knows it. */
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

export function formatText(results: readonly FileResult[]): string {
  const lines: string[] = [];
  for (const { file, slides, findings, imagesNotLoaded } of results) {
    for (const f of findings) {
      const where = f.line === null ? file : `${file}:${f.line}`;
      const message = f.message.replaceAll(/\s+/g, " ").trim();
      lines.push(`${where}  ${KIND_NAMES[f.kind]}  ${f.address}  ${message}`);
    }
    if (findings.length === 0) {
      lines.push(`${file}: no findings in ${count(slides, "slide")}`);
    } else {
      const kinds = (["overflow-note", "diagram-error"] as const)
        .map((kind) => [kind, findings.filter((f) => f.kind === kind).length] as const)
        .filter(([, n]) => n > 0)
        .map(([kind, n]) => count(n, KIND_NAMES[kind]));
      lines.push(
        `${file}: ${count(findings.length, "finding")} in ${count(slides, "slide")} (${kinds.join(", ")})`,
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
  for (const { file, findings, imagesNotLoaded } of results) {
    for (const f of findings) {
      const properties = [
        `file=${escapeProperty(file)}`,
        ...(f.line === null ? [] : [`line=${f.line}`]),
        `title=${escapeProperty(`docwalk ${KIND_NAMES[f.kind]} (${f.address})`)}`,
      ];
      lines.push(`::error ${properties.join(",")}::${escapeData(f.message)}`);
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
  const findings = results.reduce((sum, r) => sum + r.findings.length, 0);
  return `${JSON.stringify({ findings, files: results }, null, 2)}\n`;
}

/** 0 when no file has a finding, 1 otherwise; 2 is the caller's, for a run that broke. */
export function exitCode(results: readonly FileResult[]): 0 | 1 {
  return results.some((r) => r.findings.length > 0) ? 1 : 0;
}
