import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS } from '../../src/config';
import type { ScanReader } from '../../src/scan/provider';
import { createScanService, type ScanService } from '../../src/scan/service';

/*
 * The service checks the whole job answer against `ScanJobResponse` before it stores it (M5
 * review, U10). No real model answer breaks it any more, so the provider here is one that does:
 * a reader (the edge of the service) that hands back a warning with an amount out of range.
 */

const brokenReader: ScanReader = {
  maxPhotos: 1,
  nameItems: () => Promise.resolve([]),
  read: () =>
    Promise.resolve({
      draft: {
        currency: 'EUR',
        items: [],
        tax_minor: 0,
        tip_minor: 0,
        discount_minor: 0,
        total_minor: 100,
      },
      warnings: [{ code: 'total_mismatch', difference_minor: -1_999_999_999_999_799 }],
    }),
};

const services: ScanService[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.close();
});

describe('scan service answer check (M5 review, U10)', () => {
  it('fails a job as bad_output when the answer would not pass ScanJobResponse', async () => {
    const failures: string[] = [];
    const s = createScanService({
      reader: brokenReader,
      provider: 'test',
      settings: { timeoutMs: 5_000, concurrency: 1, queueLength: 2 },
      limits: DEFAULT_LIMITS.scan,
      maxTrackedKeys: 10,
      onFailure: (reason) => failures.push(reason),
    });
    services.push(s);

    const r = s.submit(
      'g1',
      '198.51.100.7',
      'EUR',
      [{ bytes: new Uint8Array(10), mime: 'image/png' }],
      s.dropMark(),
    );

    if (!r.ok) throw new Error('refused');
    await vi.waitFor(() => expect(failures).toEqual(['bad_output']));
    expect(s.read('g1', r.jobId)).toEqual({ status: 'failed', reason: 'bad_output' });
    expect(s.stats().results).toBe(0);
  });
});
