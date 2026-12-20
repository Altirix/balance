import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RECEIPTS_INDEX,
  fixtureReceipts,
  loadDesignFixture,
  receiptPictures,
  receiptRowsHash,
} from '../src/design-review/map.js';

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

/** Pence each member is owed (+) or owes (−) after the expenses: paid minus share. */
function balances(
  members: string[],
  expenses: { amount: string; paidBy: string; shares?: Record<string, string> }[],
  payments: { from: string; to: string; amount: string }[] = [],
): Record<string, number> {
  const out = Object.fromEntries(members.map((m) => [m, 0]));
  for (const { amount, paidBy, shares } of expenses) {
    const total = pence(amount) ?? Number.NaN;
    const weights = members.map((m) => Number(shares?.[m] ?? '1'));
    const all = weights.reduce((a, b) => a + b, 0);
    out[paidBy] = (out[paidBy] ?? 0) + total;
    // The fixture's splits divide evenly, so no rounding is needed.
    members.forEach((m, i) => (out[m] = (out[m] ?? 0) - (total * (weights[i] ?? 0)) / all));
  }
  for (const { from, to, amount } of payments) {
    out[from] = (out[from] ?? 0) + (pence(amount) ?? Number.NaN);
    out[to] = (out[to] ?? 0) - (pence(amount) ?? Number.NaN);
  }
  return out;
}

describe('design fixture groups', () => {
  const { balancesGroup: g, stressGroup: stress } = loadDesignFixture();
  const members = [g.you, ...g.others];

  it('balancesGroup: owed leaves you owed and others both owing and owed', () => {
    const b = balances(members, g.owed);
    expect(b[g.you]).toBeGreaterThan(0);
    expect(Object.values(b).some((x) => x < 0)).toBe(true);
    expect(g.others.some((m) => (b[m] ?? 0) > 0)).toBe(true);
  });

  it('balancesGroup: square leaves you square and others not', () => {
    const b = balances(members, [...g.owed, ...g.square]);
    expect(b[g.you]).toBe(0);
    expect(g.others.every((m) => b[m] !== 0)).toBe(true);
  });

  it('balancesGroup: the settled payments leave everyone square', () => {
    const b = balances(members, [...g.owed, ...g.square], g.settled);
    expect(Object.values(b).every((x) => x === 0)).toBe(true);
  });

  it('stressGroup: you owe a five-figure amount', () => {
    const b = balances([stress.you, ...stress.others], stress.expenses);
    expect(b[stress.you]).toBeLessThanOrEqual(-1_000_000);
  });
});

describe('design fixture bills and receipts', () => {
  const { energyBill: bill, openReceipt: receipt } = loadDesignFixture();

  it('the energy bill lines add up to its total, and the payment taken is the total', () => {
    const lines = bill.lines.reduce((sum, [, amount]) => sum + (pence(amount) ?? NaN), 0);
    expect(lines).toBe(pence(bill.total));
    expect(pence(bill.paid.amount)).toBe(pence(bill.total));
  });

  it('the line the fix sheet changes is on the energy bill, at another amount', () => {
    const line = bill.lines.find(([name]) => name === bill.fix.line);
    expect(line).toBeDefined();
    expect(line?.[1]).not.toBe(bill.fix.amount);
  });

  it('the open receipt gives out only its own lines and leaves two with no one', () => {
    const names = receipt.lines.map((l) => l.name);
    const given = new Set(Object.values(receipt.items).flat());
    expect([...given].every((name) => names.includes(name))).toBe(true);
    expect(names.filter((name) => !given.has(name))).toHaveLength(2);
    const holders = Object.values(receipt.items).filter((items) => items.includes(receipt.shared));
    expect(holders).toHaveLength(2);
  });
});
