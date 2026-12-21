/**
 * OCR bake-off (D33): on-device readers on the same receipt photos, with the same layout parser,
 * page merge, draft, and scoring as receipt-photos.ts. A script for a developer, not part of the
 * normal test run; nothing here ships. Measure a new device reader here before it goes in
 * (docs/guide/developer-guide.md, "Adding a receipt reader").
 *
 *   pnpm --filter @balance/eval ocr-bakeoff -- \
 *     [--dir tests/eval/local-receipts/costco-uk] \
 *     [--truth packages/core/test/receipt/fixtures/uk-warehouse.truth.json] \
 *     [--runs "v4-en:soft;v4-en:raw"] \
 *     [--runtime node|web] [--threads N] [--det-limit 1600] [--verbose] [--dump out-folder]
 *     [--orders "1,2,2,3,5,4,4,6,7;1,3,2,4,6,5,7,7"]
 *
 * `--orders` merges the same readings again with the photos in each order given (1-based, a
 * photo may repeat), as a member taking photos sloppily would, and prints the lines found.
 *
 * A run is `engine:input`, with an optional `@N` (detector side in px) and an optional `/seg` (hand
 * the reader's segments to the layout reader as they are, instead of joining the segments of a row
 * first). Engines: the ONNX model pairs of paddle-engine.ts (`v3-en`, `v4-en`, `v4-en-fp16` (the
 * app's files), `v4-en-int8`, `v5-mobile`). Inputs: `soft` (the app's preparation,
 * `prepareReceiptView`), `raw` (the upright photo in colour), `grey` (the photo in grey). Older
 * inputs, fused runs and Tesseract stay as rows in tests/eval/results. Runs are split on `;`. The
 * reading code is core's (`readOcrBoxes`), the same as the app's worker.
 *
 * Skips with code 0 when the photo folder, the browser, or the optional packages are absent.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  greyFromRgba,
  layoutScanDraft,
  pictureFromGrey,
  toOcrPage,
  mergeReceiptPages,
  prepareReceiptView,
  readReceiptLayout,
  type GreyImage,
  type OcrGrouping,
  type OcrPage,
  type OcrPicture,
  type ReadBox,
} from '@balance/receipt-reader';
import {
  MODELS,
  createReader,
  loadRuntime,
  type PaddleReader,
  type Runtime,
} from './paddle-engine';
import { decode, load, type Browser } from './receipt-photos';
import {
  alignToTruth,
  formatChecks,
  scoreLines,
  scoreTotals,
  type ReceiptTruth,
} from './receipt-truth';
import { rawQuality, moneyFixes, type RawQuality } from './bakeoff-score';
import { chromiumOptions, EVAL_ROOT, localPhotos, option, runIfMain } from './cli';

const DEFAULT_RUNS = [
  'v4-en:soft',
  'v3-en:soft',
  'v4-en:soft/seg',
  'v4-en:raw',
  'v4-en:grey',
  'v5-mobile:soft',
  'v5-mobile:raw',
].join(';');

interface Reading {
  readonly engine: string;
  readonly input: string;
  readonly grouping: OcrGrouping;
  /** Longest side of the detector input, or undefined for the engine default. */
  readonly detLimit: number | undefined;
}

/** RGB (alpha dropped) from RGBA. */
function rgbFromRgba(rgba: ArrayLike<number>, width: number, height: number): OcrPicture {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < width * height; i += 1, j += 3) {
    data[j] = rgba[i * 4] ?? 0;
    data[j + 1] = rgba[i * 4 + 1] ?? 0;
    data[j + 2] = rgba[i * 4 + 2] ?? 0;
  }
  return { width, height, channels: 3, data };
}

function parseReading(text: string): Reading {
  const [head, tail] = text.split('/');
  const [engine, rest] = (head ?? '').split(':');
  const [input, limit] = (rest ?? 'soft').split('@');
  return {
    engine: engine ?? '',
    input: input ?? 'soft',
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
    .map((r) => ({ label: r, reading: parseReading(r) }));
  const photos = localPhotos(args);
  if (photos === null) return;
  const { dir, truthFile, files } = photos;
  const playwright = load<{ chromium: { launch(options: object): Promise<Browser> } }>(
    'tests/e2e',
    '@playwright/test',
  );
  if (playwright === null) {
    console.log('skipped: Playwright (tests/e2e) is not installed');
    return;
  }
  const ort = loadRuntime(runtime, EVAL_ROOT);
  if (ort === null) {
    console.log(`skipped: onnxruntime-${runtime} is not installed in tests/eval`);
    return;
  }
  if (ort.env?.wasm !== undefined && threads > 0) ort.env.wasm.numThreads = threads;
  const sessionOptions: Record<string, unknown> =
    runtime === 'node'
      ? { executionProviders: ['cpu'], ...(threads > 0 ? { intraOpNumThreads: threads } : {}) }
      : { executionProviders: ['wasm'] };

  const truth = JSON.parse(readFileSync(truthFile, 'utf8')) as ReceiptTruth;
  const options = { currency: truth.currency, locale: 'en' as const };

  // The photos, decoded once, and their preparations, made once.
  const browser = await playwright.chromium.launch(chromiumOptions());
  const decoded: { width: number; height: number; rgba: Uint8Array }[] = [];
  try {
    for (const file of files) decoded.push(await decode(browser, readFileSync(join(dir, file))));
  } finally {
    await browser.close();
  }
  // The preparation of each photo, made once on first use, with the time it took.
  const prepared = new Map<number, { image: GreyImage; ms: number }>();
  const preparedPhoto = (i: number) => {
    const hit = prepared.get(i);
    if (hit !== undefined) return hit;
    const { rgba, width, height } = decoded[i] as (typeof decoded)[number];
    const started = Date.now();
    const { image } = prepareReceiptView(rgba, width, height);
    const made = { image, ms: Date.now() - started };
    prepared.set(i, made);
    return made;
  };
  const inputPicture = (i: number, input: string): OcrPicture => {
    const photo = decoded[i] as (typeof decoded)[number];
    if (input === 'raw') return rgbFromRgba(photo.rgba, photo.width, photo.height);
    if (input === 'grey')
      return pictureFromGrey(greyFromRgba(photo.rgba, photo.width, photo.height));
    if (input !== 'soft') throw new Error(`unknown input ${input}`);
    return pictureFromGrey(preparedPhoto(i).image);
  };

  // Engines, made on first use.
  const readers = new Map<string, PaddleReader | null>();
  const cache = new Map<string, ReadResult>();

  const readAll = async (r: Reading): Promise<ReadResult | null> => {
    const key = `${r.engine}:${r.input}${r.detLimit === undefined ? '' : `@${r.detLimit}`}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const pages: OcrPage[] = [];
    const rowPages: OcrPage[] = [];
    const ms: number[] = [];
    const spec = MODELS.find((m) => m.id === r.engine);
    if (spec === undefined) throw new Error(`unknown engine ${r.engine}`);
    if (!readers.has(spec.id)) {
      const reader = await createReader(ort, spec, EVAL_ROOT, sessionOptions);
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
      ms.push(Date.now() - t + (r.input === 'soft' ? preparedPhoto(i).ms : 0));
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
  for (const run of runs) {
    const { reading } = run;
    const base = await readAll({ ...reading, grouping: 'rows' });
    if (base === null) {
      console.log(`| ${run.label} | skipped (engine not available) |`);
      continue;
    }
    const result =
      reading.grouping === 'segments'
        ? (cache.get(
            `${reading.engine}:${reading.input}${reading.detLimit === undefined ? '' : `@${reading.detLimit}`}/seg`,
          ) ?? base)
        : base;
    const pages = files.map((_f, i) => readReceiptLayout(result.pages[i] as OcrPage, options, i));
    const merged = mergeReceiptPages(pages, { currency: truth.currency });
    const score = scoreLines(merged.lines, truth.lines);
    const totals = scoreTotals(merged.totals, truth.totals);
    const fixes = moneyFixes(merged.lines, truth.lines, alignToTruth(merged.lines, truth.lines));
    const scan = layoutScanDraft(merged, { currency: truth.currency });
    const total = result.ms.reduce((a, b) => a + b, 0) / 1000;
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
    const q: RawQuality = rawQuality(result.rowPages, truth.lines);
    raws.push(
      `| ${run.label} | ${q.amounts}/${q.amountsExpected} | ${q.numbers}/${q.numbersExpected} | ${q.names}/${q.namesExpected} | ${q.rows} |`,
    );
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

runIfMain(import.meta.url, main);
