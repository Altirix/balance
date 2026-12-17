import { describe, expect, it } from 'vitest';
import { loadDesignFixture } from '../src/design-map.js';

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

  for (const name of ['desk', 'phone', 'groceries'] as const) {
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
