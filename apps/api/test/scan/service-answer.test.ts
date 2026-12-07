import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS } from '../../src/config';
import { readerFromAnswers, type ScanRuntime } from '../../src/scan/provider';
import { createScanService, type ScanService } from '../../src/scan/service';

// `buildDraft` is replaced so that it gives an answer that breaks `ScanJobResponse`. No real model
// answer does that any more (M5 review, U10), so the check of the service is tested on its own here.
vi.mock('../../src/scan/output', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/scan/output')>();
  return {
    ...real,
    buildDraft: () => ({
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
});

const services: ScanService[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.close();
});

describe('scan service answer check (M5 review, U10)', () => {
  it('parses the job answer with ScanJobResponse before storing it, and fails it as bad_output', async () => {
    const runtime: ScanRuntime = { maxPhotos: 1, infer: async () => '{"items":[]}' };
    const failures: string[] = [];
    const s = createScanService({
      reader: readerFromAnswers(runtime),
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
    await new Promise((ok) => setTimeout(ok, 0));
    expect(s.read('g1', r.jobId)).toEqual({ status: 'failed', reason: 'bad_output' });
    expect(failures).toEqual(['bad_output']);
    expect(s.stats().results).toBe(0);
  });
});
