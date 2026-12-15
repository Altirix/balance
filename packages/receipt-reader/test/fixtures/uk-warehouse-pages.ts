import { readFileSync } from 'node:fs';
import type { OcrLine, OcrPage } from '../../src/index';

/*
 * Synthetic OCR pages of the UK warehouse receipt (uk-warehouse.truth.json): the printed rows of
 * the receipt, split into 7 overlapping photos like the real ones, with OCR noise like the real
 * reader gave: Z read as 7 or 2, "1x" as "Ix", junk words from the table around the paper, a
 * code letter cut at the paper edge, one amount misread in one photo, a fold that makes one row
 * unreadable, a stray copy of a row at a seam, and a misread total under a black bar.
 *
 * The header, card slip, and footer are made up: the numbers in them are not the real ones.
 */

export interface TruthLine {
  name: string;
  itemNumber: string;
  quantity: number;
  unitMinor: number;
  lineMinor: number;
  sign: '+' | '-';
  taxCode: string;
  discountOf?: number;
}

export interface Truth {
  currency: string;
  lines: TruthLine[];
  markers: { afterLine: number; text: string }[];
  totals: {
    totalMinor: number;
    totalExclMinor: number;
    taxMinor: number;
    pricesIncludeTax: boolean;
    taxGroups: { code: string; rateBasisPoints: number; netMinor: number; taxMinor: number }[];
    itemsSold: number;
    savingsMinor: number;
    couponCount: number;
    paymentMinor: number;
  };
}

export const TRUTH = JSON.parse(
  readFileSync(
    new URL('../../../core/test/receipt/fixtures/uk-warehouse.truth.json', import.meta.url),
    'utf8',
  ),
) as Truth;

function money(minor: number): string {
  return (Math.abs(minor) / 100).toFixed(2);
}

/** One printed row: a key, and the text left and right (the OCR reads them as two lines). */
interface PrintedRow {
  readonly key: string;
  readonly left: string;
  readonly right: string;
}

/** The printed rows of the whole receipt, top to bottom. */
export function printedRows(truth: Truth = TRUTH): PrintedRow[] {
  const rows: PrintedRow[] = [
    { key: 'h0', left: 'WAREHOUSE CLUB', right: '' },
    { key: 'h1', left: 'Example Whse (01234-000000)', right: '' },
    { key: 'h2', left: 'Example Wholesale UK Limited', right: '' },
    { key: 'h3', left: 'VAT No: 000 0000 00', right: '' },
    { key: 'h4', left: 'Trade 00000000000', right: '' },
    { key: 'h5', left: '**** START OF RETRIEVAL ****', right: '' },
    { key: 'h6', left: 'RETRIEVAL NUMBER: 1/100', right: '' },
  ];
  truth.lines.forEach((line, i) => {
    rows.push({ key: `n${i}`, left: line.name, right: '' });
    rows.push({
      key: `c${i}`,
      left: `${line.itemNumber}   ${line.quantity}x   ${money(line.unitMinor)}`,
      right: `${money(line.lineMinor)}${line.lineMinor < 0 ? '-' : ' '}${line.taxCode}`,
    });
    for (const m of truth.markers) {
      if (m.afterLine === i)
        rows.push({ key: `m${i}`, left: `**********${m.text}**********`, right: '' });
    }
  });
  const t = truth.totals;
  const [a, z] = t.taxGroups;
  rows.push(
    { key: 'e0', left: '**** END OF RETRIEVAL ****', right: '' },
    { key: 'e1', left: '**** TOTAL(INCL. VAT)', right: money(t.totalMinor) },
    { key: 'e2', left: 'PLEASE KEEP THIS FOR YOUR RECORDS', right: '' },
    { key: 'e3', left: 'Pan: XXXXXXXXXXXX1234 T', right: '' },
    { key: 'e4', left: 'Merchant ID: 99999999999999 Seq No: 4', right: '' },
    { key: 'e5', left: 'Tran ID: 111111111111....', right: '' },
    { key: 'e6', left: `AMOUNT: £${money(t.totalMinor)} - APPROVED`, right: '' },
    { key: 'e7', left: 'No CVM', right: '' },
    { key: 'e8', left: 'Card:DEBIT MASTERCARD CTLS EMV', right: '' },
    { key: 'e9', left: 'APPROVAL CODE:123456', right: '' },
    { key: 'e10', left: 'AID: A0000000099999', right: '' },
    { key: 'e11', left: '01/01/2026 12:00 100 1 200 300', right: '' },
    { key: 'e12', left: 'MasterCard', right: money(t.paymentMinor) },
    { key: 'e13', left: 'CHANGE', right: '0.00' },
    { key: 'v0', left: 'VAT Code      Excl Vat', right: 'VAT' },
    {
      key: 'v1',
      left: `${a?.code ?? 'A'} ${(a?.rateBasisPoints ?? 0) / 100}.00%   ${money(a?.netMinor ?? 0)}`,
      right: money(a?.taxMinor ?? 0),
    },
    {
      key: 'v2',
      left: `${z?.code ?? 'Z'} ${(z?.rateBasisPoints ?? 0) / 100}.00%   ${money(z?.netMinor ?? 0)}`,
      right: money(z?.taxMinor ?? 0),
    },
    { key: 'v3', left: '**** TOTAL(EXCL. VAT)', right: money(t.totalExclMinor) },
    { key: 'v4', left: 'VAT Amount', right: money(t.taxMinor) },
    { key: 'v5', left: `TOTAL NUMBER OF ITEMS SOLD = ${t.itemsSold}`, right: '' },
    {
      key: 'v6',
      left: `Savings: £${money(t.savingsMinor)}   ${t.couponCount} Coupon(s)`,
      right: '',
    },
    { key: 'v7', left: 'Congratulations as an executive member', right: '' },
    { key: 'v8', left: 'Visit our Membership Desk to learn more.', right: '' },
  );
  return rows;
}

/** Rows of each photo: from one key to another (both included). */
const PAGE_SPANS: readonly (readonly [string, string])[] = [
  ['h0', 'n10'],
  ['h3', 'n20'],
  ['c9', 'c32'],
  ['c22', 'n43'],
  ['c33', 'n54'],
  ['n44', 'v0'],
  ['c53', 'v8'],
];

/**
 * OCR noise of each photo: the text that the reader gave for a row, by key. A value of null
 * drops the row (the reader found nothing there). `+key` adds a row after `key`.
 */
const NOISE: readonly Readonly<Record<string, string | null>>[] = [
  {
    // Photo 1: the header, a finger on the left edge, the last row cut at the bottom.
    h0: 'C0STC0 =WHOLESALE',
    c1: '29540   lx   4.79|4.79 Z',
    c4: '3857    Ix   9.99|9.99 Z',
    c8: '1189671  1x  7.,99|7.99 Z',
    c10: '3857 1x 9.9|',
  },
  {
    // Photo 2: a fold over the second DAISHO row makes it unreadable.
    n5: '...DAISHO SCE 1.25KG.',
    c5: '521656 1x 3.-9|3.-- z',
    c17: '576846  1x  9.99|9.99 A',
    n20: 'OLD JAMAICA 24X33O',
  },
  {
    // Photo 3: the top row cut, Z read as 7 and 2, one amount misread (6.48 read as 6.43).
    c9: '1x 9.99|',
    c13: '624894   1x   7.99|7.99 7',
    c28: '1243    1x    6.48|6.43 Z',
    c29: '1215   1x  13,18|13.18 2',
    c32: '7601 1x 6.5|',
  },
  {
    // Photo 4: junk words of the table around the paper, and a stray copy of a row at the seam.
    c22: '1203025 1x|',
    c27: 'Ee 1243   1x   6.94|6.94 7 EEE',
    '+c27': 'CHICKEN THIGHS|1243 1x 6.94 6.94 Z',
    c34: '699135 / Ix 4.50|4.50-2',
    c40: '1909175 1x 18.99|18.99 A',
    n43: 'SHIITAKE MSHRM 4',
  },
  {
    // Photo 5: the code of the eggs and of the pork knuckle cut at the paper edge.
    c33: '539496 1x|',
    c47: '248037   1x   9.99|9.99 ]',
    c48: '7701   1x   6.67|6.67 /',
    n54: 'AA STEAK MIN',
  },
  {
    // Photo 6: a finger over the left edge, the total under a black bar.
    c47: '248037   1x   9.99|9.99 ]',
    n55: 'AA MINCED BEEF',
    c54: '1x  32.52|32.52 Z',
    c55: '1x  8.00|8.00-Z',
    e1: '**** TOTAL(INCL. VAT) lIlllI 454.76|',
    v0: 'VAT Code|',
  },
  {
    // Photo 7: the top rows cut and tilted, the total under the black bar.
    c53: '1x 21.59|',
    n54: 'TEAK MINCE',
    c54: '1x 32.52|32.52 Z',
    e1: '**** TOTAL(INCL. VAT) lIlllI 454.75|',
  },
];

/** Simple seeded numbers, so the pages are the same in every run. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Confidence of a row: low when the noise changed it. */
function confidenceOf(changed: boolean, random: () => number): number {
  return Math.round(changed ? 45 + random() * 25 : 80 + random() * 15);
}

/** The 7 synthetic photos, top of the receipt first. */
export function syntheticPages(truth: Truth = TRUTH): OcrPage[] {
  const rows = printedRows(truth);
  const at = (key: string): number => rows.findIndex((r) => r.key === key);
  return PAGE_SPANS.map(([from, to], p) => {
    const random = seeded(p + 1);
    const noise = NOISE[p] ?? {};
    const lines: OcrLine[] = [];
    let y = 30 + Math.round(random() * 20);
    const emit = (left: string, right: string, changed: boolean): void => {
      const jitter = (): number => Math.round(random() * 4) - 2;
      const height = 28;
      const conf = confidenceOf(changed, random);
      if (left !== '') {
        lines.push({
          text: left,
          confidence: conf,
          bbox: { x0: 60 + jitter(), y0: y + jitter(), x1: 60 + left.length * 18, y1: y + height },
        });
      }
      if (right !== '') {
        lines.push({
          text: right,
          confidence: conf,
          bbox: {
            x0: 640 + jitter(),
            y0: y + jitter(),
            x1: 640 + right.length * 18,
            y1: y + height,
          },
        });
      }
      y += 44 + Math.round(random() * 4);
    };
    for (let r = at(from); r <= at(to); r += 1) {
      const row = rows[r];
      if (row === undefined) continue;
      const replaced = noise[row.key];
      if (replaced === null) continue;
      if (replaced === undefined) emit(row.left, row.right, false);
      else {
        const [left, right] = replaced.split('|');
        emit(left ?? '', right ?? '', true);
      }
      const extra = noise[`+${row.key}`];
      if (typeof extra === 'string') {
        // A stray copy: name row, then the code row.
        const [name, code] = extra.split('|');
        emit(name ?? '', '', true);
        const parts = (code ?? '').split(' ');
        emit(parts.slice(0, 3).join('   '), parts.slice(3).join(' '), true);
      }
    }
    return { lines };
  });
}

/** The whole receipt as plain text rows (the clean reading). */
export function receiptText(truth: Truth = TRUTH): string {
  return printedRows(truth)
    .map((r) => (r.right === '' ? r.left : `${r.left}   ${r.right}`))
    .join('\n');
}
