import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Database } from '../src/db/client';

// These tests reach no database route, so an empty stand-in is enough.
const db = {} as Database;

const app = createApp({ config: { maxBodyBytes: 16, version: '1.2.3' }, db });

describe('app', () => {
  it('health returns status and version', async () => {
    const res = await app.request('/v1/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', version: '1.2.3' });
  });

  it('unknown route returns JSON 404', async () => {
    const res = await app.request('/v1/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({
      error: { code: 'not_found', message: 'Route not found.' },
    });
  });

  it('sets security headers', async () => {
    for (const path of ['/v1/healthz', '/missing']) {
      const res = await app.request(path);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('rejects oversized bodies with JSON 413', async () => {
    const res = await app.request('/v1/healthz', {
      method: 'POST',
      body: 'x'.repeat(100),
      headers: { 'content-length': '100' },
    });
    expect(res.status).toBe(413);
    expect((await res.json()) as unknown).toMatchObject({ error: { code: 'payload_too_large' } });
  });

  it('error handler returns stable shape without details', async () => {
    const failing = createApp({ config: { maxBodyBytes: 16, version: 'x' }, db });
    failing.get('/boom', () => {
      throw new Error('secret detail');
    });
    const res = await failing.request('/boom');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: { code: 'internal_error', message: 'Internal server error.' },
    });
  });
});
