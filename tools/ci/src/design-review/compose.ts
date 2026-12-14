/// <reference lib="dom" />
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium, type Page } from 'playwright';
import { chromiumLaunchOptions } from '../chromium.js';
import type { ReviewConfig } from './config.js';
import { SHEET_PAGE_SCRIPT, type Box, type DrawArgs } from './sheet-page.js';

/**
 * Review sheets: rows of labelled pictures side by side, with the changed areas outlined on the
 * pictures themselves. A panel with `diffWith` is compared pixel by pixel with that panel of the
 * same row (useful for same-data pairs: before and after, board and board). `boxes` adds areas by
 * hand ([x, y, width, height] in the picture's pixels), for pairs whose data differ (app and board).
 */

export type { Box };

export interface Panel {
  label: string;
  /** Path of a PNG; a panel with no picture shows `missing` instead. */
  image?: string;
  missing?: string;
  diffWith?: string;
  boxes?: Box[];
}

export interface Row {
  title?: string;
  /** What changed, in words: the "Changed:" line under the row title. */
  changed?: string;
  panels: Panel[];
}

export interface Sheet {
  title?: string;
  rows: Row[];
  /** Where to write the PNG. */
  out: string;
}

const esc = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );

function html(sheet: Sheet, config: ReviewConfig): string {
  const { panelWidth, highlight } = config.sheet;
  const rows = sheet.rows.map((row, r) => {
    const panels = row.panels.map((panel, p) => {
      const body =
        panel.image === undefined
          ? `<div class="missing" style="width:${panelWidth}px">${esc(panel.missing ?? 'No picture')}</div>`
          : `<div class="shot"><img data-row="${r}" data-panel="${p}" style="width:${panelWidth}px" src="data:image/png;base64,${readFileSync(panel.image).toString('base64')}"><canvas></canvas></div>`;
      return `<figure><figcaption>${esc(panel.label)}</figcaption>${body}</figure>`;
    });
    // With no words given, the comparison fills in how many areas it outlined.
    const changed =
      row.changed === undefined
        ? `<p class="changed" data-auto="${r}"></p>`
        : `<p class="changed"><b>Changed:</b> ${esc(row.changed)}</p>`;
    const title = row.title === undefined ? '' : `<h2>${esc(row.title)}</h2>`;
    return `<section>${title}${changed}<div class="panels">${panels.join('')}</div></section>`;
  });
  const title = sheet.title === undefined ? '' : `<h1>${esc(sheet.title)}</h1>`;
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; padding: 16px 20px; background: #f1f0ec; font: 14px system-ui, sans-serif; color: #222; width: max-content; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    h2 { font-size: 16px; margin: 18px 0 2px; }
    .legend { margin: 0 0 8px; color: #555; }
    .legend i { display: inline-block; width: 14px; height: 10px; border: 2px solid ${highlight}; vertical-align: -1px; }
    .changed { margin: 2px 0 8px; max-width: ${panelWidth * 3}px; }
    .panels { display: flex; gap: 24px; align-items: flex-start; }
    figure { margin: 0; }
    figcaption { display: inline-block; margin-bottom: 6px; padding: 3px 10px; border-radius: 999px; background: #26252b; color: #fff; font-weight: 600; }
    .shot { position: relative; width: max-content; line-height: 0; box-shadow: 0 0 0 1px #d8d6d0; }
    .shot canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
    .missing { height: 160px; display: grid; place-items: center; border: 2px dashed #bbb; color: #777; text-align: center; }
  </style><body>${title}<p class="legend"><i></i> outlined areas differ from the panel they are compared with</p>${rows.join('')}`;
}

async function renderOne(page: Page, sheet: Sheet, config: ReviewConfig): Promise<number[][]> {
  await page.setContent(html(sheet, config), { waitUntil: 'load' });
  await page.addScriptTag({ content: SHEET_PAGE_SCRIPT });
  const rows = sheet.rows.map((row) => ({
    panels: row.panels.map((panel) => {
      const index = row.panels.findIndex((o) => o.label === panel.diffWith);
      return { diffWith: index < 0 ? undefined : index, boxes: panel.boxes ?? [] };
    }),
  }));
  const args: DrawArgs = { rows, highlight: config.sheet.highlight, diff: config.diff };
  const found = await page.evaluate(
    (a) => (window as unknown as { sheetDraw: (x: DrawArgs) => number[][] }).sheetDraw(a),
    args,
  );
  mkdirSync(dirname(sheet.out), { recursive: true });
  await page.screenshot({ path: sheet.out, fullPage: true });
  return found;
}

/**
 * Renders each sheet to its PNG. Returns, per sheet, row and panel, how many changed areas the
 * pixel comparison found (undefined where the panel has no `diffWith`).
 */
export async function composeSheets(sheets: Sheet[], config: ReviewConfig): Promise<number[][][]> {
  const browser = await chromium.launch(chromiumLaunchOptions());
  try {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 800 },
      deviceScaleFactor: config.sheet.scale,
    });
    const out: number[][][] = [];
    for (const sheet of sheets) out.push(await renderOne(page, sheet, config));
    return out;
  } finally {
    await browser.close();
  }
}
