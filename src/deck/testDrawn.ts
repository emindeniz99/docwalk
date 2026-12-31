/**
 * Where text is drawn, for tests of direction (decisions 234 and 266): an attribute says what
 * was asked for, the rectangles say the order the reader sees.
 */

/** The first rectangle of `words`, inside one run of text under `el`. */
export function drawn(el: Element, words: string): DOMRect {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent!.indexOf(words);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + words.length);
    return range.getClientRects()[0]!;
  }
  throw new Error(`no ${words}`);
}

/** `words` in the order they are drawn under `el`, from the right: the order they are read. */
export function fromRight(el: Element, words: readonly string[]): string[] {
  return words.toSorted((a, b) => drawn(el, b).left - drawn(el, a).left);
}
