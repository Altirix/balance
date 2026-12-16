import { reviewMarks, type CompareSession, type Readings } from '../../features/scan/compare';
import type { PhotoList } from '../../features/scan/stitch/photos';
import type { StitchPieces } from '../../features/scan/stitch/draft';
import { previewPhoto, type PreparedPhoto } from '../../features/scan/stitch/read-page';
import {
  viewerProcessed,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import { readingsOf } from '../../features/scan/results';
import { SCAN_MAX_PHOTOS } from '../../features/scan/constants';
import { sentImages, type ScanLimits } from '../../features/scan/run';
import type { ReviewState } from '../../features/scan/review';
import type { ItemPosition, StripPlacement } from '@balance/receipt-reader';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import type { PeekTarget } from '../receipt-pictures/LinePeek';
import type { SavePictures } from '../../features/scan/save';
import type { useScanSession } from '../../features/scan/session';

/** The scan session as the screen holds it (features/scan/session.ts). */
export type ScanFlowState = ReturnType<typeof useScanSession>;

/** The pictures of the receipt in memory while the scan is open (02 Architecture 13.5). */
export interface ReviewPictures {
  /** By photo index of the list: the processed picture the reader read, for the peek. */
  strips: readonly (PeekPicture | null)[];
  /** What the viewer shows, or null when there is nothing to show. */
  viewer: {
    photos: readonly ViewerPhoto[];
    placements: readonly StripPlacement[] | null;
    kind: 'device' | 'server';
  } | null;
  /** The processed strips and their places, for "Keep the photos with the expense". Null: none. */
  save: SavePictures | null;
  /** The original photos in memory, in list order. */
  originals: readonly Blob[];
}

/*
 * What the scan screen draws from a session: the pictures of the review, the viewer, and which
 * panels show. Plain functions of their inputs.
 */

/**
 * The photos as a server scan would send them, for the viewer: exactly the pictures of
 * `sentImages`, made once for the list.
 */
function sentMaker(
  files: readonly File[],
  limits: ScanLimits,
): (index: number) => Promise<ViewerProcessed | null> {
  let job: ReturnType<typeof sentImages> | null = null;
  return async (index) => {
    job ??= sentImages(files, limits);
    const upload = (await job).uploads[index];
    if (upload === undefined) return null;
    // The pipeline knows the size it made: no decode just to learn it.
    return {
      picture: { image: upload.blob, width: upload.width, height: upload.height },
      outline: null,
      photoWidth: upload.width,
      photoHeight: upload.height,
      steps: [],
    };
  };
}

/** The photos of a viewer before or after a reading, on one path. */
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

interface PicturesInput {
  review: ReviewState | null;
  files: readonly File[];
  readings: Readings;
  prepared: ReadonlyMap<Blob, PreparedPhoto>;
  limits: ScanLimits | null;
}

/**
 * The pictures of the receipt for the review: the peek of each line, the viewer, and what the
 * save can keep. Null for a review typed by hand or with no photo in memory.
 */
export function reviewPicturesOf({
  review,
  files,
  readings,
  prepared,
  limits,
}: PicturesInput): ReviewPictures | null {
  if (review === null || !review.scanned || files.length === 0) return null;
  const device = readingsOf(readings, files).device;
  const places = device?.places ?? null;
  const strips = files.map((f) => {
    const p = prepared.get(f);
    return p === undefined ? null : { image: p.image, width: p.width, height: p.height };
  });
  const kind = review.source === 'server' ? 'server' : 'device';
  return {
    strips,
    viewer: {
      photos: viewerPhotos(files, prepared, kind, limits),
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

/** "Compare with ...": a scanned receipt that the other reader can read too. */
export function compareOffered(review: ReviewState, serverAvailable: boolean): boolean {
  if (!review.scanned) return false;
  return review.source === 'server' || (review.source === 'device' && serverAvailable);
}

/** The photos panel of the review: photos of a path that reads several, and not parts of a PDF. */
export function photosOffered(
  review: ReviewState,
  serverMax: number,
  list: PhotoList,
  pieces: StitchPieces | null,
): boolean {
  const several = review.source === 'device' || (review.source === 'server' && serverMax > 1);
  return several && list.photos.length > 0 && pieces === null;
}

/** The marks of an applied compare on the review, or null. */
export function marksOf(applied: CompareSession | null, review: ReviewState) {
  return applied === null ? null : reviewMarks(applied, review);
}

/** The reader the guided camera takes photos for. */
export function cameraPathOf(
  serverAvailable: boolean,
  mode: 'device' | 'server',
  both: boolean,
): 'device' | 'server' {
  return serverAvailable && mode === 'server' && !both ? 'server' : 'device';
}

/** Most photos of one receipt on a path. */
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
