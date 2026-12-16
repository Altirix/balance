import {
  stackStrips,
  type ItemPosition,
  type NormBox,
  type OcrLine,
  type OcrPage,
  type PagePoint,
} from '@balance/core';
import type { ScanPlaces } from '../places';

/*
 * The parts of one PDF or one long screenshot (02 Architecture 13.6) follow one another with no
 * overlap, so their lines are one page: each part's boxes are scaled to the width of the first
 * part and moved below the part before, and the receipt is read once from the joined page. A
 * tax table or a discount that a part break splits keeps its context, which reading each part on
 * its own would lose. The places found on the joined page are then given back to the parts, so
 * the viewer highlights each line on the picture it is on. Pure.
 */

/** Where one part sits in the joined page, in pixels of the joined page. */
export interface PieceFrame {
  /** Index of the part in the list. */
  photo: number;
  top: number;
  height: number;
}

export interface JoinedPieces {
  /** The joined page. Boxes only when every part has a size. */
  page: OcrPage;
  frames: PieceFrame[];
}

function withoutBox(line: OcrLine): OcrLine {
  const out: { -readonly [K in keyof OcrLine]: OcrLine[K] } = { ...line };
  delete out.bbox;
  return out;
}

/** The lines of the parts as one page, in list order. */
export function joinPieces(parts: readonly { photo: number; ocr: OcrPage }[]): JoinedPieces {
  const sized =
    parts.length > 0 && parts.every((p) => (p.ocr.width ?? 0) > 0 && (p.ocr.height ?? 0) > 0);
  const width = sized ? (parts[0]?.ocr.width ?? 0) : 0;
  const lines: OcrLine[] = [];
  const frames: PieceFrame[] = [];
  let top = 0;
  for (const { photo, ocr } of parts) {
    const scale = sized ? width / (ocr.width ?? 1) : 1;
    const height = sized ? (ocr.height ?? 0) * scale : 0;
    for (const line of ocr.lines) {
      const box = line.bbox ?? null;
      if (!sized || box === null) {
        // With no size the joined page has no boxes at all.
        lines.push(withoutBox(line));
        continue;
      }
      lines.push({
        ...line,
        bbox: {
          x0: box.x0 * scale,
          x1: box.x1 * scale,
          y0: box.y0 * scale + top,
          y1: box.y1 * scale + top,
        },
      });
    }
    frames.push({ photo, top, height });
    top += height;
  }
  return { page: sized ? { lines, width, height: top } : { lines }, frames };
}

/** The part a joined height (pixels) is on, or null. */
function frameAt(frames: readonly PieceFrame[], y: number): PieceFrame | null {
  for (const f of frames) if (y >= f.top && y < f.top + f.height) return f;
  const last = frames[frames.length - 1];
  return last !== undefined && y >= last.top + last.height - 1e-6 ? last : null;
}

/** A box normalised on the joined page, normalised on its part instead. */
function boxOnPart(
  box: NormBox,
  total: number,
  frames: readonly PieceFrame[],
): { photo: number; box: NormBox } | null {
  const mid = ((box.y0 + box.y1) / 2) * total;
  const f = frameAt(frames, mid);
  if (f === null || !(f.height > 0)) return null;
  const y = (v: number) => Math.min(1, Math.max(0, (v * total - f.top) / f.height));
  return { photo: f.photo, box: { ...box, y0: y(box.y0), y1: y(box.y1) } };
}

/** The places of the joined page (all on page 0) given back to the parts. */
export function placesOnParts(places: ScanPlaces, joined: JoinedPieces): ScanPlaces {
  const total = joined.page.height ?? 0;
  const width = joined.page.width ?? 0;
  if (!(total > 0) || !(width > 0))
    return { items: places.items.map(() => null), placements: [], totalsEnd: null };
  const items = places.items.map((p): ItemPosition | null => {
    if (p === null) return null;
    const main = boxOnPart(p.box, total, joined.frames);
    if (main === null) return null;
    const coupon = p.coupon === undefined ? null : boxOnPart(p.coupon, total, joined.frames);
    return {
      page: main.photo,
      box: main.box,
      ...(coupon !== null && coupon.photo === main.photo ? { coupon: coupon.box } : {}),
    };
  });
  const placements = stackStrips(
    joined.frames.map((f) => ({ page: f.photo, aspect: f.height / width })),
  );
  let totalsEnd: PagePoint | null = null;
  if (places.totalsEnd !== null) {
    const f = frameAt(joined.frames, places.totalsEnd.y * total);
    if (f !== null && f.height > 0) {
      totalsEnd = {
        page: f.photo,
        y: Math.min(1, (places.totalsEnd.y * total - f.top) / f.height),
      };
    }
  }
  return { items, placements, totalsEnd };
}
