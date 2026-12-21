/**
 * Single receipt photos read by the receipt reader of core, scored against a hand-made draft truth.
 * A script for a developer, not part of the normal test run.
 *
 *   pnpm --filter @balance/eval single-photos -- --dir local-receipts/single \
 *     --truth ../../packages/receipt-reader/test/fixtures/single-photos.truth.json [--dump out-folder]
 *
 * Each photo is decoded in headless Chromium, prepared as the app does (`prepareReceiptView`), read
 * by the PaddleOCR models of the app, then drafted by the reader. Each draft is compared with the
 * truth of the photo: items found by price, names alike, the total.
 *
 * With `--llm`, each photo is also read by the server reader that the environment chooses
 * (`SCAN_PROVIDER`, default `anthropic`, and its keys; `--models a,b` for several) through the
 * API's own adapter, prompt and draft builder, with the OCR lines beside the photo as the app
 * sends them, and scored the same way (one `llm` row for each model). That sends the photos to
 * the provider.
 *
 * The photos hold personal data and stay in the git-ignored tests/eval/local-receipts folder.
 * With no such folder the script prints a note and ends with code 0, so CI is not affected.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  pictureFromGrey,
  prepareReceiptView,
  readReceiptLayout,
  stackReceiptPages,
  layoutScanDraft,
  toOcrPage,
} from '@balance/receipt-reader';
import { buildDraft, parseModelOutput, sniffScanImage } from '@balance/api';
import { SCAN_OCR_MAX_LINES, type ScanDraft, type ScanOcrLines } from '@balance/schema';
import { createReader, loadRuntime, MODELS } from './paddle-engine';
import { decode, load, type Browser } from './receipt-photos';
import {
  chromiumOptions,
  EVAL_ROOT,
  localPhotos,
  option,
  runIfMain,
  serverReaderSet,
  serverRuntime,
} from './cli';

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

/** The server reader of the API that the environment chooses, or null when none is set. */
function hostedReader(model?: string) {
  return serverReaderSet() ? serverRuntime(model) : null;
}

/** One photo with its OCR lines through the hosted reader, as the app sends them. */
async function hostedDraft(
  hosted: NonNullable<ReturnType<typeof hostedReader>>,
  bytes: Uint8Array,
  lines: readonly string[],
  currency: string,
): Promise<ScanDraft | null> {
  const mime = sniffScanImage(bytes);
  if (mime === null) return null;
  const ocr = lines.filter((l) => l.trim() !== '').slice(0, SCAN_OCR_MAX_LINES) as ScanOcrLines;
  const answer = await hosted.runtime.infer(
    [{ bytes, mime }],
    AbortSignal.timeout(hosted.config.timeoutMs),
    ocr.length > 0 ? ocr : null,
  );
  const output = parseModelOutput(answer);
  return output === null ? null : (buildDraft(output, currency, ocr.length)?.draft ?? null);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dump = option(args, '--dump');
  const models = (option(args, '--models') ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '');
  // One server reader for each model; no model given: the provider's own setting.
  const hosted = args.includes('--llm')
    ? (models.length === 0 ? [undefined] : models).flatMap((m) => hostedReader(m) ?? [])
    : [];
  if (args.includes('--llm') && hosted.length === 0) {
    console.log('no SCAN_PROVIDER or ANTHROPIC_API_KEY: --llm skipped');
  }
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
  const empty = () => ({ found: 0, names: 0, extra: 0, items: 0, totals: 0, failed: 0 });
  const ocrSum = empty();
  const sums: Record<string, ReturnType<typeof empty>> = { ocr: ocrSum };
  for (const h of hosted) sums[`llm ${h.config.model}`] = empty();
  const add = (sum: ReturnType<typeof empty>, s: DraftScore) => {
    sum.found += s.found;
    sum.names += s.names;
    sum.extra += s.extra;
    sum.items += s.truthItems;
    sum.totals += s.totalOk ? 1 : 0;
  };
  try {
    for (const file of files) {
      const bytes = readFileSync(join(dir, file));
      const photo = await decode(browser, bytes);
      const { image } = prepareReceiptView(photo.rgba, photo.width, photo.height);
      const boxes = await reader.read(pictureFromGrey(image), {});
      const page = toOcrPage(boxes, 'rows');
      if (dump !== undefined) {
        // The text holds receipt data: write it only outside the repository.
        mkdirSync(dump, { recursive: true });
        writeFileSync(join(dump, `${file}.txt`), page.lines.map((l) => l.text).join('\n'));
      }
      const { currency } = truth;
      const layout = readReceiptLayout(page, { currency, locale: 'en' });
      const { draft } = layoutScanDraft(stackReceiptPages([layout], { currency }), { currency });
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
      add(ocrSum, s);
      const lines = page.lines.map((l) => l.text);
      for (const h of hosted) {
        const sum = sums[`llm ${h.config.model}`] as ReturnType<typeof empty>;
        let read: ScanDraft | null = null;
        try {
          read = await hostedDraft(h, new Uint8Array(bytes), lines, truth.currency);
        } catch (err) {
          // A model that refuses images or the schema fails here: count it, and go on.
          sum.failed += 1;
          console.log(`  llm ${h.config.model}: failed (${(err as Error).message})`);
        }
        const score = scoreDraft(read, t);
        console.log(formatDraftScore(`  llm ${h.config.model}`, score));
        add(sum, score);
      }
    }
  } finally {
    await browser.close();
  }
  console.log('\n| reader | found | names | extra | totals | failed |');
  for (const [name, sum] of Object.entries(sums)) {
    console.log(
      `| ${name} | ${sum.found}/${sum.items} | ${sum.names} | ${sum.extra} | ${sum.totals} | ${sum.failed} |`,
    );
  }
}

runIfMain(import.meta.url, main);
