/**
 * Heading text in docwalk's chrome, marked as being in the document's
 * language, which docwalk does not know (`lang=""`), rather than inheriting
 * the UI's. The breadcrumb is uppercased by CSS, and under a Turkish UI an
 * English "Ledgerline" would otherwise become "LEDGERLİNE" (dotted İ).
 */
export function documentText(text: string): HTMLElement {
  const span = document.createElement("span");
  span.lang = "";
  span.textContent = text;
  return span;
}

/**
 * A breadcrumb's path. Each name stands in a direction of its own (decision 266), so an Arabic
 * one reads from the right and the order of the path stays.
 */
export function documentPath(names: readonly string[]): HTMLElement {
  const span = documentText("");
  names.forEach((name, i) => {
    if (i > 0) span.append(" › ");
    span.append(isolate(name));
  });
  return span;
}

/**
 * A message that names a section, as nodes: the name in a direction of its own (decision 266).
 * Run together with the sentence, an Arabic name took the number after it to its other side.
 */
export function namingSection(format: (name: string) => string, name: string): (string | Node)[] {
  const [before = "", after = ""] = format("\uE000").split("\uE000");
  return [before, isolate(name), after];
}

function isolate(name: string): HTMLElement {
  const bdi = document.createElement("bdi");
  bdi.textContent = name;
  return bdi;
}
