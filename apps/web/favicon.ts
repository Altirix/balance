import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/*
 * Writes the tab icon into index.html as a data URL, from `public/icon.svg`, so the browser never
 * fetches it. Chromium fetches a favicon outside the service worker, so with no network that fetch
 * failed and logged an error on every offline page load. The file stays in `public/` for the web
 * app manifest and the PNG icons made from it.
 */

const ICON_LINK = '<link rel="icon" href="/icon.svg" type="image/svg+xml" />';

/** A `data:` URL of an SVG, percent-encoded so that it stays readable and small. */
export function svgDataUrl(svg: string): string {
  const encoded = svg
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .replace(/[\r\n%#()<>?[\\\]^`{|}]/g, encodeURIComponent);
  return `data:image/svg+xml,${encoded}`;
}

/** index.html with its icon link pointing at `svg` inline. Throws if the link is missing. */
export function inlineIcon(html: string, svg: string): string {
  if (!html.includes(ICON_LINK)) throw new Error(`index.html has no ${ICON_LINK}`);
  return html.replace(
    ICON_LINK,
    `<link rel="icon" href="${svgDataUrl(svg)}" type="image/svg+xml" />`,
  );
}

export function inlineFavicon(): Plugin {
  const svgPath = new URL('./public/icon.svg', import.meta.url);
  const appPage = fileURLToPath(new URL('./index.html', import.meta.url));
  return {
    name: 'balance-inline-favicon',
    // Only the app's own page: other pages served by Vite (the parts gallery) have no tab icon.
    transformIndexHtml: (html, ctx) =>
      resolve(ctx.filename) === appPage ? inlineIcon(html, readFileSync(svgPath, 'utf8')) : html,
  };
}
