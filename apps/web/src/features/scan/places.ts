import {
  positionFromOcrLines,
  stackStrips,
  type ItemPosition,
  type OcrPage,
  type PagePoint,
  type StripPlacement,
} from '@balance/core';

/**
 * Where one reading found its lines. Photo numbers are 0-based places in the photo list. Display
 * data only: no money rule reads it. In memory only; the saved expense keeps its own stored form
 * (`stored-pictures.ts`).
 */
export interface ScanPlaces {
  /** By draft item index: where the item was read, or null. */
  items: readonly (ItemPosition | null)[];
  /** The strips in receipt order with their top in the joined view (in strip widths). */
  placements: readonly StripPlacement[];
  /** The bottom of the totals block, or null when the reader found no total. */
  totalsEnd: PagePoint | null;
}

/**
 * Places of the plain reader on lines of several photos joined in list order: each item takes
 * the box of its lines on the first photo among them. Strips are stacked in list order (no
 * overlap was measured on this path), and the totals end is the highest one in that order.
 */
export function joinedPlaces(
  photos: readonly { photo: number; page: OcrPage }[],
  itemLines: readonly (readonly number[])[],
  totalsEnds: readonly (number | null)[],
): ScanPlaces {
  const lines = photos.flatMap(({ photo, page }) =>
    page.lines.map((line) => ({ photo, line, width: page.width ?? 0, height: page.height ?? 0 })),
  );
  const items = itemLines.map((indexes) =>
    positionFromOcrLines(indexes, (i) => {
      const at = lines[i];
      return at === undefined
        ? null
        : { page: at.photo, box: at.line.bbox ?? null, width: at.width, height: at.height };
    }),
  );
  const shapes = photos.flatMap((p) => {
    const w = p.page.width ?? 0;
    const h = p.page.height ?? 0;
    return w > 0 && h > 0 ? [{ page: p.photo, aspect: h / w }] : [];
  });
  let totalsEnd: PagePoint | null = null;
  for (const [k, p] of photos.entries()) {
    const y = totalsEnds[k] ?? null;
    if (y !== null) {
      totalsEnd = { page: p.photo, y };
      break;
    }
  }
  return { items, placements: stackStrips(shapes), totalsEnd };
}

/** Places of one photo read by the plain parser (photo 0). */
export function onePhotoPlaces(
  items: readonly (ItemPosition | null)[],
  page: OcrPage,
  totalsEnd: number | null,
): ScanPlaces {
  const w = page.width ?? 0;
  const h = page.height ?? 0;
  return {
    items,
    placements: w > 0 && h > 0 ? [{ page: 0, top: 0 }] : [],
    totalsEnd: totalsEnd === null ? null : { page: 0, y: totalsEnd },
  };
}
