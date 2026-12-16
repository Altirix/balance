import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromRoot, loadReviewConfig } from '../src/design-review/config.js';
import { expectedDocsPage } from '../src/design-review/docs.js';
import { docsPage } from '../src/design-review/docs-page.js';

const config = loadReviewConfig();

describe('Board vs app page', () => {
  it('matches the design map, the boards and the app pictures', () => {
    const page = readFileSync(fromRoot(config.docs.page), 'utf8');
    // On failure: pnpm design:docs --page-only (or pnpm design:docs for new app pictures).
    expect(page).toBe(expectedDocsPage(config));
  });

  it('links only pictures that exist', () => {
    const pagePath = fromRoot(config.docs.page);
    const page = readFileSync(pagePath, 'utf8');
    const links = [...page.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1] ?? '');
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((l) => !existsSync(resolve(dirname(pagePath), l)))).toEqual([]);
  });

  it('keeps the app pictures within their size budget', () => {
    const dir = fromRoot(config.docs.appDir);
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) =>
      f.endsWith('.webp'),
    );
    const bytes = files.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
    expect(bytes).toBeLessThanOrEqual(config.docs.maxAppBytes);
  });

  it('says why a picture is missing', () => {
    const page = docsPage({
      screens: [
        {
          id: 'pay-now',
          route: '/pay',
          state: 'nothing owed',
          boards: { light: 'Pay', dark: 'PayDark' },
        },
      ],
      boards: new Map([['Pay', 'light/mobile/Pay.png']]),
      shots: new Set(['light/mobile/pay-now.webp']),
      scores: { 'pay-now.light': 12.5 },
      accepted: { 'pay-now.light': { max: 13, why: 'amount 8px lower' } },
      boardsPath: '../b',
      appPath: 'app',
      width: 100,
    });
    expect(page).toContain('## Pay\n\n### pay-now\n\nRoute `/pay` · nothing owed');
    expect(page).toContain('<img src="../b/light/mobile/Pay.png" width="100" alt="Board Pay">');
    expect(page).toContain(
      '<img src="app/light/mobile/pay-now.webp" width="100" alt="App, pay-now, light">',
    );
    expect(page).toContain('<em>No picture of PayDark</em>');
    expect(page).toContain('<em>Not captured by spec 49</em>');
    expect(page).toContain('<td>12.5%<br>accepted 13%:<br><em>amount 8px lower</em></td>');
    expect(page).toContain('| [pay-now](#pay-now) | light | 12.5% |');
  });
});
