import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inlineIcon, svgDataUrl } from '../favicon';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('inline favicon', () => {
  it('points the icon link of index.html at public/icon.svg as a data URL', () => {
    const html = inlineIcon(read('../index.html'), read('../public/icon.svg'));
    expect(html).not.toContain('href="/icon.svg"');
    expect(html).toContain('<link rel="icon" href="data:image/svg+xml,%3Csvg ');
  });

  it('gives a data URL that decodes back to the same drawing', () => {
    const svg = read('../public/icon.svg');
    const decoded = decodeURIComponent(svgDataUrl(svg).slice('data:image/svg+xml,'.length));
    expect(decoded).toBe(svg.trim().replace(/\s+/g, ' ').replace(/"/g, "'"));
  });

  it('refuses an index.html with no icon link, so a renamed link is not silently skipped', () => {
    expect(() => inlineIcon('<head></head>', '<svg/>')).toThrow(/no <link rel="icon"/);
  });
});
