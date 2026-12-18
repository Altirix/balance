import type { ScanDraft, ScanWarning } from '@balance/schema';
import { vi } from 'vitest';
import { json } from './helpers';

/** A valid 22 character job ID. */
export const JOB_ID = 'AAAAAAAAAAAAAAAAAAAAAA';

/** A scan draft like the restaurant receipt of the fixtures (USD). */
export function restaurantDraft(overrides: Partial<ScanDraft> = {}): ScanDraft {
  return {
    currency: 'USD',
    items: [
      { name: 'Pasta', quantity: 1, unit_minor: 1450, line_minor: 1450 },
      { name: 'Steak', quantity: 1, unit_minor: 1600, line_minor: 1600 },
      { name: 'Lemonade', quantity: 2, unit_minor: 420, line_minor: 840 },
    ],
    tax_minor: 0,
    tip_minor: 400,
    discount_minor: 300,
    total_minor: 3990,
    ...overrides,
  };
}

/** A GBP draft in the group currency, with tax, whose total is right (7.00 + 1.40 tax). */
export function gbpDraft(overrides: Partial<ScanDraft> = {}): ScanDraft {
  return {
    currency: 'GBP',
    items: [
      { name: 'Tea', quantity: 2, unit_minor: 250, line_minor: 500 },
      { name: 'Cake', quantity: 1, unit_minor: 200, line_minor: 200 },
    ],
    tax_minor: 140,
    tax_included: false,
    tip_minor: 0,
    discount_minor: 0,
    total_minor: 840,
    ...overrides,
  };
}

export type FetchHandler = (url: string, init: RequestInit) => Response | Promise<Response>;

/** Stubs `fetch` with a handler and returns the mock, so a test can read the calls. */
export function mockFetch(handler: FetchHandler) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init ?? {})),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** A JSON error body of the API. */
export function apiError(code: string, status: number, retryAfter?: number): Response {
  const response = json({ error: { code, message: 'x' } }, status);
  if (retryAfter !== undefined) response.headers.set('Retry-After', String(retryAfter));
  return response;
}

export function doneJob(draft: ScanDraft, warnings: ScanWarning[] = []) {
  return { job_id: JOB_ID, status: 'done', draft, warnings };
}

/** The review with one line's fields set, as the review card would hold them after typing. */
export function withLine<S extends { lines: readonly { key: string }[] }>(
  state: S,
  key: string,
  change: Partial<S['lines'][number]>,
): S {
  return { ...state, lines: state.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) };
}
