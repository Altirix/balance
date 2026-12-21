/*
 * Types of the receipt text parser (D33, 04 Algorithms section 3.10).
 */

/** A box in image pixels: left, top, right, bottom. */
export interface OcrBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface OcrLine {
  readonly text: string;
  /** 0 to 100. Absent when the engine gives none. */
  readonly confidence?: number | null;
  /** Position in the image. When every line has one, rows are rebuilt from the boxes. */
  readonly bbox?: OcrBox | null;
}

export interface OcrPage {
  readonly lines: readonly OcrLine[];
  /**
   * Size in pixels of the picture the engine read. With both, the layout reader gives each line
   * a position normalised to the picture (`LayoutLine.place`). Absent: no positions.
   */
  readonly width?: number;
  readonly height?: number;
}

/** Languages of the keyword tables. Add a value and a table file to add a language. */
export type ReceiptTextLocale = 'en';

/** Options of the layout reader. */
export interface ReceiptTextOptions {
  /** The group currency or the currency that the member chose. Sets the decimal places. */
  readonly currency: string;
  /** Language of the keyword table. */
  readonly locale: ReceiptTextLocale;
}
