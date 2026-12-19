import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromRoot, loadReviewConfig } from '../src/design-review/config.js';
import {
  expectedPartsPage,
  loadPartsManifest,
  propsOf,
  usesOf,
} from '../src/design-review/parts-page.js';

const config = loadReviewConfig().parts;

describe('Shared parts page', () => {
  it('matches docs/design/parts.json, the component sources and the part pictures', () => {
    const page = readFileSync(fromRoot(config.page), 'utf8');
    // On failure: pnpm design:parts --page-only (or pnpm design:parts for new pictures).
    expect(page).toBe(expectedPartsPage(config));
  });

  it('links only pictures that exist', () => {
    const pagePath = fromRoot(config.page);
    const links = [...readFileSync(pagePath, 'utf8').matchAll(/<img src="([^"]+)"/g)].map(
      (m) => m[1] ?? '',
    );
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((l) => !existsSync(resolve(dirname(pagePath), l)))).toEqual([]);
  });

  it('names components that exist and keeps its pictures within budget', () => {
    const missing = loadPartsManifest(config).parts.flatMap((p) =>
      p.components.filter(
        (c) =>
          !existsSync(fromRoot(c.file)) ||
          !new RegExp(`export (function|const) ${c.name}\\b`).test(
            readFileSync(fromRoot(c.file), 'utf8'),
          ),
      ),
    );
    expect(missing).toEqual([]);
    const dir = fromRoot(config.picturesDir);
    expect(
      readdirSync(dir).reduce((sum, f) => sum + statSync(join(dir, f)).size, 0),
    ).toBeLessThanOrEqual(config.maxBytes);
  });

  it('reads props through extended interfaces and finds the screens that import a part', () => {
    const props = propsOf('apps/web/src/components/Card.tsx', 'NavRow').map((p) => p.name);
    expect(props).toEqual(expect.arrayContaining(['label', 'Icon', 'to', 'disabled']));
    expect(
      usesOf(config.srcRoot, 'apps/web/src/components/Card.tsx', 'NavRow', /^design\//),
    ).toContain('screens/settings/GroupSettings.tsx');
  });
});
