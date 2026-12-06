import {
  positionFromOcrLines,
  stackStrips,
  type ItemPosition,
  type OcrPage,
  type PagePoint,
  type StripPlacement,
} from '@balance/core';

/*
 * Where a reading found its lines (02 Architecture 13.5): for each draft item the photo and the
 * box of the whole printed item on that photo's processed picture, where each processed strip sits
 * in the joined view, and the bottom of the totals block. Display data only: no money rule reads
 * it. In memory only, with the reading; never stored as such (the saved expense keeps its own
 * stored form, `stored-pictures.ts`).
 */

/** Where one reading found its lines. Photo numbers are 0-based places in the photo list. */
export interface ScanPlaces {
  /** By draft item index: where the item was read, or null. */
  items: readonly (ItemPosition | null)[];
  /** The strips in receipt order with their top in the joined view (in strip widths). */
  placements: readonly StripPlacement[];
  /** The bottom of the totals block, or null when the reader found no total. */
  totalsEnd: PagePoint | null;
}

export const noPlaces: ScanPlaces = { items: [], placements: [], totalsEnd: null };

/** True when at least one item has a position. */
export function hasPositions(places: ScanPlaces | null | undefined): boolean {
  return places != null && places.items.some((p) => p !== null);
}

/** One photo that the plain path joined: its 0-based place in the list and its sized page. */
export interface JoinedPhoto {
  photo: number;
  page: OcrPage;
}

/**
 * Places of the plain reader on lines of several photos joined in list order: each item takes
 * the box of its lines on the first photo among them. Strips are stacked in list order (no
 * overlap was measured on this path), and the totals end is the highest one in that order.
 */
export function joinedPlaces(
  photos: readonly JoinedPhoto[],
  itemLines: readonly (readonly number[])[],
  totalsEnds: readonly (number | null)[],
): ScanPlaces {
  const at: { photo: number; index: number; width: number; height: number }[] = [];
  for (const p of photos) {
    p.page.lines.forEach((_, index) =>
      at.push({ photo: p.photo, index, width: p.page.width ?? 0, height: p.page.height ?? 0 }),
    );
  }
  const items = itemLines.map((indexes) =>
    positionFromOcrLines(indexes, (i) => {
      const where = at[i];
      if (where === undefined) return null;
      const line = photos.find((p) => p.photo === where.photo)?.page.lines[where.index];
      return line === undefined
        ? null
        : { page: where.photo, box: line.bbox ?? null, width: where.width, height: where.height };
    }),
  );
  const shapes = photos.flatMap((p) => {
    const w = p.page.width ?? 0;
    const h = p.page.height ?? 0;
    return w > 0 && h > 0 ? [{ page: p.photo, aspect: h / w }] : [];
  });
  const placements = stackStrips(shapes);
  let totalsEnd: PagePoint | null = null;
  photos.forEach((p, k) => {
    const y = totalsEnds[k] ?? null;
    if (totalsEnd === null && y !== null) totalsEnd = { page: p.photo, y };
  });
  return { items, placements, totalsEnd };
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
