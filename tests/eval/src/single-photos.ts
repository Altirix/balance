/**
 * Single receipt photos read by the receipt reader of core, scored against a hand-made draft truth.
 * A script for a developer, not part of the normal test run.
 *
 *   pnpm --filter @balance/eval single-photos -- --dir local-receipts/single \
 *     --truth ../../packages/core/test/receipt/fixtures/single-photos.truth.json [--dump out-folder]
 *
 * Each photo is decoded in headless Chromium, prepared as the app does (`PADDLE_READING`), read
 * by the PaddleOCR models of the app, then drafted by the reader. Each draft is compared with the
 * truth of the photo: items found by price, names alike, the total.
 *
 * The photos hold personal data and stay in the git-ignored tests/eval/local-receipts folder.
 * With no such folder the script prints a note and ends with code 0, so CI is not affected.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PADDLE_READING,
  parseReceiptText,
  pictureFromGrey,
  prepareReceiptReadings,
  toOcrPage,
  type GreyImage,
} from '@balance/core';
import type { ScanDraft } from '@balance/schema';
import { createReader, loadRuntime, MODELS } from './paddle-engine';
import { decode, load, type Browser } from './receipt-photos';
import { chromiumOptions, EVAL_ROOT, localPhotos, option, runIfMain } from './cli';

/** The truth of one photo: its items (name and line price) and its printed total. */
export interface DraftTruth {
  readonly items: readonly { readonly name: string; readonly line_minor: number }[];
  readonly total_minor: number | null;
}

/** The truth file: one entry for each photo file name. */
interface TruthFile {
  readonly currency: string;
  readonly photos: Readonly<Record<string, DraftTruth>>;
}

/** Letters and digits, upper case. */
const key = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Share of the truth name's 3-letter pieces that the read name has, 0 to 1. */
function nameLikeness(read: string, truth: string): number {
  const a = key(read);
  const b = key(truth);
  if (b.length < 3) return a === b ? 1 : 0;
  let hits = 0;
  for (let i = 0; i + 3 <= b.length; i += 1) if (a.includes(b.slice(i, i + 3))) hits += 1;
  return hits / (b.length - 2);
}

/** How a draft compares with the truth of its photo. */
export interface DraftScore {
  /** Truth items with a read item of the same price. */
  readonly found: number;
  /** Of those, names at least half alike. */
  readonly names: number;
  /** Read items that match no truth item. */
  readonly extra: number;
  readonly truthItems: number;
  readonly totalOk: boolean;
}

/** Scores a draft: each truth item takes the unused read item of the same net price. */
export function scoreDraft(draft: ScanDraft | null, truth: DraftTruth): DraftScore {
  const read = (draft?.items ?? []).map((item) => ({
    name: item.name,
    price: item.line_minor - (item.coupon_minor ?? 0),
    used: false,
  }));
  let found = 0;
  let names = 0;
  for (const t of truth.items) {
    const same = read.filter((r) => !r.used && r.price === t.line_minor);
    const best = same.sort(
      (x, y) => nameLikeness(y.name, t.name) - nameLikeness(x.name, t.name),
    )[0];
    if (best === undefined) continue;
    best.used = true;
    found += 1;
    if (nameLikeness(best.name, t.name) >= 0.5) names += 1;
  }
  return {
    found,
    names,
    extra: read.filter((r) => !r.used).length,
    truthItems: truth.items.length,
    totalOk: (draft?.total_minor ?? null) === truth.total_minor,
  };
}

export function formatDraftScore(label: string, s: DraftScore): string {
  return `${label.padEnd(16)} found ${s.found}/${s.truthItems}  names ${s.names}  extra ${s.extra}  total ${s.totalOk ? 'ok' : 'wrong'}`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dump = option(args, '--dump');
  const photos = localPhotos(args);
  if (photos === null) return;
  const { dir, truthFile, files } = photos;
  const truth = JSON.parse(readFileSync(truthFile, 'utf8')) as TruthFile;
  const playwright = load<{ chromium: { launch(options: object): Promise<Browser> } }>(
    'tests/e2e',
    '@playwright/test',
  );
  const ort = loadRuntime('node', EVAL_ROOT);
  const spec = MODELS.find((m) => m.id === 'v4-en-fp16');
  const reader =
    ort === null || spec === undefined ? null : await createReader(ort, spec, EVAL_ROOT);
  if (reader === null || playwright === null) {
    console.log('skipped: onnxruntime-node, the reader models or Playwright are not installed');
    return;
  }
  const browser = await playwright.chromium.launch(chromiumOptions());
  const sum = { found: 0, names: 0, extra: 0, items: 0, totals: 0 };
  try {
    for (const file of files) {
      const photo = await decode(browser, readFileSync(join(dir, file)));
      const [image] = prepareReceiptReadings(photo.rgba, photo.width, photo.height, [
        PADDLE_READING,
      ]).images;
      const boxes = await reader.read(pictureFromGrey(image as GreyImage), {});
      const page = toOcrPage(boxes, 'rows');
      if (dump !== undefined) {
        // The text holds receipt data: write it only outside the repository.
        mkdirSync(dump, { recursive: true });
        writeFileSync(join(dump, `${file}.txt`), page.lines.map((l) => l.text).join('\n'));
      }
      const { draft } = parseReceiptText(page, { currency: truth.currency, locale: 'en' });
      if (dump !== undefined) {
        writeFileSync(join(dump, `${file}.json`), JSON.stringify(draft, null, 1));
      }
      const t = truth.photos[file];
      if (t === undefined) {
        console.log(`${file}: ${draft.items.length} items (no truth)`);
        continue;
      }
      const s = scoreDraft(draft, t);
      console.log(formatDraftScore(file, s));
      sum.found += s.found;
      sum.names += s.names;
      sum.extra += s.extra;
      sum.items += s.truthItems;
      sum.totals += s.totalOk ? 1 : 0;
    }
  } finally {
    await browser.close();
  }
  console.log('\n| found | names | extra | totals |');
  console.log(`| ${sum.found}/${sum.items} | ${sum.names} | ${sum.extra} | ${sum.totals} |`);
}

runIfMain(import.meta.url, main);
