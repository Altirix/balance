import type { ScanFailure } from '../failure';
import { ReaderDownloadError, type DownloadOptions } from '../ocr/assets';
import { deviceReader, type OcrEngine } from '../ocr/device';
import { assembleStitch, type Assembled, type StitchPieces } from './draft';
import type { PhotoRead, ScanPhoto } from './photos';
import {
  readPhoto,
  type DeviceStage,
  type PageDeps,
  type PreparedPhoto,
  type ReadStage,
} from './read-page';

// The reading on this device: each photo that has no read yet is prepared, read once the reader
// files are on the device, then the reads are joined. A photo that cannot be read is skipped; a
// reader that cannot run here ends the run.

export type StitchOutcome = Assembled | { kind: 'cancelled' };

export interface StitchInput {
  photos: readonly Pick<ScanPhoto, 'id' | 'file' | 'read'>[];
  currency: string;
  signal: AbortSignal;
  /** `share` is of all the photos, or in `download` of the reader files. */
  onStage: (stage: DeviceStage, share: number, photo: { index: number; count: number }) => void;
  onRead?: (id: string, read: PhotoRead) => void;
  onPrepared?: (id: string, prepared: PreparedPhoto) => void;
  pieces?: StitchPieces;
  single?: boolean;
}

export interface StitchDeps extends PageDeps {
  isCached?: () => Promise<boolean>;
  download?: (options: DownloadOptions) => Promise<void>;
  online?: () => boolean;
}

/** Where each step of a photo starts, as a share of the photo. The reading takes most of the time. */
const STEP_START = { preparing: 0, loading: 0.1, reading: 0.2 } as const;

const photoShare = (stage: ReadStage, share: number): number =>
  STEP_START[stage] + (stage === 'reading' ? share * (1 - STEP_START.reading) : 0);

const CANCELLED: StitchOutcome = { kind: 'cancelled' };

const isOnline = (deps: StitchDeps): boolean => (deps.online ?? (() => navigator.onLine))();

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

/** Null when the files are on the device (downloaded now when they are not). Never throws. */
async function readerReady(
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

export async function runStitch(input: StitchInput, deps: StitchDeps = {}): Promise<StitchOutcome> {
  const { signal, photos } = input;
  const reads = new Map<string, PhotoRead>();
  let ready: ReturnType<typeof readerReady> | null = null;
  try {
    const engine = photos.some((p) => p.read === null) ? await engineOf(signal, deps) : null;
    if (engine === 'cancelled') return CANCELLED;
    if (engine !== null && !('recognize' in engine)) return { kind: 'failed', failure: engine };
    const unread = photos.filter((p) => p.read === null).length;
    for (const [index, photo] of photos.entries()) {
      if (photo.read !== null) continue;
      const before = reads.size;
      if (signal.aborted) return CANCELLED;
      const at = { index: index + 1, count: photos.length };
      const onDownload = (share: number) => input.onStage('download', share, at);
      const out = await readPhoto(
        {
          file: photo.file,
          currency: input.currency,
          index,
          signal,
          onStage: (stage, share) =>
            input.onStage(stage, (before + photoShare(stage, share)) / unread, at),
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

/** The scan of one picked photo: no merge to tell. */
export function runOnePhoto(
  input: Pick<StitchInput, 'currency' | 'signal'> & {
    file: File;
    onStage: (stage: DeviceStage, share: number) => void;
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
