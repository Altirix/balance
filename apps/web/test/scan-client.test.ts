import { afterEach, describe, expect, it, vi } from 'vitest';
import { PIN_GRANT_HEADER } from '@balance/schema';
import { ApiError } from '../src/api/client';
import { getScanStatus, readScanJob, startScan } from '../src/api/scan';
import { JOB_ID, apiError, doneJob, mockFetch, restaurantDraft } from './scan-support';
import { json } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AUTH = { token: 'tok-secret-value', grant: 'grant-value' };
const ENABLED = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};

async function failure(run: () => Promise<unknown>): Promise<ApiError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('expected a failure');
}

describe('getScanStatus', () => {
  it('reads the enabled answer with its limits and sends no token', async () => {
    const fetchMock = mockFetch(() => json(ENABLED));
    expect(await getScanStatus()).toEqual(ENABLED);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/scan/status');
    expect(init.headers).not.toHaveProperty('Authorization');
  });

  it('reads the provider and the photo limits, and an older server without them', async () => {
    const many = { ...ENABLED, provider: 'anthropic', max_photos: 12, max_total_image_bytes: 12e6 };
    mockFetch(() => json(many));
    expect(await getScanStatus()).toEqual(many);
    const one = {
      ...ENABLED,
      provider: 'example',
      max_photos: 1,
      max_total_image_bytes: 2_097_152,
    };
    mockFetch(() => json(one));
    expect(await getScanStatus()).toEqual(one);
    mockFetch(() => json({ ...ENABLED, max_photos: 99 }));
    expect((await failure(() => getScanStatus())).code).toBe('invalid_response');
  });

  it('reads the disabled answer', async () => {
    mockFetch(() => json({ enabled: false }));
    expect(await getScanStatus()).toEqual({ enabled: false });
  });

  it('fails with a network error when there is no answer', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    expect((await failure(() => getScanStatus())).kind).toBe('network');
  });

  it('fails for an unexpected shape and for an error status', async () => {
    mockFetch(() => json({ enabled: 'yes' }));
    expect((await failure(() => getScanStatus())).code).toBe('invalid_response');
    mockFetch(() => apiError('rate_limited', 429, 3));
    expect((await failure(() => getScanStatus())).status).toBe(429);
  });
});

describe('startScan', () => {
  const upload = { blob: new Blob(['x'], { type: 'image/webp' }), mime: 'image/webp' as const };

  it('posts the raw image with the token and the grant in headers, never in the URL', async () => {
    const fetchMock = mockFetch(() => json({ job_id: JOB_ID, status: 'queued' }, 202));
    const out = await startScan('group-1', AUTH, upload);
    expect(out).toEqual({ job_id: JOB_ID, status: 'queued' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/groups/group-1/scan');
    expect(url).not.toContain('tok-secret');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(upload.blob);
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer tok-secret-value',
      [PIN_GRANT_HEADER]: 'grant-value',
      'Content-Type': 'image/webp',
    });
  });

  it('posts several photos as one multipart form, a part named photo each, in order', async () => {
    const fetchMock = mockFetch(() => json({ job_id: JOB_ID, status: 'queued' }, 202));
    const parts = [
      { blob: new Blob(['top'], { type: 'image/webp' }), mime: 'image/webp' as const },
      { blob: new Blob(['middle'], { type: 'image/jpeg' }), mime: 'image/jpeg' as const },
      { blob: new Blob(['bottom'], { type: 'image/png' }), mime: 'image/png' as const },
    ];
    await startScan('group-1', AUTH, parts);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/groups/group-1/scan');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect([...form.keys()]).toEqual(['photo', 'photo', 'photo']);
    const files = form.getAll('photo') as File[];
    expect(files.map((f) => f.type)).toEqual(['image/webp', 'image/jpeg', 'image/png']);
    expect(await Promise.all(files.map((f) => f.text()))).toEqual(['top', 'middle', 'bottom']);
    // The browser writes the multipart type with its boundary: it must not be set here.
    const headers = init.headers as Record<string, string>;
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain('content-type');
    expect(headers).toMatchObject({
      Authorization: 'Bearer tok-secret-value',
      [PIN_GRANT_HEADER]: 'grant-value',
    });
  });

  it('keeps one photo in a list as the raw image', async () => {
    const fetchMock = mockFetch(() => json({ job_id: JOB_ID, status: 'queued' }, 202));
    await startScan('g', AUTH, [upload]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(upload.blob);
    expect(init.headers).toMatchObject({ 'Content-Type': 'image/webp' });
  });

  it('sends the OCR lines after the photos as a part named ocr, even with one photo', async () => {
    const fetchMock = mockFetch(() => json({ job_id: JOB_ID, status: 'queued' }, 202));
    await startScan('g', AUTH, upload, undefined, ['MILK 1.20', 'TOTAL 1.20']);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const form = init.body as FormData;
    expect([...form.keys()]).toEqual(['photo', 'ocr']);
    expect(JSON.parse(form.get('ocr') as string)).toEqual(['MILK 1.20', 'TOTAL 1.20']);
  });

  it('keeps the code and Retry-After of a quota refusal', async () => {
    mockFetch(() => apiError('scan_quota_exceeded', 429, 7200));
    const error = await failure(() => startScan('g', AUTH, upload));
    expect([error.status, error.code, error.retryAfterSeconds]).toEqual([
      429,
      'scan_quota_exceeded',
      7200,
    ]);
  });

  it('keeps the code and Retry-After of a busy refusal', async () => {
    mockFetch(() => apiError('scan_busy', 503, 15));
    const error = await failure(() => startScan('g', AUTH, upload));
    expect([error.status, error.code, error.retryAfterSeconds]).toEqual([503, 'scan_busy', 15]);
  });

  it('throws for every other refusal status and code', async () => {
    const cases: [number, string][] = [
      [413, 'scan_image_too_large'],
      [415, 'unsupported_media_type'],
      [422, 'scan_image_invalid'],
      [422, 'scan_image_dimensions'],
      [408, 'scan_image_timeout'],
      [404, 'not_found'],
      [401, 'unauthorized'],
    ];
    for (const [status, code] of cases) {
      mockFetch(() => apiError(code, status));
      const error = await failure(() => startScan('g', AUTH, upload));
      expect([error.status, error.code]).toEqual([status, code]);
    }
  });

  it('ignores a Retry-After that is not a number', async () => {
    mockFetch(() => {
      const r = apiError('scan_busy', 503);
      r.headers.set('Retry-After', 'Wed, 21 Oct 2026 07:28:00 GMT');
      return r;
    });
    expect((await failure(() => startScan('g', AUTH, upload))).retryAfterSeconds).toBeNull();
  });

  it('fails with a network error, and rethrows an abort', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    expect((await failure(() => startScan('g', AUTH, upload))).kind).toBe('network');
    vi.stubGlobal('fetch', () => Promise.reject(new DOMException('x', 'AbortError')));
    await expect(startScan('g', AUTH, upload)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('refuses a 202 with a body of the wrong shape', async () => {
    mockFetch(() => json({ job_id: 'short', status: 'queued' }, 202));
    expect((await failure(() => startScan('g', AUTH, upload))).code).toBe('invalid_response');
  });
});

describe('readScanJob', () => {
  it('reads each job status', async () => {
    mockFetch(() => json({ job_id: JOB_ID, status: 'queued' }));
    expect((await readScanJob('g', AUTH, JOB_ID)).status).toBe('queued');
    mockFetch(() => json({ job_id: JOB_ID, status: 'running' }));
    expect((await readScanJob('g', AUTH, JOB_ID)).status).toBe('running');
    mockFetch(() => json({ job_id: JOB_ID, status: 'failed', reason: 'timeout' }));
    expect(await readScanJob('g', AUTH, JOB_ID)).toMatchObject({
      status: 'failed',
      reason: 'timeout',
    });
    mockFetch(() => json(doneJob(restaurantDraft(), [{ code: 'total_missing' }])));
    const done = await readScanJob('g', AUTH, JOB_ID);
    expect(done.status === 'done' && done.draft.items).toHaveLength(3);
  });

  it('sends the headers and no cache, and the job ID is only in the path', async () => {
    const fetchMock = mockFetch(() => json({ job_id: JOB_ID, status: 'queued' }));
    await readScanJob('group-1', AUTH, JOB_ID);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/v1/groups/group-1/scan/${JOB_ID}`);
    expect(init.cache).toBe('no-store');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok-secret-value' });
  });

  it('fails with 404 once a job was read, and with an invalid body', async () => {
    mockFetch(() => apiError('not_found', 404));
    expect((await failure(() => readScanJob('g', AUTH, JOB_ID))).status).toBe(404);
    mockFetch(() => json({ job_id: JOB_ID, status: 'done' }));
    expect((await failure(() => readScanJob('g', AUTH, JOB_ID))).code).toBe('invalid_response');
  });

  it('fails with a network error', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    expect((await failure(() => readScanJob('g', AUTH, JOB_ID))).kind).toBe('network');
  });
});
