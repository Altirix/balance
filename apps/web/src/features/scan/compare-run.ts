import type { ScanFailure } from './failure';
import { filesKey, type Reading } from './compare';
import { runOnDevice, type DeviceStage } from './ocr/run';
import { runScan, type ScanLimits, type ScanStage } from './run';
import { addPhotos, emptyPhotoList, type ScanPhoto } from './stitch/photos';
import { runStitch } from './stitch/run';
import type { GroupAuth } from '../../api/client';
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
}): Promise<SecondOutcome> {
  const key = filesKey(input.files);
  if (input.files.length === 1 && input.files[0] !== undefined) {
    const out = await runOnDevice({
      file: input.files[0],
      currency: input.currency,
      signal: input.signal,
      onStage: (stage, share) => input.onStage(stage, share, null),
    });
    if (out.kind !== 'done') return out;
    return {
      kind: 'done',
      reading: { draft: out.draft, warnings: out.warnings, info: out.info, key },
    };
  }
  const photos =
    input.photos ?? addPhotos(emptyPhotoList, input.files, SCAN_MAX_PHOTOS).list.photos;
  const out = await runStitch({
    photos,
    currency: input.currency,
    signal: input.signal,
    onStage: (stage, share, at) => input.onStage(stage, share, at),
  });
  if (out.kind !== 'done') return out;
  return {
    kind: 'done',
    reading: {
      draft: out.draft,
      warnings: out.warnings,
      info: out.info,
      merge: out.merge,
      key,
    },
  };
}

/** Sends the photos to the server like any server scan. */
export async function readOnTheServer(input: {
  files: readonly File[];
  groupId: string;
  auth: GroupAuth;
  limits: ScanLimits;
  signal: AbortSignal;
  onStage: (stage: ScanStage) => void;
}): Promise<SecondOutcome> {
  const out = await runScan({
    groupId: input.groupId,
    auth: input.auth,
    files: input.files,
    limits: input.limits,
    signal: input.signal,
    onStage: input.onStage,
  });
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
