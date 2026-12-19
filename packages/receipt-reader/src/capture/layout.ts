import { at } from '@balance/core';
/*
 * Where each photo of a receipt goes in the joined preview (02 Architecture 13.3). Pure. The
 * preview is for the member only: it places the photos one under another by the travel that the
 * camera measured, with no blending. The reader still reads each photo on its own.
 */

/** One photo of the preview: its height in the preview, and how far it is below the one before. */
export interface PreviewPiece {
  readonly height: number;
  /**
   * Travel from the photo before, as a share of that photo's height, or null when it was not
   * measured (a photo taken by hand after the overlap was lost).
   */
  readonly advance: number | null;
}

/** Top of each photo and the height of the whole preview. */
export interface PreviewLayout {
  readonly tops: readonly number[];
  readonly height: number;
}

/**
 * The tops of the photos: each one `advance` of the height of the one before it below that one.
 * A travel that is unknown, or out of 0 to 1, uses `defaultAdvance` (or is kept within 0 to 1).
 */
export function previewLayout(
  pieces: readonly PreviewPiece[],
  defaultAdvance: number,
): PreviewLayout {
  const tops: number[] = [];
  let top = 0;
  let bottom = 0;
  pieces.forEach((piece, i) => {
    if (i > 0) {
      const before = at(pieces, i - 1);
      const advance = piece.advance ?? defaultAdvance;
      top += Math.max(0, Math.min(1, advance)) * before.height;
    }
    tops.push(Math.round(top));
    bottom = Math.max(bottom, top + piece.height);
  });
  return { tops, height: Math.round(bottom) };
}
