import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPrecache, precacheSize, precacheUrls } from '../src/precache-size.js';

const budget = { limitKb: 2, targetKb: 1 };

describe('precache size', () => {
  it('reads the manifest URLs of a built sw.js', () => {
    const sw =
      'e.precacheAndRoute([{url:"index.html",revision:"a"},{url:"assets/x.js",revision:null}])';
    expect(precacheUrls(sw)).toEqual(['index.html', 'assets/x.js']);
  });

  it('adds up the raw size of the listed files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'precache-'));
    await writeFile(join(dir, 'sw.js'), '[{url:"a.js",revision:null},{url:"b.css",revision:"1"}]');
    await writeFile(join(dir, 'a.js'), 'x'.repeat(700));
    await writeFile(join(dir, 'b.css'), 'y'.repeat(300));
    expect(await precacheSize(dir)).toEqual({ files: 2, bytes: 1000 });
  });

  it('fails when sw.js lists nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'precache-'));
    await writeFile(join(dir, 'sw.js'), 'self.skipWaiting()');
    await expect(precacheSize(dir)).rejects.toThrow('No precache entries');
  });

  it('passes under the limit and reports the gap to the target', () => {
    expect(checkPrecache(1500, 3, budget)).toEqual({
      ok: true,
      message: 'Precache: 1.5 kB in 3 files, under the 2 kB limit (0.5 kB over the 1 kB target).',
    });
    expect(checkPrecache(800, 3, budget).message).toContain('within the 1 kB target');
  });

  it('fails over the limit and says how to fix it', () => {
    const result = checkPrecache(2500, 3, budget);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('over the 2 kB limit');
    expect(result.message).toContain('precache-size.config.json');
  });
});
