import { createContext, useContext } from 'react';
import type { ItemPosition, StripPlacement } from '@balance/receipt-reader';
import type { GroupView } from '../../features/settlements/group-view';
import type { Readings } from '../../features/scan/compare';
import type { PhotoList } from '../../features/scan/stitch/photos';
import type { StitchPieces } from '../../features/scan/stitch/draft';
import { previewPhoto, type PreparedPhoto } from '../../features/scan/stitch/read-page';
import {
  viewerProcessed,
  type ViewerLine,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import { photosInMemory, readingsOf } from '../../features/scan/results';
import { SCAN_MAX_PHOTOS } from '../../features/scan/constants';
import { sentImages, type ScanLimits } from '../../features/scan/run';
import type { ReviewState } from '../../features/scan/review';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import type { PeekTarget } from '../receipt-pictures/PeekCanvas';
import type { SavePictures } from '../../features/scan/save';
import type { useScanSession } from '../../features/scan/session';

export type ScanFlowState = ReturnType<typeof useScanSession>;

/** What every view of the scan screen reads (ScanReceipt provides it). */
export interface ScanScreen {
  ctx: GroupView;
  flow: ScanFlowState;
  /** Up to the form the scan was opened from. */
  back: () => void;
  /** The Photos sheet stays open while a change reads the receipt, and is there on return. */
  photosOpen: boolean;
  setPhotosOpen: (open: boolean) => void;
  /** The item the Scanned receipt opens on when the form goes back to it, or null. */
  firstItem: string | null;
  /** From the form back to the Scanned receipt, at an item or at the list. */
  toItems: (itemId: string | null) => void;
}

export const ScanScreenContext = createContext<ScanScreen | null>(null);

export function useScanScreen(): ScanScreen {
  const screen = useContext(ScanScreenContext);
  if (screen === null) throw new Error('A scan view is drawn outside the scan screen');
  return screen;
}

/** One ref function for every view's heading, so React calls it only when a heading comes. */
export function focusTitle(title: HTMLElement | null): void {
  title?.focus();
}

/** React keys for lists with no ID: the same text twice still gets two keys. */
export function keyed<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): { key: string; item: T }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: n === 1 ? base : `${base}#${n}`, item };
  });
}

export const textKey = (text: string): string => text;

/** The pictures of the receipt in memory while the scan is open (02 Architecture 13.5). */
export interface ReviewPictures {
  /** By photo index: the processed picture the reader read, for the peek. */
  strips: readonly (PeekPicture | null)[];
  viewer: {
    photos: readonly ViewerPhoto[];
    placements: readonly StripPlacement[] | null;
    kind: 'device' | 'server';
  } | null;
  /** For "Keep the scanned lines". Null: none. */
  save: SavePictures | null;
  originals: readonly Blob[];
}

/** The photos as a server scan would send them: exactly the pictures of `sentImages`. */
function sentMaker(
  files: readonly File[],
  limits: ScanLimits,
): (index: number) => Promise<ViewerProcessed | null> {
  let job: ReturnType<typeof sentImages> | null = null;
  return async (index) => {
    job ??= sentImages(files, limits);
    const upload = (await job).uploads[index];
    if (upload === undefined) return null;
    return {
      picture: { image: upload.blob, width: upload.width, height: upload.height },
      outline: null,
      photoWidth: upload.width,
      photoHeight: upload.height,
      steps: [],
    };
  };
}

export function viewerPhotos(
  files: readonly File[],
  prepared: ReadonlyMap<Blob, PreparedPhoto>,
  kind: 'device' | 'server',
  limits: ScanLimits | null,
): ViewerPhoto[] {
  const sent = kind === 'server' && limits !== null ? sentMaker(files, limits) : null;
  return files.map((file, i) => {
    const known = kind === 'device' ? (prepared.get(file) ?? null) : null;
    return {
      key: `${i}:${file.name}:${file.size}:${file.lastModified}`,
      original: file,
      processed: known === null ? null : viewerProcessed(known),
      make:
        sent !== null
          ? () => sent(i)
          : () => previewPhoto(file).then((p) => (p === null ? null : viewerProcessed(p))),
    };
  });
}

/** The receipt beside the list on a wide window; none for photos the server read. */
export function paneOf(
  pictures: ReviewPictures | null,
  lines: readonly ViewerLine[],
  onLine: (id: string) => void,
) {
  const viewer = pictures?.viewer ?? null;
  return viewer === null || viewer.kind === 'server' ? null : { ...viewer, lines, onLine };
}

/** Null for a review typed by hand or with no photo in memory. */
export function reviewPicturesOf(input: {
  review: ReviewState | null;
  files: readonly File[];
  readings: Readings;
  prepared: ReadonlyMap<Blob, PreparedPhoto>;
  limits: ScanLimits | null;
}): ReviewPictures | null {
  const { review, files, prepared } = input;
  if (review === null || !review.scanned || files.length === 0) return null;
  const places = readingsOf(input.readings, files).device?.places ?? null;
  const strips = files.map((f) => {
    const p = prepared.get(f);
    return p === undefined ? null : { image: p.image, width: p.width, height: p.height };
  });
  const kind = review.source === 'server' ? 'server' : 'device';
  return {
    strips,
    viewer: {
      photos: viewerPhotos(files, prepared, kind, input.limits),
      placements: places?.placements ?? null,
      kind,
    },
    save:
      places !== null && strips.some((x) => x !== null)
        ? { strips, placements: places.placements, totalsEnd: places.totalsEnd }
        : null,
    originals: files,
  };
}

/**
 * "Compare with ...": a scanned receipt that the other reader can read too, at once (`start`) or,
 * with its photos no longer in memory, once they are chosen again (`byPick`).
 */
export function compareWays(flow: ScanFlowState, review: ReviewState) {
  const { session, snapshot, reader } = flow;
  const toward = review.source === 'device' ? ('server' as const) : ('device' as const);
  const offered =
    review.scanned &&
    (review.source === 'server' || (review.source === 'device' && reader.limits !== null));
  if (!offered) return { start: undefined, byPick: null };
  return photosInMemory(snapshot.list.photos, snapshot.photo).length > 0
    ? { start: { toward, onStart: session.startCompare }, byPick: null }
    : { start: undefined, byPick: toward };
}

/** The Photos sheet: photos of a path that reads several, and not parts of a PDF. */
export function photosOffered(
  review: ReviewState,
  serverMax: number,
  list: PhotoList,
  pieces: StitchPieces | null,
): boolean {
  const several = review.source === 'device' || (review.source === 'server' && serverMax > 1);
  return several && list.photos.length > 0 && pieces === null;
}

export function maxPhotosOn(path: 'device' | 'server' | 'hand', serverMax: number): number {
  return path === 'server' ? serverMax : SCAN_MAX_PHOTOS;
}

/** The peek of a line: its box on the processed picture the reader read, or null. */
export function peekOf(
  strips: readonly (PeekPicture | null)[] | undefined,
  position: ItemPosition | null | undefined,
): PeekTarget | null {
  if (position === null || position === undefined) return null;
  const picture = strips?.[position.page] ?? null;
  if (picture === null) return null;
  return {
    picture,
    index: position.page,
    box: position.box,
    ...(position.coupon === undefined ? {} : { coupon: position.coupon }),
  };
}
