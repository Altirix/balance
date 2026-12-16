import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scanText, staticScan } from '../src/static-scan.js';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

describe('static scan', () => {
  it('flags third-party URLs in each context and honours the ignore marker', async () => {
    const found = await staticScan(fixtures, ['scan/bad.html'], []);
    expect(found.map((f) => f.url)).toEqual([
      'https://example.com/a.js',
      '//example.com/b.css',
      'https://example.com/c.png',
      'https://example.com/d',
      'https://example.com/e.js',
    ]);
    expect(found[0]).toMatchObject({ line: 1, file: 'scan/bad.html' });
  });

  it('accepts allowlisted origins', async () => {
    const found = await staticScan(fixtures, ['scan/allowed.mjs'], []);
    expect(found).toHaveLength(1);
    expect(await staticScan(fixtures, ['scan/allowed.mjs'], ['https://cdn.example.com'])).toEqual(
      [],
    );
  });

  it('walks directories and ignores missing targets', async () => {
    expect(await staticScan(fixtures, ['clean', 'missing/dir'], [])).toEqual([]);
    expect((await staticScan(fixtures, ['scan'], [])).length).toBe(6);
  });

  it('ignores plain text mentions and xmlns', () => {
    expect(scanText('see https://example.com for docs', 'a.md', [])).toEqual([]);
  });
});
