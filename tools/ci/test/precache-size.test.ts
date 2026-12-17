import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { precacheSize, precacheUrls, targetGap } from '../src/precache-size.js';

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

  it('reports the gap to the target, or that the size is within it', () => {
    expect(targetGap(1500, 1)).toBe('0.5 kB over the 1 kB target');
    expect(targetGap(800, 1)).toBe('within the 1 kB target');
  });
});
