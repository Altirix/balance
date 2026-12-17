// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isWorkerRequest } from '../src/features/import/source';
import { fromOwnerPage } from '../src/workers/owner-message';

/*
 * The module workers trust only the page that made them (claude/reviews/codeql-17-dec.md). These
 * tests hold the parts of that which are code: the sender check, the message shapes, and that
 * every worker entry uses the check.
 */

const OWN = 'https://balance.example';
const event = (origin: string) => ({ origin }) as MessageEvent;

describe('the sender check of the workers', () => {
  it('takes a message of the page that made the worker, and no other', () => {
    expect(fromOwnerPage(event(''), OWN)).toBe(true);
    expect(fromOwnerPage(event(OWN), OWN)).toBe(true);
    expect(fromOwnerPage(event('https://elsewhere.test'), OWN)).toBe(false);
    expect(fromOwnerPage(event('null'), OWN)).toBe(false);
  });
});

describe('the request shape of the import worker', () => {
  const bytes = new ArrayBuffer(4);

  it('takes a parse or a plan request', () => {
    expect(isWorkerRequest({ id: 1, kind: 'parse', bytes })).toBe(true);
    expect(isWorkerRequest({ id: 2, kind: 'parse', bytes, source: 'settleup' })).toBe(true);
    expect(isWorkerRequest({ id: 3, kind: 'plan', file: {}, input: { source: 'splitwise' } })).toBe(
      true,
    );
  });

  it('drops any other message', () => {
    const bad: unknown[] = [
      null,
      [],
      'parse',
      { kind: 'parse', bytes },
      { id: -1, kind: 'parse', bytes },
      { id: 1, kind: 'parse', bytes: 'text' },
      { id: 1, kind: 'parse', bytes, source: 'other' },
      { id: 1, kind: 'parse', bytes, source: 'constructor' },
      { id: 1, kind: 'plan', file: null, input: { source: 'splitwise' } },
      { id: 1, kind: 'plan', file: {}, input: {} },
      { id: 1, kind: 'fetch', url: 'https://elsewhere.test' },
    ];
    expect(bad.filter(isWorkerRequest)).toEqual([]);
  });
});

describe('the worker entries', () => {
  const src = join(import.meta.dirname, '../src');
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
    );
  const entries = files(src).filter((file) => file.endsWith('.worker.ts'));

  it('check the sender in every worker that reads messages', () => {
    const reading = entries.filter((file) =>
      /onmessage|addEventListener\(\s*'message'/.test(readFileSync(file, 'utf8')),
    );
    expect(reading.map((file) => relative(src, file)).sort()).toEqual([
      'features/import/import.worker.ts',
      'features/scan/ocr/paddle.worker.ts',
    ]);
    for (const file of reading) expect(readFileSync(file, 'utf8')).toContain('fromOwnerPage(event');
  });
});
