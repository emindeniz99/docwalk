/**
 * The attribute that holds a block's source line on a slide (decision 261). The renderer writes it
 * (toHtml.ts), docwalk-check reads it through the note a page carries (deck/measure.ts) and no
 * export keeps it (export/pages.ts).
 */
export const SOURCE_LINE_ATTR = "data-docwalk-line";
