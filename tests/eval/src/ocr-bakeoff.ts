/**
 * OCR bake-off (D33): other on-device readers than Tesseract on the same receipt photos, with
 * the same layout parser, page merge, draft, and scoring as receipt-photos.ts. A script for a
 * developer, not part of the normal test run; nothing here ships.
 *
 *   pnpm --filter @balance/eval ocr-bakeoff -- \
 *     [--dir tests/eval/local-receipts/costco-uk] \
 *     [--truth packages/core/test/receipt/fixtures/uk-warehouse.truth.json] \
 *     [--runs "v4-en:straight1;v4-en:raw;tesseract:straight1+v4-en:raw"] \
 *     [--runtime node|web] [--threads N] [--det-limit 1600] [--verbose] [--dump out-folder]
 *     [--orders "1,2,2,3,5,4,4,6,7;1,3,2,4,6,5,7,7"]
 *
 * `--orders` merges the same readings again with the photos in each order given (1-based, a
 * photo may repeat), as a member taking photos sloppily would, and prints the lines found.
 *
 * A run is one or more readings joined by `+`; the readings of a photo are parsed one by one
 * and voted by `fuseReadings`, then the photos are merged. A reading is `engine:input`, with an
 * optional `@N` (detector side in px) and an optional `/seg` (hand the reader's segments to the
 * layout reader as they are, instead of joining the segments of a row first). Engines:
 * `tesseract`, and the ONNX model pairs of paddle-engine.ts (`v3-en`, `v4-en`, `v4-en-fp16`
 * (the app's files), `v4-en-int8`, `v5-mobile`). Inputs: `straight1..3` (Tesseract's
 * preparations, `RECEIPT_READINGS`), `soft` (the app's PaddleOCR preparation, `PADDLE_READING`),
 * `soft-flat`, `soft-w1200`, `soft-native`, `soft-t200` (variants of it), `raw` (the upright
 * photo in colour), `grey` (the photo in grey). Runs are split on `;`. The reading code is
 * core's (`readOcrBoxes`), the same as the app's worker.
 *
 * Skips with code 0 when the photo folder, the browser, or the optional packages are absent.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  PADDLE_READING,
  RECEIPT_READINGS,
  fuseReadings,
  greyFromRgba,
  layoutScanDraft,
  pictureFromGrey,
  rgbFromRgba,
  toOcrPage,
  mergeReceiptPages,
  prepareReceiptReadings,
  readReceiptLayout,
  type GreyImage,
  type OcrGrouping,
  type OcrPage,
  type OcrPicture,
  type ReadBox,
  type ReceiptLayoutPage,
  type ReceiptReadingOptions,
} from '@balance/core';
import {
  MODELS,
  createReader,
  loadRuntime,
  type PaddleReader,
  type Runtime,
} from './paddle-engine';
import {
  ROOT,
  decode,
  encodeGreyPng,
  load,
  tesseractLines,
  type Browser,
  type Tesseract,
} from './receipt-photos';
import {
  alignToTruth,
  formatChecks,
  scoreLines,
  scoreTotals,
  type ReceiptTruth,
} from './receipt-truth';
import { rawQuality, moneyFixes, type RawQuality } from './bakeoff-score';

const EVAL_ROOT = join(ROOT, 'tests/eval');

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

const DEFAULT_RUNS = [
  'tesseract:straight1',
  'v3-en:straight1',
  'v4-en:straight1',
  'v4-en:straight1/seg',
  'v4-en:raw',
  'v4-en:grey',
  'v5-mobile:straight1',
  'v5-mobile:raw',
  'tesseract:straight1+v4-en:straight1',
  'tesseract:straight1+v4-en:raw',
  'tesseract:straight1+v4-en:straight1+v4-en:raw',
].join(';');

interface Reading {
  readonly engine: string;
  readonly input: string;
  readonly grouping: OcrGrouping;
  /** Longest side of the detector input, or undefined for the engine default. */
  readonly detLimit: number | undefined;
}

/**
 * The preparations of core by input name. `straight1..3` are `RECEIPT_READINGS` (the Tesseract
 * path); `soft` is the straightened grey with no threshold (`PADDLE_READING`); the others vary it.
 */
const INPUTS: Readonly<Record<string, ReceiptReadingOptions>> = {
  straight1: RECEIPT_READINGS[0] as ReceiptReadingOptions,
  straight2: RECEIPT_READINGS[1] as ReceiptReadingOptions,
  straight3: RECEIPT_READINGS[2] as ReceiptReadingOptions,
  soft: PADDLE_READING,
  'soft-flat': { ...PADDLE_READING, contrast: false },
  'soft-w1200': { ...PADDLE_READING, paperWidth: 1200 },
  'soft-native': { ...PADDLE_READING, paperWidth: null },
  'soft-t200': { ...PADDLE_READING, threshold: 200 },
};

function parseReading(text: string): Reading {
  const [head, tail] = text.split('/');
  const [engine, rest] = (head ?? '').split(':');
  const [input, limit] = (rest ?? 'straight1').split('@');
  return {
    engine: engine ?? '',
    input: input ?? 'straight1',
    grouping: tail === 'seg' ? 'segments' : 'rows',
    detLimit: limit === undefined ? undefined : Number(limit),
  };
}

/** Where a reading spent its time, per photo, in ms. */
interface ReadResult {
  readonly pages: OcrPage[];
  readonly rowPages: OcrPage[];
  readonly ms: number[];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = resolve(option(args, '--dir') ?? join(ROOT, 'tests/eval/local-receipts/costco-uk'));
  const truthFile = resolve(
    option(args, '--truth') ??
      join(ROOT, 'packages/core/test/receipt/fixtures/uk-warehouse.truth.json'),
  );
  const runtime = (option(args, '--runtime') ?? 'node') as Runtime;
  const threads = Number(option(args, '--threads') ?? 0);
  const detLimit = option(args, '--det-limit');
  const verbose = args.includes('--verbose');
  const dump = option(args, '--dump');
  const orders = (option(args, '--orders') ?? '')
    .split(';')
    .map((o) => o.trim())
    .filter((o) => o !== '')
    .map((o) => o.split(',').map((x) => Number(x.trim()) - 1));
  const runs = (option(args, '--runs') ?? DEFAULT_RUNS)
    .split(';')
    .map((r) => r.trim())
    .filter((r) => r !== '')
    .map((r) => ({ label: r, readings: r.split('+').map(parseReading) }));
  if (!existsSync(dir)) {
    console.log(`skipped: no photo folder at ${dir} (local photos are not in the repository)`);
    return;
  }
  const files = readdirSync(dir)
    .filter((f) => ['.jpg', '.jpeg', '.png', '.webp'].includes(extname(f).toLowerCase()))
    .sort();
  if (files.length === 0) {
    console.log(`skipped: no photos in ${dir}`);
    return;
  }
  const playwright = load<{ chromium: { launch(): Promise<Browser> } }>(
    'tests/e2e',
    '@playwright/test',
  );
  if (playwright === null) {
    console.log('skipped: Playwright (tests/e2e) is not installed');
    return;
  }
  const needTesseract = runs.some((r) => r.readings.some((x) => x.engine === 'tesseract'));
  const tesseract = needTesseract ? load<Tesseract>('apps/web', 'tesseract.js') : null;
  if (needTesseract && tesseract === null) {
    console.log('skipped: tesseract.js (apps/web) is not installed');
    return;
  }
  const ort = runs.some((r) => r.readings.some((x) => x.engine !== 'tesseract'))
    ? loadRuntime(runtime, EVAL_ROOT)
    : null;
  if (ort === null && runs.some((r) => r.readings.some((x) => x.engine !== 'tesseract'))) {
    console.log(`skipped: onnxruntime-${runtime} is not installed in tests/eval`);
    return;
  }
  if (ort?.env?.wasm !== undefined && threads > 0) ort.env.wasm.numThreads = threads;
  const sessionOptions: Record<string, unknown> =
    runtime === 'node'
      ? { executionProviders: ['cpu'], ...(threads > 0 ? { intraOpNumThreads: threads } : {}) }
      : { executionProviders: ['wasm'] };

  const truth = JSON.parse(readFileSync(truthFile, 'utf8')) as ReceiptTruth;
  const options = { currency: truth.currency, locale: 'en' as const };

  // The photos, decoded once, and their preparations, made once.
  const browser = await playwright.chromium.launch();
  const decoded: { width: number; height: number; rgba: Uint8Array }[] = [];
  try {
    for (const file of files) decoded.push(await decode(browser, readFileSync(join(dir, file))));
  } finally {
    await browser.close();
  }
  // The preparations of each photo, made once per input name on first use.
  const prepared = new Map<string, GreyImage[]>();
  const prepMs = new Map<string, number[]>();
  const preparedFor = (input: string): GreyImage[] => {
    const hit = prepared.get(input);
    if (hit !== undefined) return hit;
    const reading = INPUTS[input];
    if (reading === undefined) throw new Error(`unknown input ${input}`);
    const images: GreyImage[] = [];
    const ms: number[] = [];
    for (const photo of decoded) {
      const t = Date.now();
      images.push(
        prepareReceiptReadings(photo.rgba, photo.width, photo.height, [reading])
          .images[0] as GreyImage,
      );
      ms.push(Date.now() - t);
    }
    prepared.set(input, images);
    prepMs.set(input, ms);
    return images;
  };
  const prepTime = (input: string, i: number): number => prepMs.get(input)?.[i] ?? 0;
  const inputPicture = (i: number, input: string): OcrPicture => {
    const photo = decoded[i] as (typeof decoded)[number];
    if (input === 'raw') return rgbFromRgba(photo.rgba, photo.width, photo.height);
    if (input === 'grey')
      return pictureFromGrey(greyFromRgba(photo.rgba, photo.width, photo.height));
    return pictureFromGrey(preparedFor(input)[i] as GreyImage);
  };

  // Engines, made on first use.
  const readers = new Map<string, PaddleReader | null>();
  let worker: Awaited<ReturnType<Tesseract['createWorker']>> | null = null;
  const cache = new Map<string, ReadResult>();

  const readAll = async (r: Reading): Promise<ReadResult | null> => {
    const key = `${r.engine}:${r.input}${r.detLimit === undefined ? '' : `@${r.detLimit}`}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const pages: OcrPage[] = [];
    const rowPages: OcrPage[] = [];
    const ms: number[] = [];
    if (r.engine === 'tesseract') {
      if (worker === null && tesseract !== null) {
        const langPath = join(
          dirname(
            createRequire(join(ROOT, 'apps/web/package.json')).resolve('@tesseract.js-data/eng'),
          ),
          '4.0.0_best_int',
        );
        worker = await tesseract.createWorker('eng', 1, {
          langPath,
          cacheMethod: 'none',
          gzip: true,
        });
        await worker.setParameters({
          tessedit_pageseg_mode: '6',
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        });
      }
      if (worker === null) return null;
      for (let i = 0; i < files.length; i += 1) {
        const pic = inputPicture(i, r.input);
        const grey: GreyImage = { width: pic.width, height: pic.height, data: pic.data };
        if (pic.channels === 3) {
          // Tesseract reads grey here; a colour photo goes through the grey of core.
          const photo = decoded[i] as (typeof decoded)[number];
          Object.assign(grey, greyFromRgba(photo.rgba, photo.width, photo.height));
        }
        const t = Date.now();
        const result = await worker.recognize(
          encodeGreyPng(grey),
          {},
          { blocks: true, text: false },
        );
        const page = { lines: tesseractLines(result) };
        ms.push(Date.now() - t + prepTime(r.input, i));
        pages.push(page);
        rowPages.push(page);
      }
    } else {
      const spec = MODELS.find((m) => m.id === r.engine);
      if (spec === undefined) throw new Error(`unknown engine ${r.engine}`);
      if (!readers.has(spec.id)) {
        const reader =
          ort === null ? null : await createReader(ort, spec, EVAL_ROOT, sessionOptions);
        readers.set(spec.id, reader);
        if (reader === null) console.log(`skipped engine ${spec.id}: model package not installed`);
        else
          console.log(
            `engine ${spec.id}: ${spec.title}, ${(reader.modelBytes / 1e6).toFixed(1)} MB of models, onnxruntime-${runtime}`,
          );
      }
      const reader = readers.get(spec.id) ?? null;
      if (reader === null) return null;
      const boxes: ReadBox[][] = [];
      for (let i = 0; i < files.length; i += 1) {
        const pic = inputPicture(i, r.input);
        const t = Date.now();
        boxes.push(
          await reader.read(
            pic,
            (r.detLimit ?? detLimit) === undefined
              ? {}
              : { detLimit: Number(r.detLimit ?? detLimit) },
          ),
        );
        ms.push(Date.now() - t + prepTime(r.input, i));
        if (verbose)
          console.log(
            `  ${key} photo ${i + 1}: ${pic.width}x${pic.height}, detector ${reader.times.det} ms, recogniser ${reader.times.rec} ms, ${boxes[i]?.length ?? 0} boxes`,
          );
      }
      // Both groupings are cached: the OCR is the same.
      cache.set(`${key}/seg`, {
        pages: boxes.map((b) => toOcrPage(b, 'segments')),
        rowPages: boxes.map((b) => toOcrPage(b, 'rows')),
        ms,
      });
      for (const b of boxes) {
        pages.push(toOcrPage(b, 'rows'));
        rowPages.push(toOcrPage(b, 'rows'));
      }
    }
    const result = { pages, rowPages, ms };
    cache.set(key, result);
    if (dump !== undefined) {
      // The text holds receipt data: write it only to a folder outside the repository.
      mkdirSync(dump, { recursive: true });
      rowPages.forEach((p, i) =>
        writeFileSync(
          join(dump, `${key.replace(/[^a-z0-9-]+/gi, '_')}-${i + 1}.txt`),
          p.lines.map((l) => l.text).join('\n'),
        ),
      );
    }
    return result;
  };

  console.log(
    '\n| run | found | names | prices | numbers | codes | coupons | extra | overlaps | checks | totals | money fixes | s/photo | s/7 |',
  );
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  const details: string[] = [];
  const raws: string[] = [];
  try {
    for (const run of runs) {
      const results: ReadResult[] = [];
      let missing = false;
      for (const reading of run.readings) {
        const base = await readAll({ ...reading, grouping: 'rows' });
        if (base === null) {
          missing = true;
          break;
        }
        const res =
          reading.grouping === 'segments'
            ? (cache.get(
                `${reading.engine}:${reading.input}${reading.detLimit === undefined ? '' : `@${reading.detLimit}`}/seg`,
              ) ?? base)
            : base;
        results.push(res);
      }
      if (missing) {
        console.log(`| ${run.label} | skipped (engine not available) |`);
        continue;
      }
      const pages: ReceiptLayoutPage[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const read = results.map((res) => readReceiptLayout(res.pages[i] as OcrPage, options, i));
        pages.push(fuseReadings(read));
      }
      const merged = mergeReceiptPages(pages, { currency: truth.currency });
      const score = scoreLines(merged.lines, truth.lines);
      const totals = scoreTotals(merged.totals, truth.totals);
      const fixes = moneyFixes(merged.lines, truth.lines, alignToTruth(merged.lines, truth.lines));
      const scan = layoutScanDraft(merged, { currency: truth.currency });
      const msAll = files.map((_f, i) => results.reduce((a, r) => a + (r.ms[i] ?? 0), 0));
      const total = msAll.reduce((a, b) => a + b, 0) / 1000;
      const overlaps = merged.seams.filter((x) => x.matched > 0).length;
      console.log(
        `| ${run.label} | ${score.found}/${score.expected} | ${score.names} | ${score.prices} | ${score.numbers} | ${score.codes} | ${score.coupons}/${score.couponsExpected} | ${score.extra} | ${overlaps}/${Math.max(0, merged.order.length - 1)} | ${merged.checks.filter((c) => c.ok).length}/${merged.checks.length} | ${Object.values(totals).filter(Boolean).length}/${Object.keys(totals).length} | ${fixes.total} | ${(total / files.length).toFixed(1)} | ${total.toFixed(1)} |`,
      );
      for (const order of orders) {
        const picked = order.flatMap((k) => {
          const page = pages[k];
          return page === undefined ? [] : [page];
        });
        const again = mergeReceiptPages(
          picked.map((p, i) => ({ ...p, lines: p.lines.map((l) => ({ ...l, page: i })) })),
          { currency: truth.currency },
        );
        const s2 = scoreLines(again.lines, truth.lines);
        const f2 = moneyFixes(again.lines, truth.lines, alignToTruth(again.lines, truth.lines));
        details.push(
          `${run.label} order ${order.map((k) => k + 1).join(' ')}: ${again.lines.length} lines, found ${s2.found}/${s2.expected}, extra ${s2.extra}, money fixes ${f2.total}, checks ${again.checks.filter((c) => c.ok).length}/${again.checks.length}`,
        );
      }
      const map = alignToTruth(merged.lines, truth.lines);
      const missed = truth.lines.map((_t, k) => k).filter((k) => !map.includes(k));
      details.push(
        `${run.label}: missed truth lines ${missed.map((k) => k + 1).join(' ') || 'none'}; order ${merged.order.map((k) => k + 1).join(' ')}; seams ${merged.seams.map((x) => x.matched).join(' ')}; fixes ${JSON.stringify(fixes)}; totals ${Object.entries(
          totals,
        )
          .map(([k, v]) => `${k} ${v ? 'ok' : 'wrong'}`)
          .join(
            ', ',
          )}; checks ${formatChecks(merged.checks)}; draft ${scan.draft.items.length} items, total ${String(scan.draft.total_minor)}`,
      );
      if (run.readings.length === 1) {
        const q: RawQuality = rawQuality(results[0]?.rowPages ?? [], truth.lines);
        raws.push(
          `| ${run.label} | ${q.amounts}/${q.amountsExpected} | ${q.numbers}/${q.numbersExpected} | ${q.names}/${q.namesExpected} | ${q.rows} |`,
        );
      }
    }
  } finally {
    if (worker !== null) await (worker as { terminate(): Promise<unknown> }).terminate();
  }
  console.log('\nengine text alone (any photo, before the parser):');
  console.log('| reading | amounts | item numbers | names | rows read |');
  console.log('|---|---|---|---|---|');
  for (const r of raws) console.log(r);
  console.log('');
  for (const d of details) console.log(d);
  console.log(
    `\npeak memory (max RSS of this process): ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
