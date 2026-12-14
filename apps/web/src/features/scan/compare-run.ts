import type { ScanFailure } from './failure';
import { filesKey, type Reading } from './compare';
import { runOnDevice, type DeviceOutcome, type DeviceStage } from './ocr/run';
import { runScan, type ScanRunInput } from './run';
import { addPhotos, emptyPhotoList, type ScanPhoto } from './stitch/photos';
import type { PreparedPhoto } from './stitch/read-page';
import { runStitch, type StitchOutcome } from './stitch/run';
import { SCAN_MAX_PHOTOS } from './constants';

/*
 * The second reading of a compare: the same photos, read the other way. Each function is the
 * normal reader of its path (the same limits, stages, cancel, and failures), and returns a reading
 * to keep in memory. Nothing here stores a photo.
 */

export type SecondOutcome =
  | { kind: 'done'; reading: Reading; shrunk?: boolean }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

/** Reads the photos on this device. Photos that were read before keep their text. */
export async function readOnThisDevice(input: {
  files: readonly File[];
  /** The photos of the review with their reads, when the list is in memory. */
  photos?: readonly ScanPhoto[];
  currency: string;
  signal: AbortSignal;
  onStage: (
    stage: DeviceStage,
    share: number | null,
    photo: { index: number; count: number } | null,
  ) => void;
  /** The picture the reader read of each photo (in memory only), by the photo's file. */
  onPrepared?: (file: File, prepared: PreparedPhoto) => void;
}): Promise<SecondOutcome> {
  const { files, currency, signal, onPrepared } = input;
  const [only] = files;
  let out: DeviceOutcome | StitchOutcome;
  if (files.length === 1 && only !== undefined) {
    out = await runOnDevice({
      file: only,
      currency,
      signal,
      onStage: (stage, share) => input.onStage(stage, share, null),
      ...(onPrepared === undefined
        ? {}
        : { onPrepared: (p: PreparedPhoto) => onPrepared(only, p) }),
    });
  } else {
    const photos = input.photos ?? addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS).list.photos;
    out = await runStitch({
      photos,
      currency,
      signal,
      onStage: input.onStage,
      ...(onPrepared === undefined
        ? {}
        : {
            onPrepared: (id: string, p: PreparedPhoto) => {
              const photo = photos.find((x) => x.id === id);
              if (photo !== undefined) onPrepared(photo.file, p);
            },
          }),
    });
  }
  if (out.kind !== 'done') return out;
  return {
    kind: 'done',
    reading: {
      draft: out.draft,
      warnings: out.warnings,
      info: out.info,
      key: filesKey(files),
      ...('merge' in out ? { merge: out.merge } : {}),
      ...(out.places === undefined ? {} : { places: out.places }),
    },
  };
}

/** Sends the photos to the server like any server scan. */
export async function readOnTheServer(input: ScanRunInput): Promise<SecondOutcome> {
  const out = await runScan(input);
  if (out.kind !== 'done') return out;
  return {
    kind: 'done',
    shrunk: out.shrunk === true,
    reading: {
      draft: out.draft,
      warnings: out.warnings,
      key: filesKey(input.files),
      serverPhotos: input.files.length,
    },
  };
}
