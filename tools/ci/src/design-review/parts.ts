/// <reference lib="dom" />
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { chromium, type Page } from 'playwright';
import { REPO_ROOT } from '../config.js';
import { chromiumLaunchOptions } from '../chromium.js';
import { fromRoot, type ReviewConfig } from './config.js';
import { encode, readIfThere } from './docs.js';
import {
  expectedPartsPage,
  loadPartsManifest,
  pictureName,
  SPECS_FILE,
  type PartSpecs,
} from './parts-page.js';

/**
 * `pnpm design:parts`: pictures and spacing of every shared part, then the page
 * (docs/design/components.md).
 *
 * 1. Starts the web app's dev server and opens the parts gallery (apps/web/parts.html), light and
 *    dark. Each `[data-part]` section is one part; an element marked `data-focus` (or the first
 *    control under `data-focus-within`) is given keyboard focus first, so focus rings show.
 * 2. Each section's picture is stored as WebP, kept when it barely changed (as `design:docs`).
 * 3. The `measure` entries of docs/design/parts.json are read from the light gallery into specs.json.
 */

const THEMES = ['light', 'dark'] as const;

/** A port nothing listens on now. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address !== null
          ? done(address.port)
          : fail(new Error('no port')),
      );
    });
  });
}

/** Starts `vite` in the web app on a free port (beside any `pnpm dev` already running); resolves with its address and a stop function. */
async function startGallery(webDir: string): Promise<{ url: string; stop: () => void }> {
  const port = await freePort();
  const child = spawn(
    'pnpm',
    [
      'exec',
      'vite',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
      '--bypass-lock',
    ],
    {
      cwd: webDir,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  const url = await new Promise<string>((done, fail) => {
    let out = '';
    const timer = setTimeout(() => fail(new Error(`vite did not start:\n${out}`)), 60_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      // eslint-disable-next-line no-control-regex
      const found = /Local:\s+(http:\/\/\S+)/.exec(out.replace(/\x1b\[[0-9;]*m/g, ''));
      if (found?.[1] !== undefined) {
        clearTimeout(timer);
        done(found[1]);
      }
    });
    child.on('exit', (code) => fail(new Error(`vite stopped (exit ${code}):\n${out}`)));
  });
  return { url, stop: () => child.kill() };
}

/** Backdrop kept round each part's frame in its picture (the gallery pads its column by as much). */
const ASSET_MARGIN = 16;

async function openGallery(page: Page, url: string, theme: string): Promise<void> {
  await page.goto(`${url}?theme=${theme}&asset=1`);
  await page.waitForSelector('[data-part]');
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

/** Reads each `measure` entry of the manifest from the open gallery. */
async function measure(
  page: Page,
  manifest: ReturnType<typeof loadPartsManifest>,
): Promise<PartSpecs> {
  const specs: PartSpecs = {};
  for (const part of manifest.parts) {
    for (const m of part.measure) {
      const values = await page.evaluate(
        ({ selector, props }) => {
          const el = document.querySelector(selector);
          if (el === null) return null;
          const style = getComputedStyle(el);
          return Object.fromEntries(props.map((p) => [p, style.getPropertyValue(p)]));
        },
        { selector: m.selector, props: m.props },
      );
      if (values === null) throw new Error(`${part.id}: nothing matches ${m.selector}`);
      (specs[part.id] ??= {})[m.label] = values;
    }
  }
  return specs;
}

export async function designParts(
  options: { pageOnly?: boolean },
  config: ReviewConfig,
): Promise<string> {
  const parts = config.parts;
  const pagePath = fromRoot(parts.page);
  if (options.pageOnly === true) {
    writeFileSync(pagePath, expectedPartsPage(parts));
    return pagePath;
  }
  const manifest = loadPartsManifest(parts);
  const dir = fromRoot(parts.picturesDir);
  mkdirSync(dir, { recursive: true });
  const gallery = await startGallery(fromRoot(parts.webDir));
  const browser = await chromium.launch(chromiumLaunchOptions());
  let written = 0;
  try {
    // The gallery in asset mode: each part framed on a backdrop, its content the 390px phone
    // column's width (apps/web/src/design/parts/parts.css).
    const page = await browser.newPage({ viewport: { width: 424, height: 900 } });
    const encoder = await browser.newPage();
    await encoder.evaluate('globalThis.__name = (f) => f');
    for (const theme of THEMES) {
      await openGallery(page, `${gallery.url}${parts.gallery}`, theme);
      if (theme === 'light') {
        writeFileSync(
          join(dir, SPECS_FILE),
          `${JSON.stringify(await measure(page, manifest), null, 2)}\n`,
        );
      }
      for (const part of manifest.parts) {
        const section = page.locator(`[data-part="${part.id}"]`);
        if ((await section.count()) === 0) throw new Error(`the gallery has no part "${part.id}"`);
        await section.evaluate((el) => {
          (document.activeElement as HTMLElement | null)?.blur();
          const target =
            el.querySelector<HTMLElement>('[data-focus]') ??
            el.querySelector<HTMLElement>('[data-focus-within] :is(a, button, input, select)');
          target?.focus({ focusVisible: true } as FocusOptions);
        });
        // The frame and a margin of backdrop round it, so each picture stands on its own.
        const clip = await section.evaluate((el, pad) => {
          const box = el.getBoundingClientRect();
          return {
            x: box.left + scrollX - pad,
            y: box.top + scrollY - pad,
            width: box.width + 2 * pad,
            height: box.height + 2 * pad,
          };
        }, ASSET_MARGIN);
        const png = await page.screenshot({ clip, fullPage: true, animations: 'disabled' });
        const out = join(dir, pictureName(part.id, theme));
        const webp = await encode(encoder, png, readIfThere(out), config);
        if (webp !== null) {
          writeFileSync(out, webp);
          written++;
        }
      }
    }
  } finally {
    await browser.close();
    gallery.stop();
  }
  const wanted = new Set([
    SPECS_FILE,
    ...manifest.parts.flatMap((p) => THEMES.map((t) => pictureName(p.id, t))),
  ]);
  for (const file of readdirSync(dir)) if (!wanted.has(file)) rmSync(join(dir, file));
  writeFileSync(pagePath, expectedPartsPage(parts));
  const bytes = readdirSync(dir).reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
  console.log(
    `${relative(REPO_ROOT, pagePath)}: ${manifest.parts.length} parts, ${written} new pictures, ${(bytes / 1e6).toFixed(2)} MB`,
  );
  if (bytes > parts.maxBytes) {
    throw new Error(
      `part pictures are ${bytes} bytes, over parts.maxBytes (${parts.maxBytes}) in docs/design/review.config.json`,
    );
  }
  return pagePath;
}
