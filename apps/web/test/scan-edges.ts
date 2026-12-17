import { createHash } from 'node:crypto';
import { act } from '@testing-library/react';
import type {
  ScanDraft,
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanOcrLines,
  ScanStatusResponse,
  ScanWarning,
} from '@balance/schema';
import { vi } from 'vitest';
import { ApiError } from '../src/api/client';
import type { PreparedImage } from '../src/features/attachments/image';
import { SCAN_POLL_INTERVAL_MS } from '../src/features/scan/constants';
import type { ScanLimits } from '../src/features/scan/run';
/** A valid 22 character job ID. */
const JOB_ID = 'AAAAAAAAAAAAAAAAAAAAAA';

/*
 * The edges of a receipt scan, faked for screen tests. Everything between them is the real app:
 * the scan session, the runs, the reader's layout and joins, the review and the form.
 *
 * - The scan server: `api/scan` (status, start, read). Mock it with `scanApi`.
 * - The image pipeline (`prepareImage`, a canvas in the browser): mock it with `fakePrepare`.
 *
 * Every receipt, shop and amount is made up.
 */

// ---------------------------------------------------------------------------------------------
// The scan server

/** Limits of a server that sends the photos to an external LLM and takes up to four photos. */
export const HOSTED: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
  provider: 'anthropic',
  max_photos: 4,
  max_total_image_bytes: 8_000_000,
};

/** Limits of a server that reads one photo itself. */
export const ONE_PHOTO: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};

/** One scan as the server got it. */
export interface ServerScan {
  /** Photos in the request. */
  photos: number;
  /** The OCR lines of the device reading that went with them, or null. */
  ocr: ScanOcrLines | null;
}

type Answer =
  | { kind: 'job'; job: ScanJobResponse }
  /** The start request is refused (a quota, a busy server, no answer). */
  | { kind: 'refuse'; error: ApiError }
  /** The job stays running until the app gives up or cancels. */
  | { kind: 'hold' };

/**
 * A scan server in memory. Queue what it answers with `reads`, `fails`, `refuses` or `holds`
 * before the photo is picked; it answers each new scan with the next one in the queue.
 */
class FakeScanServer {
  status: ScanStatusResponse | Error = ONE_PHOTO;
  /** Every scan the server got, in order. */
  readonly received: ServerScan[] = [];
  /** Times the app asked for the status. */
  statusReads = 0;
  private queue: Answer[] = [];
  private jobs = new Map<string, Answer>();
  /** Answers queued and not given yet. */
  private unanswered = 0;

  reset(status: ScanStatusResponse | Error = ONE_PHOTO): void {
    this.status = status;
    this.received.length = 0;
    this.statusReads = 0;
    this.queue = [];
    this.jobs.clear();
    this.unanswered = 0;
  }

  /** The next scan reads this draft. `itemLines`: OCR line numbers per item, as a server that read the lines gives. */
  reads(draft: ScanDraft, warnings: ScanWarning[] = [], itemLines?: number[][]): void {
    const job: ScanJobResponse = {
      job_id: JOB_ID,
      status: 'done',
      draft,
      warnings,
      ...(itemLines === undefined ? {} : { item_lines: itemLines }),
    };
    this.push({ kind: 'job', job });
  }

  /** The next scan ends as a failed job with this reason. */
  fails(reason: Extract<ScanJobResponse, { status: 'failed' }>['reason']): void {
    this.push({
      kind: 'job',
      job: { job_id: JOB_ID, status: 'failed', reason } as ScanJobResponse,
    });
  }

  /** The next scan is refused when it is sent. */
  refuses(error: ApiError): void {
    this.push({ kind: 'refuse', error });
  }

  /** The next scan never ends on its own. */
  holds(): void {
    this.queue.push({ kind: 'hold' });
  }

  /** True while an answer queued with `reads` or `fails` has not reached the app. */
  get waiting(): boolean {
    return this.unanswered > 0;
  }

  private push(answer: Answer): void {
    this.queue.push(answer);
    this.unanswered += 1;
  }

  readonly api = {
    getScanStatus: (): Promise<ScanStatusResponse> => {
      this.statusReads += 1;
      return this.status instanceof Error
        ? Promise.reject(this.status)
        : Promise.resolve(this.status);
    },
    startScan: async (
      _groupId: string,
      _auth: unknown,
      upload: unknown,
      signal?: AbortSignal,
      ocr: ScanOcrLines | null = null,
    ): Promise<ScanJobCreatedResponse> => {
      if (signal?.aborted === true) throw new DOMException('Aborted', 'AbortError');
      this.received.push({ photos: Array.isArray(upload) ? upload.length : 1, ocr });
      const answer = this.queue.shift() ?? { kind: 'hold' };
      if (answer.kind === 'refuse') {
        this.unanswered -= 1;
        throw answer.error;
      }
      const id = `${String(this.received.length).padStart(2, '0')}${JOB_ID.slice(2)}`;
      this.jobs.set(id, answer);
      return { job_id: id, status: 'queued' };
    },
    readScanJob: async (
      _groupId: string,
      _auth: unknown,
      jobId: string,
      signal?: AbortSignal,
    ): Promise<ScanJobResponse> => {
      if (signal?.aborted === true) throw new DOMException('Aborted', 'AbortError');
      const answer = this.jobs.get(jobId);
      // A finished job answers once (the server deletes it on the first read).
      if (answer === undefined) throw new ApiError('http', 404, 'not_found');
      if (answer.kind !== 'job') return { job_id: jobId, status: 'running' } as ScanJobResponse;
      this.jobs.delete(jobId);
      this.unanswered -= 1;
      return { ...answer.job, job_id: jobId } as ScanJobResponse;
    },
  };
}

export const scanServer = new FakeScanServer();

/** The module `api/scan` answered by `scanServer`. */
export const scanApi = {
  getScanStatus: () => scanServer.api.getScanStatus(),
  startScan: (...args: Parameters<FakeScanServer['api']['startScan']>) =>
    scanServer.api.startScan(...args),
  readScanJob: (...args: Parameters<FakeScanServer['api']['readScanJob']>) =>
    scanServer.api.readScanJob(...args),
};

/**
 * The app reads a job every `SCAN_POLL_INTERVAL_MS`. Screen tests fake `setTimeout` (with time
 * still moving) so that wait can pass at once: call this in `beforeEach`.
 */
export function useScanClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
}

/** Lets the app's waits between two reads of a job pass until the server has given its answers. */
export async function serverAnswers(): Promise<void> {
  await vi.waitUntil(
    async () => {
      await act(() => vi.advanceTimersByTimeAsync(SCAN_POLL_INTERVAL_MS));
      return !scanServer.waiting;
    },
    { timeout: 4000, interval: 10 },
  );
}

// ---------------------------------------------------------------------------------------------
// The image pipeline

/** The image pipeline: a small WebP of the photo, with no metadata. */
export async function fakePrepare(file: Blob): Promise<PreparedImage> {
  const bytes = new TextEncoder().encode(`RIFF....WEBP ${String(file.size)}`);
  const digest = createHash('sha256')
    .update(bytes)
    .update(await file.text())
    .digest('hex');
  return {
    blob: new Blob([bytes], { type: 'image/webp' }),
    width: 800,
    height: 1200,
    bytes: bytes.length,
    mime: 'image/webp',
    sha256: digest,
  };
}
