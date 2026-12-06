/**
 * Scores the text of the Unlimited OCR 2 document model (Hugging Face `baidu/Unlimited-OCR-2`)
 * on receipt photos with the page merge and metrics of ocr-bakeoff.ts. A script for a developer,
 * not part of the normal test run. It does not run the model: it reads answers saved earlier, one
 * `<name>.txt` per photo (single page mode, read in name order) or one answer with a `<PAGE>`
 * marker per photo (multi page mode), and an optional `log.json` of `{ name, seconds }` records.
 *
 *   pnpm --filter @balance/eval uocr-score -- <answer folder> \
 *     [--truth packages/core/test/receipt/fixtures/uk-warehouse.truth.json] \
 *     [--mode boxes|text] [--merged] [--verbose]
 *
 * The model writes one block per printed row: `<BLOCK>label[x0, y0, x1, y1]<FORK>text`, with the
 * box in 0 to 999 of the picture. A table block (`<table>` HTML with one box) is split into one
 * line per row, each with an equal slice of the table's box. `boxes` (the default) hands the
 * lines with their boxes to the layout reader, like an OCR engine; `text` hands only the text,
 * one row per line. `--merged` reads all pages of the answer as one page instead of merging them
 * (the model's own merge).
 *
 * The answers hold receipt data: keep them outside the repository.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  mergeReceiptPages,
  readReceiptLayout,
  type OcrLine,
  type OcrPage,
  type ReceiptLayoutPage,
} from '@balance/core';
import { ROOT } from './receipt-photos';
import {
  alignToTruth,
  formatChecks,
  scoreLines,
  scoreTotals,
  type ReceiptTruth,
} from './receipt-truth';
import { moneyFixes, rawQuality } from './bakeoff-score';

/** The model's boxes are in 0 to 999 of the picture: read as a picture of this size. */
const SIDE = 1000;

const BLOCK = /^<BLOCK>([a-z_]*)(?:<LEVEL\d+>)?\[(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\]<FORK>(.*)$/;

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

/** Text of a block: HTML tags, entities and markdown marks off, table cells joined by spaces. */
function plain(text: string): string {
  return text
    .replace(/<\/t[dh]>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/^#+\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lines with an equal slice each of a block's box, top to bottom. */
function sliced(texts: readonly string[], x0: number, y0: number, x1: number, y1: number) {
  const step = (y1 - y0) / Math.max(1, texts.length);
  return texts.map((text, i) => ({
    text,
    bbox: { x0, x1, y0: Math.round(y0 + i * step), y1: Math.round(y0 + (i + 1) * step) },
  }));
}

/**
 * One page of the answer as OCR lines. A block of several rows (a table, or text on more than
 * one line) gives one line per row. Text before the first block header has no box.
 */
export function answerPage(answer: string): OcrPage {
  const blocks: string[] = [];
  for (const raw of answer.split('\n')) {
    const row = raw.trim();
    if (row === '') continue;
    if (row.startsWith('<BLOCK>') || blocks.length === 0) blocks.push(row);
    else blocks[blocks.length - 1] += `\n${row}`;
  }
  const lines: OcrLine[] = [];
  for (const block of blocks) {
    const m = BLOCK.exec(block.split('\n')[0] ?? '');
    const body = m === null ? block : [m[6] ?? '', ...block.split('\n').slice(1)].join('\n');
    const rows = (body.includes('<tr') ? body.split(/<\/tr>/) : body.split('\n'))
      .map(plain)
      .filter((t) => t !== '');
    if (m === null) {
      for (const text of rows) lines.push({ text });
      continue;
    }
    const [x0, y0, x1, y1] = [m[2], m[3], m[4], m[5]].map(Number) as [
      number,
      number,
      number,
      number,
    ];
    lines.push(...sliced(rows, x0, y0, x1, y1));
  }
  return { lines, width: SIDE, height: SIDE };
}

/** The pages of an answer, split on `<PAGE>`. */
export function answerPages(answer: string): string[] {
  const parts = answer.split('<PAGE>');
  return (parts.length > 1 ? parts.slice(1) : parts).map((p) => p.trim());
}

function main(): void {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const valued = new Set(['--truth', '--mode']);
  const first = args.find((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));
  const dir = first === undefined ? undefined : resolve(first);
  if (dir === undefined || !existsSync(dir)) {
    console.log('usage: uocr-score <answer folder> [--truth file] [--mode boxes|text] [--merged]');
    return;
  }
  const truthFile = resolve(
    option(args, '--truth') ??
      join(ROOT, 'packages/core/test/receipt/fixtures/uk-warehouse.truth.json'),
  );
  const mode = option(args, '--mode') ?? 'boxes';
  const asOne = args.includes('--merged');
  const verbose = args.includes('--verbose');
  const truth = JSON.parse(readFileSync(truthFile, 'utf8')) as ReceiptTruth;
  const options = { currency: truth.currency, locale: 'en' as const };

  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.txt'))
    .sort();
  const texts = files.flatMap((f) => answerPages(readFileSync(join(dir, f), 'utf8')));
  const ocr = texts.map(answerPage);
  const input = (p: OcrPage): OcrPage | string =>
    mode === 'text' ? p.lines.map((l) => l.text).join('\n') : p;
  let pages: ReceiptLayoutPage[];
  if (asOne) {
    const one: OcrPage = {
      lines: ocr.flatMap((p, i) =>
        p.lines.map((l) =>
          l.bbox === undefined || l.bbox === null
            ? { text: l.text }
            : {
                text: l.text,
                bbox: {
                  x0: l.bbox.x0,
                  x1: l.bbox.x1,
                  y0: l.bbox.y0 + i * SIDE,
                  y1: l.bbox.y1 + i * SIDE,
                },
              },
        ),
      ),
      width: SIDE,
      height: SIDE * ocr.length,
    };
    pages = [readReceiptLayout(input(one), options, 0)];
  } else {
    pages = ocr.map((p, i) => readReceiptLayout(input(p), options, i));
  }
  const merged = mergeReceiptPages(pages, { currency: truth.currency });
  const score = scoreLines(merged.lines, truth.lines);
  const totals = scoreTotals(merged.totals, truth.totals);
  const map = alignToTruth(merged.lines, truth.lines);
  const fixes = moneyFixes(merged.lines, truth.lines, map);
  const overlaps = merged.seams.filter((x) => x.matched > 0).length;
  let seconds = 0;
  const log = join(dir, 'log.json');
  if (existsSync(log)) {
    const records = JSON.parse(readFileSync(log, 'utf8')) as { seconds: number }[];
    seconds = records.reduce((a, r) => a + r.seconds, 0);
  }
  const perPhoto = ocr.length > 0 ? seconds / ocr.length : 0;
  console.log(
    '| run | found | names | prices | numbers | codes | coupons | extra | overlaps | checks | totals | money fixes | s/photo | s/all |',
  );
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  console.log(
    `| ${mode}${asOne ? ' as one page' : ''} | ${score.found}/${score.expected} | ${score.names} | ${score.prices} | ${score.numbers} | ${score.codes} | ${score.coupons}/${score.couponsExpected} | ${score.extra} | ${overlaps}/${Math.max(0, merged.order.length - 1)} | ${merged.checks.filter((c) => c.ok).length}/${merged.checks.length} | ${Object.values(totals).filter(Boolean).length}/${Object.keys(totals).length} | ${fixes.total} | ${perPhoto.toFixed(1)} | ${seconds.toFixed(1)} |`,
  );
  const missed = truth.lines.map((_t, k) => k).filter((k) => !map.includes(k));
  console.log(
    `\n${ocr.length} pages; missed truth lines ${missed.map((k) => k + 1).join(' ') || 'none'}; order ${merged.order.map((k) => k + 1).join(' ')}; seams ${merged.seams.map((x) => x.matched).join(' ')}; fixes ${JSON.stringify(fixes)}`,
  );
  console.log(
    `totals ${Object.entries(totals)
      .map(([k, v]) => `${k} ${v ? 'ok' : 'wrong'}`)
      .join(', ')}; checks ${formatChecks(merged.checks)}`,
  );
  const q = rawQuality(ocr, truth.lines);
  console.log(
    `text before the parser: amounts ${q.amounts}/${q.amountsExpected}, item numbers ${q.numbers}/${q.numbersExpected}, names ${q.names}/${q.namesExpected}, rows ${q.rows}`,
  );
  if (verbose) {
    merged.lines.forEach((l, i) => {
      const k = map[i] ?? -1;
      const t = truth.lines[k];
      const flag =
        t === undefined
          ? 'EXTRA'
          : [
              l.lineMinor !== t.lineMinor ? `amount ${String(t.lineMinor)}` : '',
              l.itemNumber !== t.itemNumber ? 'number' : '',
              l.taxCode !== t.taxCode ? `code ${String(t.taxCode)}` : '',
            ]
              .filter((x) => x !== '')
              .join(' ');
      console.log(
        `${String(k + 1).padStart(3)} ${l.name} ${String(l.lineMinor)} ${String(l.taxCode)} ${flag}`,
      );
    });
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
