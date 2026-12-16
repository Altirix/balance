import type { ScanFailure } from '../failure';
import { ReaderDownloadError, type DownloadOptions } from '../ocr/assets';
import { deviceReader, type OcrEngine } from '../ocr/device';
import { assembleStitch, type Assembled, type StitchPieces } from './draft';
import type { PhotoRead, ScanPhoto } from './photos';
import { readPhoto, type DeviceStage, type PageDeps, type PreparedPhoto } from './read-page';

/*
 * The reading on this device: the photos of one receipt (one photo, several photos, or the parts
 * of a PDF) to one draft. Each photo that has no read yet is prepared, then read once the reader
 * files are on the device, then the reads are joined (`assembleStitch`). A photo that cannot be
 * read is reported and skipped; a reader that cannot run here ends the run. Nothing here makes a
 * request but the first download of the reader files from the app's own origin.
 */

export type StitchOutcome = Assembled | { kind: 'cancelled' };

export interface StitchInput {
  photos: readonly Pick<ScanPhoto, 'id' | 'file' | 'read'>[];
  currency: string;
  signal: AbortSignal;
  /** Where the run is: the stage, a share from 0 to 1 when known, and which photo. */
  onStage: (
    stage: DeviceStage,
    share: number | null,
    photo: { index: number; count: number },
  ) => void;
  /** Called as each photo is read, so a cancel keeps what was done. */
  onRead?: (id: string, read: PhotoRead) => void;
  /** Asks for the picture the reader read of each photo, for a viewer. In memory only. */
  onPrepared?: (id: string, prepared: PreparedPhoto) => void;
  /** Parts that follow one another with no overlap: the pages and strips of a PDF. */
  pieces?: StitchPieces;
  /** The scan of one picked photo: no merge to tell (see `assembleStitch`). */
  single?: boolean;
}

export interface StitchDeps extends PageDeps {
  isCached?: () => Promise<boolean>;
  download?: (options: DownloadOptions) => Promise<void>;
  online?: () => boolean;
}

const CANCELLED: StitchOutcome = { kind: 'cancelled' };

const isOnline = (deps: StitchDeps): boolean => (deps.online ?? (() => navigator.onLine))();

/** The engine of this device, or the failure when it cannot run or its module did not load. */
async function engineOf(
  signal: AbortSignal,
  deps: StitchDeps,
): Promise<OcrEngine | ScanFailure | 'cancelled'> {
  try {
    const engine = deps.engine ?? (await (deps.reader ?? deviceReader).engine());
    return engine ?? { kind: 'reader_unavailable' };
  } catch {
    if (signal.aborted) return 'cancelled';
    return { kind: isOnline(deps) ? 'reader_download' : 'reader_offline' };
  }
}

/**
 * Makes sure the reader files are on the device (downloaded now when they are not). Null when
 * they are, `cancelled`, or the failure to show. Never throws.
 */
export async function readerReady(
  signal: AbortSignal,
  deps: StitchDeps,
  onDownload: (share: number) => void,
): Promise<ScanFailure | 'cancelled' | null> {
  const online = () => isOnline(deps);
  const reader = deps.reader ?? deviceReader;
  try {
    if (await (deps.isCached ?? (() => reader.isCached()))()) return null;
  } catch {
    // The reader module did not load (a chunk that failed to download).
    if (signal.aborted) return 'cancelled';
    return { kind: online() ? 'reader_download' : 'reader_offline' };
  }
  if (!online()) return { kind: 'reader_offline' };
  onDownload(0);
  try {
    await (deps.download ?? ((o) => reader.download(o)))({ signal, onProgress: onDownload });
  } catch (error) {
    if (signal.aborted) return 'cancelled';
    const offline = !online() && error instanceof ReaderDownloadError;
    return { kind: offline ? 'reader_offline' : 'reader_download' };
  }
  return signal.aborted ? 'cancelled' : null;
}

/**
 * Reads the photos that have no read yet, one at a time, then assembles the draft. Never throws.
 * The caller aborts the signal to cancel.
 */
export async function runStitch(input: StitchInput, deps: StitchDeps = {}): Promise<StitchOutcome> {
  const { signal, photos } = input;
  const reads = new Map<string, PhotoRead>();
  let ready: ReturnType<typeof readerReady> | null = null;
  try {
    const engine = photos.some((p) => p.read === null) ? await engineOf(signal, deps) : null;
    if (engine === 'cancelled') return CANCELLED;
    if (engine !== null && !('recognize' in engine)) return { kind: 'failed', failure: engine };
    for (const [index, photo] of photos.entries()) {
      if (photo.read !== null) continue;
      if (signal.aborted) return CANCELLED;
      const at = { index: index + 1, count: photos.length };
      const onDownload = (share: number) => input.onStage('download', share, at);
      const out = await readPhoto(
        {
          file: photo.file,
          currency: input.currency,
          index,
          signal,
          onStage: (stage, share) => input.onStage(stage, share, at),
          onPrepared: (prepared) => input.onPrepared?.(photo.id, prepared),
          // Unread parts of a PDF are its scanned pages.
          flat: input.pieces?.review.kind === 'pdf',
          ready: () => (ready ??= readerReady(signal, deps, onDownload)),
        },
        { ...deps, ...(engine === null ? {} : { engine }) },
      );
      if (out.kind === 'cancelled' || signal.aborted) return CANCELLED;
      if (out.kind === 'stopped') return { kind: 'failed', failure: out.failure };
      reads.set(photo.id, out);
      input.onRead?.(photo.id, out);
    }
    return assembleStitch(
      photos.map((p) => ({ read: p.read ?? reads.get(p.id) ?? null })),
      input.currency,
      input.pieces ?? null,
      input.single === true,
    );
  } catch {
    return signal.aborted ? CANCELLED : { kind: 'failed', failure: { kind: 'unknown' } };
  }
}

/** The scan of one picked photo: a stitch of one photo, with no merge to tell. */
export function runOnePhoto(
  input: Pick<StitchInput, 'currency' | 'signal'> & {
    file: File;
    onStage: (stage: DeviceStage, share: number | null) => void;
    onPrepared?: (prepared: PreparedPhoto) => void;
  },
  deps: StitchDeps = {},
): Promise<StitchOutcome> {
  const { file, onPrepared } = input;
  return runStitch(
    {
      photos: [{ id: 'p1', file, read: null }],
      currency: input.currency,
      signal: input.signal,
      onStage: (stage, share) => input.onStage(stage, share),
      ...(onPrepared === undefined ? {} : { onPrepared: (_id, prepared) => onPrepared(prepared) }),
      single: true,
    },
    deps,
  );
}
