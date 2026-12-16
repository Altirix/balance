/*
 * Draws the PNG app icons of apps/web/public from icon.svg: 192 and 512 px with the rounded
 * tile, and a 512 px maskable icon (full square, mark inside the 80% safe zone). Run it after a
 * change to icon.svg:
 *   pnpm --filter @balance/tools-ci icons
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { chromiumLaunchOptions } from './chromium.js';
import { runIfMain } from './config';

const PUBLIC = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/web/public',
);

/** The maskable icon: the tile colour of icon.svg as a full square, the mark at 11 px a unit. */
export function maskableSvg(iconSvg: string): string {
  const fill = /<rect[^>]*fill="([^"]+)"/.exec(iconSvg)?.[1];
  const mark = /<path d="([^"]+)"/.exec(iconSvg)?.[1];
  if (fill === undefined || mark === undefined) throw new Error('icon.svg has no tile or mark');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">',
    `<rect width="512" height="512" fill="${fill}"/>`,
    `<path d="${mark}" transform="translate(124 124) scale(11)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
    '</svg>',
  ].join('');
}

async function main(): Promise<void> {
  const iconSvg = readFileSync(path.join(PUBLIC, 'icon.svg'), 'utf8');
  const browser = await chromium.launch(chromiumLaunchOptions());
  try {
    const jobs: [string, string, number][] = [
      ['icon-192.png', iconSvg, 192],
      ['icon-512.png', iconSvg, 512],
      ['icon-maskable-512.png', maskableSvg(iconSvg), 512],
    ];
    for (const [name, svg, size] of jobs) {
      const page = await browser.newPage({ viewport: { width: size, height: size } });
      const html = `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`;
      await page.setContent(html);
      await page.screenshot({ path: path.join(PUBLIC, name), omitBackground: true });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

runIfMain(import.meta.url, main);
