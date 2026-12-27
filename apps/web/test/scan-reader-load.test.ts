// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeviceReader } from '../src/features/scan/ocr/device';
import { planPicked } from '../src/features/scan/pdf/run';
import { runOnePhoto } from '../src/features/scan/stitch/run';
import { READER_LOAD_TIMEOUT_MS } from '../src/features/scan/time-limit';

/*
 * The code of a reader is downloaded at its first use. A download that stalls gives no error, so
 * the scan must stop waiting by itself and say so.
 */

const signal = () => new AbortController().signal;
const pdf = () => new File(['%PDF-'], 'receipt.pdf', { type: 'application/pdf' });

class FakeWorker extends EventTarget {
  static last: FakeWorker | null = null;
  terminate = vi.fn();
  constructor() {
    super();
    FakeWorker.last = this;
  }
}

describe('a reader whose code does not arrive', () => {
  beforeEach(() => {
    FakeWorker.last = null;
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', { onLine: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ends the scan of a PDF with the download message, not as a damaged file', async () => {
    const plan = planPicked([pdf()], { currency: 'GBP', signal: signal() });
    await vi.advanceTimersByTimeAsync(READER_LOAD_TIMEOUT_MS);
    expect(await plan).toEqual({ kind: 'failed', failure: { kind: 'reader_download' } });
    expect(FakeWorker.last?.terminate).toHaveBeenCalled();
  });

  it('ends the scan of a PDF at once when the worker file fails to load', async () => {
    const plan = planPicked([pdf()], { currency: 'GBP', signal: signal() });
    await vi.waitFor(() => expect(FakeWorker.last).not.toBeNull());
    FakeWorker.last?.dispatchEvent(new Event('error'));
    expect(await plan).toEqual({ kind: 'failed', failure: { kind: 'reader_download' } });
  });

  it('ends the scan of a photo, and the next try loads again', async () => {
    const load = vi.fn(() => new Promise<never>(() => undefined));
    const reader = createDeviceReader({ load });
    const scan = () =>
      runOnePhoto(
        { file: new File(['x'], 'a.jpg'), currency: 'GBP', signal: signal(), onStage: vi.fn() },
        { reader },
      );
    const first = scan();
    await vi.advanceTimersByTimeAsync(READER_LOAD_TIMEOUT_MS);
    expect(await first).toEqual({ kind: 'failed', failure: { kind: 'reader_download' } });
    const second = scan();
    await vi.advanceTimersByTimeAsync(READER_LOAD_TIMEOUT_MS);
    await second;
    expect(load).toHaveBeenCalledTimes(2);
  });
});
