import {
  outlierItemIndexes,
  parseReceiptText,
  type OcrPage,
  type ReceiptTextWarning,
} from '@balance/core';
import { ScanWarningCode, type ScanDraft, type ScanWarning } from '@balance/schema';
import { onePhotoPlaces, type ScanPlaces } from '../places';
import { REVIEW_NOTES, type ReviewNote } from '../review';

// The app offers the server reader when the mean confidence (0 to 100) is under this, when there
// are fewer items than this, or when at least this share of the items (percent) is to check.
const LOW_MEAN_CONFIDENCE = 70;
const FEW_ITEMS = 2;
const CHECK_SHARE_PERCENT = 50;

/** The review lists at most this many lines to check, each cut at this many characters. */
const CHECK_LINES_MAX = 8;
const CHECK_LINE_CHARS = 60;

/** What the review shows beside the draft of an on-device scan. */
export interface DeviceReviewInfo {
  /** Item indexes to check against the receipt. */
  checkItems: number[];
  /** Text of the lines to check (cut short). */
  checkLines: string[];
  /** Parser warnings that have no place in the server warning list. */
  notes: ReviewNote[];
  /** True when the app should offer the server (low confidence or few items). */
  suggestServer: boolean;
  /**
   * Plain English messages of the reader for the whole receipt, such as a derived total or a
   * repaired tax code. Shown in the summary of the review. Absent or empty for none.
   */
  readerNotes?: string[];
}

function cut(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > CHECK_LINE_CHARS ? `${flat.slice(0, CHECK_LINE_CHARS)}...` : flat;
}

/** What the review needs from one reading of text. */
export interface DeviceDraft {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info: DeviceReviewInfo;
  /** Where each item was read. Empty when the page has no size. */
  places?: ScanPlaces;
}

/** Warnings of the server list and the parser notes, split. */
function splitWarnings(source: readonly ReceiptTextWarning[]): {
  warnings: ScanWarning[];
  notes: Set<ReviewNote>;
} {
  const warnings: ScanWarning[] = [];
  const notes = new Set<ReviewNote>();
  for (const w of source) {
    if (ScanWarningCode.safeParse(w.code).success) {
      warnings.push({
        code: w.code as ScanWarning['code'],
        ...(w.index === undefined ? {} : { index: w.index }),
        ...(w.difference_minor === undefined ? {} : { difference_minor: w.difference_minor }),
        ...(w.field === undefined ? {} : { field: w.field }),
      });
    } else if ((REVIEW_NOTES as readonly string[]).includes(w.code)) {
      notes.add(w.code as ReviewNote);
    }
  }
  return { warnings, notes };
}

/**
 * The draft and the review info of one page of text: the core text parser, the outlier rule of
 * the server scan, and the lines to check. Null when the text holds no item. Pure.
 */
export function draftFromPage(
  page: OcrPage,
  currency: string,
  /** Places of joined photos from the item lines. Default: the page is one photo (photo 0). */
  placesOf?: (itemLines: readonly (readonly number[])[]) => ScanPlaces,
): DeviceDraft | null {
  const result = parseReceiptText(page, { currency, locale: 'en' });
  if (result.draft.items.length === 0) return null;
  const { warnings, notes } = splitWarnings(result.warnings);
  // The parser does not judge line sizes: the same outlier rule as the server scan.
  for (const index of outlierItemIndexes(result.draft.items.map((item) => item.line_minor))) {
    warnings.push({ code: 'item_amount_outlier', index });
  }
  const checkLines = result.confidence.check_lines.slice(0, CHECK_LINES_MAX).flatMap((i) => {
    const text = cut(page.lines[i]?.text ?? '');
    return text === '' ? [] : [text];
  });
  const items = result.draft.items.length;
  const mean = result.confidence.mean;
  const lowShare = (result.confidence.check_items.length * 100) / items >= CHECK_SHARE_PERCENT;
  const suggestServer =
    items < FEW_ITEMS || (mean !== null && mean < LOW_MEAN_CONFIDENCE) || lowShare;
  return {
    draft: result.draft,
    warnings,
    info: {
      checkItems: [...result.confidence.check_items],
      checkLines,
      notes: [...notes],
      suggestServer,
      readerNotes: [],
    },
    places:
      placesOf === undefined
        ? onePhotoPlaces(result.item_positions, page, result.layout.totalsEnd ?? null)
        : placesOf(result.item_lines),
  };
}
