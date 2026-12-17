import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RECEIPTS_INDEX,
  fixtureReceipts,
  loadDesignFixture,
  receiptPictures,
  receiptRowsHash,
} from '../src/design-map.js';

type Row = [string, string];

/** Pence of a "12.34" price; null for a row with no price. */
function pence(price: string): number | null {
  return /^\d+\.\d{2}$/.test(price) ? Math.round(Number(price) * 100) : null;
}

/**
 * The priced rows of a receipt taken in several overlapping photos, read top to bottom: the rows
 * a photo shares with the end of the one before it (the overlap) are counted once.
 */
function joinedRows(photos: Row[][]): Row[] {
  const rows: Row[] = [];
  for (const photo of photos) {
    const priced = photo.filter(([, price]) => pence(price) !== null);
    let overlap = Math.min(rows.length, priced.length);
    const same = (n: number) =>
      priced.slice(0, n).every(([name, price], i) => {
        const [prevName, prevPrice] = rows[rows.length - n + i] ?? ['', ''];
        return name === prevName && price === prevPrice;
      });
    while (overlap > 0 && !same(overlap)) overlap -= 1;
    rows.push(...priced.slice(overlap));
  }
  return rows;
}

describe('design fixture receipts', () => {
  const { receipts } = loadDesignFixture();

  for (const name of ['desk', 'phone'] as const) {
    const receipt = receipts[name];
    it(`${name}: the lines add up to the TOTAL line`, () => {
      const rows = joinedRows(receipt.photos);
      const total = rows.filter(([label]) => label === 'TOTAL');
      expect(total, 'one TOTAL line').toHaveLength(1);
      // A Subtotal line restates the items: it is checked, not added.
      const lines = rows.filter(([label]) => label !== 'TOTAL' && label !== 'Subtotal');
      const sum = lines.reduce((all, [, price]) => all + (pence(price) ?? 0), 0);
      expect(sum).toBe(pence(total[0]?.[1] ?? ''));
      const subtotal = rows.find(([label]) => label === 'Subtotal')?.[1];
      const items = lines.filter(([label]) => label !== 'Tax');
      const itemSum = items.reduce((all, [, price]) => all + (pence(price) ?? 0), 0);
      expect(subtotal === undefined ? itemSum : pence(subtotal)).toBe(itemSum);
    });
  }
});

describe('design fixture receipt pictures', () => {
  const drawn = JSON.parse(readFileSync(RECEIPTS_INDEX, 'utf8')) as Record<string, string>;

  for (const [name, receipt] of fixtureReceipts(loadDesignFixture())) {
    it(`${name}: each photo is drawn from the fixture's rows as they are now`, () => {
      const pictures = receiptPictures(name, receipt.photos.length);
      for (const [i, rows] of receipt.photos.entries()) {
        const file = `${name}-${i + 1}.png`;
        expect(existsSync(pictures[i] ?? ''), `${file}: run pnpm design:receipts`).toBe(true);
        expect(drawn[file], `${file} shows other rows: run pnpm design:receipts`).toBe(
          receiptRowsHash(rows),
        );
      }
    });
  }
});
