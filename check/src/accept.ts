import { relative, resolve, sep } from "node:path";
import type { FileResult, Finding } from "./report.ts";

/**
 * The list of accepted findings (decision 262): findings a team has seen and lets pass. An entry
 * names its file, kind, slide address and note, and no line, so that an edit elsewhere in the
 * file changes nothing.
 */

export interface Accepted {
  file: string;
  kind: Finding["kind"];
  address: string;
  /** The finding's message, as the slide shows it. */
  note: string;
}

const VERSION = 1;
const KINDS = ["overflow-note", "diagram-error"] as const;

/** The path as the list spells it: from the folder the check runs in, with `/` on every system. */
const fileKey = (file: string) => relative(process.cwd(), resolve(file)).split(sep).join("/");

/**
 * How many pixels a slide overflows by depends on the machine's fonts, so a list written on one
 * machine would be stale on the next. The amounts are left out of the comparison.
 */
const comparable = (note: string) => note.replace(/\d+ px\b/g, "N px");

const key = (file: string, kind: string, address: string, note: string) =>
  JSON.stringify([fileKey(file), kind, address, comparable(note)]);

/**
 * Each file's findings without the accepted ones, which are listed beside them, and the entries
 * of the checked files that no finding matched. An entry accepts one finding.
 */
export function applyAccepted(
  results: readonly FileResult[],
  accepted: readonly Accepted[],
): (FileResult & { accepted: Finding[]; stale: Accepted[] })[] {
  const left = new Map<string, Accepted[]>();
  for (const entry of accepted) {
    const at = key(entry.file, entry.kind, entry.address, entry.note);
    left.set(at, [...(left.get(at) ?? []), entry]);
  }
  const applied = results.map((result) => {
    const findings: Finding[] = [];
    const taken: Finding[] = [];
    for (const finding of result.findings) {
      const at = key(result.file, finding.kind, finding.address, finding.message);
      (left.get(at)?.shift() ? taken : findings).push(finding);
    }
    return { ...result, findings, accepted: taken, stale: [] as Accepted[] };
  });
  // After every file, so that a file named twice takes its entries first and reports them once.
  const unused = [...left.values()].flat();
  for (const result of applied) {
    const file = fileKey(result.file);
    for (let i = unused.length - 1; i >= 0; i--) {
      if (fileKey(unused[i]!.file) === file) result.stale.unshift(...unused.splice(i, 1));
    }
  }
  return applied;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The list of everything these results found, in an order that does not depend on the run's. */
export function formatAcceptList(results: readonly FileResult[]): string {
  const entries: Accepted[] = results.flatMap((result) =>
    [...result.findings, ...(result.accepted ?? [])].map((f) => ({
      file: fileKey(result.file),
      kind: f.kind,
      address: f.address,
      note: f.message,
    })),
  );
  entries.sort(
    (a, b) =>
      compare(a.file, b.file) ||
      compare(a.address, b.address) ||
      compare(a.kind, b.kind) ||
      compare(a.note, b.note),
  );
  return `${JSON.stringify({ version: VERSION, accepted: entries }, null, 2)}\n`;
}

/** The entries of a list file's `text`; throws an `Error` that says what is wrong with it. */
export function parseAcceptList(text: string): Accepted[] {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Error("it is not JSON");
  }
  if (!isObject(list) || list["version"] !== VERSION || !Array.isArray(list["accepted"])) {
    throw new Error(`it is not {"version": ${VERSION}, "accepted": [...]}`);
  }
  return list["accepted"].map((entry: unknown, i) => {
    if (
      !isObject(entry) ||
      typeof entry["file"] !== "string" ||
      typeof entry["address"] !== "string" ||
      typeof entry["note"] !== "string" ||
      !KINDS.includes(entry["kind"] as Finding["kind"])
    ) {
      throw new Error(`entry ${i + 1} is not {"file", "kind", "address", "note"}`);
    }
    const { file, kind, address, note } = entry as unknown as Accepted;
    return { file, kind, address, note };
  });
}
