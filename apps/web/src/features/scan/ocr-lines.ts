import {
  normaliseBox,
  unionBox,
  type ItemPosition,
  type NormBox,
  type OcrPage,
} from '@balance/receipt-reader';
import { SCAN_OCR_MAX_BYTES, SCAN_OCR_MAX_LINES, type ScanOcrLines } from '@balance/schema';

/*
 * The OCR lines of an on-device reading, as the server reading gets them. The server's model reads
 * the photos with these lines beside them and names, for each item, the lines it came from, so
 * the item is placed with the exact OCR boxes of this device. In memory only.
 */

/** The OCR lines of the photos in order, and where each was read. */
export interface ScanOcr {
  /** The text of each line, numbered by index, within the caps of the upload. */
  lines: ScanOcrLines;
  /** By line: the 0-based photo and the box normalised on that photo, or null. */
  places: readonly ({ photo: number; box: NormBox } | null)[];
}

/**
 * The OCR lines of the read photos, in photo order, cut at the caps of the upload
 * (`SCAN_OCR_MAX_LINES` lines, `SCAN_OCR_MAX_BYTES` of JSON). Null when no line has text.
 */
export function ocrOfPhotos(pages: readonly { photo: number; ocr: OcrPage }[]): ScanOcr | null {
  const lines: string[] = [];
  const places: ScanOcr['places'][number][] = [];
  // The JSON array: two brackets, then each line with its quotes and a comma.
  let bytes = 2;
  const encoder = new TextEncoder();
  for (const { photo, ocr } of pages) {
    for (const line of ocr.lines) {
      const text = line.text.trim();
      if (text === '') continue;
      bytes += encoder.encode(JSON.stringify(text)).byteLength + 1;
      if (lines.length >= SCAN_OCR_MAX_LINES || bytes > SCAN_OCR_MAX_BYTES) {
        return lines.length > 0 ? { lines: lines as ScanOcrLines, places } : null;
      }
      const box =
        line.bbox === undefined || line.bbox === null
          ? null
          : normaliseBox(line.bbox, ocr.width ?? 0, ocr.height ?? 0);
      lines.push(text);
      places.push(box === null ? null : { photo, box });
    }
  }
  return lines.length > 0 ? { lines: lines as ScanOcrLines, places } : null;
}

/**
 * Where each server item was read: the boxes of the OCR lines the model named for it, joined on
 * the first photo among them (a line of another photo is left out). Null for an item with no
 * named line that has a box.
 */
export function placesOfLines(
  itemLines: readonly (readonly number[])[],
  ocr: ScanOcr,
): (ItemPosition | null)[] {
  return itemLines.map((numbers) => {
    let photo: number | null = null;
    let box: NormBox | null = null;
    for (const n of numbers) {
      const place = ocr.places[n];
      if (place === undefined || place === null) continue;
      if (photo === null) photo = place.photo;
      if (place.photo !== photo) continue;
      box = box === null ? place.box : unionBox(box, place.box);
    }
    return photo === null || box === null ? null : { page: photo, box };
  });
}
