/**
 * Exports (decision 9). All of them work from the rendered, paginated slides
 * (the same pages the audience sees), entirely in the browser.
 *
 * - PDF: the browser's print dialog with print CSS, one 16:9 slide per page.
 * - HTML: one self-contained file (styles inlined, diagrams as inline SVG,
 *   no scripts, no remote requests) that opens offline and prints well.
 * - PowerPoint: one `.pptx` with the same picture on each slide (decision 207).
 * - PNG: one image per slide, zipped only if the browser lacks multi-file
 *   download; otherwise sequential downloads.
 *
 * All draw a slide's saved marks over it when the slide carries them.
 * Speaker notes reach two jobs only: the print and the PowerPoint file that
 * ask for them.
 * The print view and the HTML file number their slide pages (decision 181).
 */

import type { SavedStroke } from "../annotate/savedMarks";

export interface ExportSlide {
  address: string;
  title: string;
  /** The rendered slide element (a clone the exporter may mutate). */
  element: HTMLElement;
  /** The slide's saved marks (decision 105), drawn over the page. */
  marks?: readonly SavedStroke[];
  /**
   * The section's speaker notes (decision 79) as plain strings, set on the
   * section's last page only. Only the print view and the PowerPoint file
   * with notes carry them (decisions 114, 207); the HTML file and the PNGs
   * never do. PowerPoint puts them on each of the section's slides (263).
   */
  notes?: readonly string[];
}

export interface ExportOptions {
  title: string;
  slides: ExportSlide[];
  /** Slide size in CSS px (the deck's 1280x720). */
  size: { width: number; height: number };
  /**
   * Print `title` in the footer of each slide page (decision 181). Only the
   * print view and the HTML file have a footer, on every slide page but the
   * cover (decision 188); it always holds the number.
   */
  footer?: boolean;
  /**
   * Write `n / total` on each PNG image (decision 250), where the print view
   * writes it: the cover and a whiteboard page get none. The title never goes
   * on an image, and PowerPoint numbers its own slides.
   */
  numbers?: boolean;
  /**
   * Called, perhaps more than once, when a font or an image did not come and
   * the export went on without it (decision 221): the text is in a fallback
   * font, and a placeholder stands for the image.
   */
  onMissing?: () => void;
  /**
   * Called, perhaps more than once, when a picture the deck shows is not in the file
   * and exporting again changes nothing (decisions 243 and 248): its host does not let
   * it be read, it is neither a raster picture nor an SVG, or it would take the file
   * past its limit. Its alt text stands there.
   */
  onLeftOut?: () => void;
}
