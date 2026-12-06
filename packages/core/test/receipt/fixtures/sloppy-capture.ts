import type { OcrLine, OcrPage } from '../../../src/index';
import { printedRows, TRUTH, type Truth, type TruthLine } from './uk-warehouse-pages';

/*
 * Sloppy captures of the synthetic long warehouse receipt, for the simulation of the page merge
 * (04 Algorithms 3.10). A phone sweeping down a long receipt, or a member taking photos by hand,
 * gives windows of the printed rows with any overlap from none to nearly all, out of order,
 * repeated, after a step back, and with light OCR noise: a letter of a name, one digit of a price
 * or of an item number, rows lost or cut at the window edges.
 *
 * Everything is seeded, so a seed gives the same capture in every run.
 */

/** Seeded numbers in [0, 1). */
export function seeded(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const pick = <T>(random: () => number, list: readonly T[]): T =>
  list[Math.floor(random() * list.length)] as T;

/** How a receipt variant repeats its items. */
export type RepeatKind = 'none' | 'adjacent' | 'far';

/** The totals block of a list of lines, as the till would print it. */
export function totalsOf(lines: readonly TruthLine[]): Truth['totals'] {
  const rates: Record<string, number> = { A: 2000, Z: 0 };
  const net = new Map<string, number>([
    ['A', 0],
    ['Z', 0],
  ]);
  let items = 0;
  let savings = 0;
  let coupons = 0;
  for (const l of lines) {
    net.set(l.taxCode, (net.get(l.taxCode) ?? 0) + l.lineMinor);
    if (l.lineMinor < 0) {
      savings -= l.lineMinor;
      coupons += 1;
    } else items += l.quantity;
  }
  const taxGroups = [...net.entries()].map(([code, n]) => ({
    code,
    rateBasisPoints: rates[code] ?? 0,
    netMinor: n,
    taxMinor: Math.round((n * (rates[code] ?? 0)) / 10_000),
  }));
  const totalExclMinor = taxGroups.reduce((s, g) => s + g.netMinor, 0);
  const taxMinor = taxGroups.reduce((s, g) => s + g.taxMinor, 0);
  return {
    totalMinor: totalExclMinor + taxMinor,
    totalExclMinor,
    taxMinor,
    pricesIncludeTax: false,
    taxGroups,
    itemsSold: items,
    savingsMinor: savings,
    couponCount: coupons,
    paymentMinor: totalExclMinor + taxMinor,
  };
}

/** Links each coupon to the item above it, as the truth file does. */
function relink(lines: TruthLine[]): TruthLine[] {
  let last = -1;
  return lines.map((l, i) => {
    if (l.lineMinor >= 0) {
      last = i;
      const rest = { ...l };
      delete rest.discountOf;
      return rest;
    }
    return { ...l, discountOf: last };
  });
}

/**
 * A variant of the receipt: as printed, with an item bought twice in a row, or with an item
 * bought again far below. Markers are dropped (they sit after fixed lines).
 */
export function receiptVariant(kind: RepeatKind, random: () => number): Truth {
  const lines = TRUTH.lines.map((l) => ({ ...l }));
  if (kind !== 'none') {
    // Items with no coupon under them, so a copy does not split an item from its coupon.
    const plain = lines.flatMap((l, i) =>
      l.lineMinor > 0 && (lines[i + 1]?.lineMinor ?? 1) > 0 ? [i] : [],
    );
    for (let n = 0; n < 2; n += 1) {
      const at = pick(random, plain.slice(0, kind === 'far' ? plain.length - 12 : plain.length));
      const copy = { ...(lines[at] as TruthLine) };
      if (kind === 'adjacent') lines.splice(at + 1, 0, copy);
      else {
        // Far below: after another plain item 10 to 20 lines further down.
        let to = at + 10 + Math.floor(random() * 10);
        while (to < lines.length - 1 && (lines[to + 1]?.lineMinor ?? 1) < 0) to += 1;
        lines.splice(Math.min(lines.length, to + 1), 0, copy);
      }
    }
  }
  const linked = relink(lines);
  return {
    ...TRUTH,
    lines: linked,
    markers: kind === 'none' ? TRUTH.markers : [],
    totals: kind === 'none' ? TRUTH.totals : totalsOf(linked),
  };
}

/** One window of the printed rows: from row `from` (included) to row `to` (excluded). */
export interface Window {
  readonly from: number;
  readonly to: number;
}

/** What a sloppy capture did, for the test report. */
export interface Capture {
  readonly truth: Truth;
  readonly windows: readonly Window[];
  readonly pages: readonly OcrPage[];
  /** True when every line has both of its rows clean in at least one window. */
  readonly covered: boolean;
  readonly tags: readonly string[];
}

/** Options of a sloppy capture. */
export interface CaptureOptions {
  readonly repeat?: RepeatKind;
  /** Light OCR noise in the windows. Default true. */
  readonly noise?: boolean;
  /** Most windows. Default 12 (the camera limit). */
  readonly maxWindows?: number;
}

/** The text of a row with one character changed (a letter of a name read wrong). */
function nameNoise(text: string, random: () => number): string {
  const letters = [...text].flatMap((c, i) => (/[A-Z]/.test(c) ? [i] : []));
  if (letters.length === 0) return text;
  const at = pick(random, letters);
  const swap: Record<string, string> = { O: '0', I: 'l', S: '5', B: '8', E: 'F', A: '4', C: 'G' };
  const ch = text[at] as string;
  return text.slice(0, at) + (swap[ch] ?? 'X') + text.slice(at + 1);
}

/** One digit of a number in the text changed. */
function digitNoise(text: string, random: () => number): string {
  const digits = [...text].flatMap((c, i) => (/[0-9]/.test(c) ? [i] : []));
  if (digits.length === 0) return text;
  const at = pick(random, digits);
  const d = Number(text[at]);
  return text.slice(0, at) + String((d + 1 + Math.floor(random() * 8)) % 10) + text.slice(at + 1);
}

/**
 * A sloppy capture of a receipt variant: the windows a phone would take, perturbed, each read
 * into OCR lines with noise.
 */
export function sloppyCapture(seed: number, options: CaptureOptions = {}): Capture {
  const random = seeded(seed);
  const truth = receiptVariant(options.repeat ?? 'none', random);
  const rows = printedRows(truth);
  const maxWindows = options.maxWindows ?? 12;
  const noise = options.noise ?? true;
  const tags: string[] = [];

  // The windows of a steady pass down the receipt: random height and overlap.
  const height = 22 + Math.floor(random() * 16);
  const pass: Window[] = [];
  let from = 0;
  for (;;) {
    const to = Math.min(rows.length, from + height);
    pass.push({ from, to });
    if (to >= rows.length) break;
    const overlap = random() * 0.95;
    from = Math.max(from + 1, Math.round(to - overlap * height));
  }
  // Too many windows for the limit: a bigger step (the test asks a fresh capture instead).
  const windows = [...pass];
  const extra = Math.max(0, maxWindows - windows.length);
  const moves = Math.min(extra, 1 + Math.floor(random() * 3));
  for (let k = 0; k < moves; k += 1) {
    const kind = pick(random, ['repeat', 'backtrack', 'twoBack', 'swap', 'swap'] as const);
    const at = Math.floor(random() * windows.length);
    const w = windows[at] as Window;
    if (kind === 'repeat') {
      windows.splice(at + 1, 0, { ...w });
      tags.push('repeat');
    } else if (kind === 'backtrack') {
      // A step back up: a window over paper already taken, then the pass goes on.
      const back = Math.max(0, w.from - Math.floor(random() * height));
      windows.splice(at + 1, 0, { from: back, to: Math.min(rows.length, back + height) });
      tags.push('backtrack');
    } else if (kind === 'twoBack') {
      const before = windows[at - 2];
      if (before !== undefined) {
        const mid = Math.round((before.from + w.to) / 2 - height / 2);
        windows.splice(at + 1, 0, {
          from: Math.max(0, mid),
          to: Math.min(rows.length, mid + height),
        });
        tags.push('twoBack');
      }
    } else if (at + 1 < windows.length) {
      windows.splice(at, 2, windows[at + 1] as Window, w);
      tags.push('swap');
    }
  }

  // Each window read into OCR lines, with noise.
  const clean = new Map<string, number>();
  // A digit is misread in at most one of the windows that show a row, and only in a row that
  // another window shows too: the test asks that every line is read right somewhere.
  const shown = new Map<string, number>();
  for (const w of windows) {
    for (let r = w.from; r < w.to; r += 1) {
      const key = rows[r]?.key ?? '';
      shown.set(key, (shown.get(key) ?? 0) + 1);
    }
  }
  const misread = new Set<string>();
  const pages: OcrPage[] = windows.map((w) => {
    const lines: OcrLine[] = [];
    let y = 30;
    const last = w.to - 1;
    for (let r = w.from; r < w.to; r += 1) {
      const row = rows[r];
      if (row === undefined) continue;
      let left = row.left;
      let right = row.right;
      let changed = false;
      const edge = r === w.from || r === last;
      if (noise && edge && random() < 0.25) {
        // Lost at the edge of the window.
        y += 44;
        continue;
      }
      if (noise && edge && row.key.startsWith('c') && random() < 0.3) {
        // Cut at the edge: the item number and quantity are off the picture.
        left = left.replace(/^\S+\s+/, '');
        changed = true;
      }
      if (noise && row.key.startsWith('n') && random() < 0.06) {
        left = nameNoise(left, random);
        changed = true;
      }
      const mayMisread =
        noise && row.key.startsWith('c') && !misread.has(row.key) && (shown.get(row.key) ?? 0) > 1;
      if (mayMisread && random() < 0.08) {
        if (random() < 0.5) right = digitNoise(right, random);
        else {
          const [num, ...rest] = left.split('   ');
          left = [digitNoise(num ?? '', random), ...rest].join('   ');
        }
        misread.add(row.key);
        changed = true;
      }
      if (!changed) clean.set(row.key, (clean.get(row.key) ?? 0) + 1);
      const conf = changed ? 50 + Math.round(random() * 15) : 85 + Math.round(random() * 10);
      if (left !== '') {
        lines.push({
          text: left,
          confidence: conf,
          bbox: { x0: 60, y0: y, x1: 60 + left.length * 18, y1: y + 28 },
        });
      }
      if (right !== '') {
        lines.push({
          text: right,
          confidence: conf,
          bbox: { x0: 640, y0: y, x1: 640 + right.length * 18, y1: y + 28 },
        });
      }
      y += 44;
    }
    return { lines, width: 1200, height: y + 30 };
  });
  const covered = truth.lines.every((_l, i) => (clean.get(`c${i}`) ?? 0) > 0);
  return { truth, windows, pages, covered, tags };
}
