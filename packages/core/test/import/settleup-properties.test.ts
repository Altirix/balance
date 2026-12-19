import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  currencyExponent,
  formatDecimalMinor,
  formatRate,
  invertRate,
  parseRate,
  planSettleUpImport,
  requiredSettleUpRates,
  suggestMemberMapping,
  type ImportPlan,
  type SettleUpFile,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { AUTHOR_ID, idSource } from './helpers';
import { importSettleUp, parseSettleUp, settleUpOptions } from './settleup-helpers';

/** One generated transaction with the true lines, in minor units of `currency`. */
interface Tx {
  readonly type: 'expense' | 'transfer' | 'income';
  readonly day: number;
  readonly currency: string;
  readonly payers: readonly number[];
  readonly paid: readonly number[];
  readonly participants: readonly number[];
  readonly owed: readonly number[];
  /** Write the split amounts, or leave the cell empty (only when `owed` is the equal split). */
  readonly writeSplit: boolean;
  readonly purpose: string;
}

interface Ledger {
  readonly names: readonly string[];
  readonly txs: readonly Tx[];
}

const CURRENCIES = ['GBP', 'GBP', 'EUR', 'JPY', 'KWD'];
/** Our rate (base GBP) for each currency. */
const RATES: Readonly<Record<string, string>> = { EUR: '0.85', JPY: '0.0052', KWD: '2.6' };

const NAME_UNIT = fc.constantFrom('a', 'Z', ',', '"', '=', '+', '@', '-', ' ', 'ö', '😀');
const TEXT = fc.string({
  unit: fc.constantFrom('a', 'B', ' ', ',', '"', '=', '+', '-', '@', 'é', '\n', ';'),
  maxLength: 12,
});

const namesArb = fc
  .uniqueArray(fc.string({ unit: NAME_UNIT, minLength: 1, maxLength: 8 }), {
    minLength: 2,
    maxLength: 6,
    selector: (s) => s.trim(),
  })
  .filter((names) => names.every((n) => n.trim() === n && n !== ''));

/** Equal split of `total` with the extra units to the first participants. */
function equalSplit(total: number, n: number): number[] {
  const size = Math.abs(total);
  const base = Math.floor(size / n);
  const extra = size - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) * Math.sign(total || 1));
}

function txArb(memberCount: number): fc.Arbitrary<Tx> {
  const indices = fc.shuffledSubarray(
    Array.from({ length: memberCount }, (_, i) => i),
    { minLength: 1 },
  );
  return fc
    .record({
      type: fc.constantFrom('expense', 'expense', 'expense', 'transfer', 'income'),
      day: fc.integer({ min: 1, max: 28 }),
      currency: fc.constantFrom(...CURRENCIES),
      payers: indices,
      participants: indices,
      amounts: fc.array(fc.integer({ min: 1, max: 5_000_000 }), { minLength: 6, maxLength: 6 }),
      cuts: fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 6, maxLength: 6 }),
      negative: fc.boolean(),
      writeSplit: fc.boolean(),
      exactSplit: fc.boolean(),
      purpose: TEXT,
    })
    .map((r): Tx => {
      const sign = r.negative ? -1 : 1;
      if (r.type === 'transfer') {
        const from = r.payers[0] as number;
        const to = r.participants.find((p) => p !== from) ?? (from + 1) % memberCount;
        const amount = (r.amounts[0] as number) * sign;
        return {
          type: 'transfer',
          day: r.day,
          currency: r.currency,
          payers: [from],
          paid: [amount],
          participants: [to],
          owed: [amount],
          writeSplit: r.writeSplit,
          purpose: r.purpose,
        };
      }
      const paid = r.payers.map((_, i) => (r.amounts[i] as number) * sign);
      const total = paid.reduce((a, b) => a + b, 0);
      let owed = equalSplit(total, r.participants.length);
      let writeSplit = r.writeSplit;
      if (r.exactSplit) {
        // Exact amounts that sum to the total: cut points give each participant a part.
        const weights = r.participants.map((_, i) => (r.cuts[i] as number) + 1);
        const sum = weights.reduce((a, b) => a + b, 0);
        const size = Math.abs(total);
        const parts = weights.map((w) => Math.floor((size * w) / sum));
        parts[0] = (parts[0] as number) + size - parts.reduce((a, b) => a + b, 0);
        owed = parts.map((p) => p * sign);
        writeSplit = true;
      }
      return {
        type: r.type as 'expense' | 'income',
        day: r.day,
        currency: r.currency,
        payers: r.payers,
        paid,
        participants: r.participants,
        owed,
        writeSplit,
        purpose: r.purpose,
      };
    });
}

const ledgerArb: fc.Arbitrary<Ledger> = namesArb.chain((names) =>
  fc.record({
    names: fc.constant(names),
    txs: fc.array(txArb(names.length), { minLength: 1, maxLength: 12 }),
  }),
);

function quote(cell: string): string {
  return /[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

interface Render {
  readonly inverse: boolean;
  readonly withRates: boolean;
  readonly crlf: boolean;
}

/** Writes the ledger as a Settle Up CSV export (the recollected format). */
function renderSettleUp(ledger: Ledger, opts: Render): string {
  const header =
    'Who paid,Amount,Currency,For whom,Split amounts,Purpose,Category,Date & time,Exchange rate,Converted amount,Type,Receipt';
  const lines = [header];
  for (const tx of ledger.txs) {
    const e = currencyExponent(tx.currency);
    const money = (v: number) => formatDecimalMinor(v, e);
    const total = tx.paid.reduce((a, b) => a + b, 0);
    let rate = '';
    let converted = '';
    if (opts.withRates) {
      const ours = tx.currency === 'GBP' ? '1' : (RATES[tx.currency] as string);
      rate = opts.inverse && ours !== '1' ? formatRate(invertRate(parseRate(ours))) : ours;
      const c = parseRate(ours);
      const exact =
        (BigInt(Math.abs(total)) * c.mantissa * 10n ** BigInt(2)) / 10n ** BigInt(c.scale + e);
      converted = formatDecimalMinor(Number(exact), 2);
    }
    const cells = [
      tx.payers.map((p) => ledger.names[p]).join(';'),
      tx.paid.map(money).join(';'),
      tx.currency,
      tx.participants.map((p) => ledger.names[p]).join(';'),
      tx.writeSplit ? tx.owed.map(money).join(';') : '',
      tx.purpose,
      '🍔',
      `2026-01-${String(tx.day).padStart(2, '0')} 12:00:00`,
      rate,
      converted,
      tx.type,
      '',
    ];
    lines.push(cells.map(quote).join(','));
  }
  return lines.join(opts.crlf ? '\r\n' : '\n') + '\n';
}

/** True balances per currency and member: paid - owed, mirrored for income. */
function truth(ledger: Ledger): Map<string, bigint[]> {
  const out = new Map<string, bigint[]>();
  for (const tx of ledger.txs) {
    const sums = out.get(tx.currency) ?? ledger.names.map(() => 0n);
    const total = tx.paid.reduce((a, b) => a + b, 0);
    const s = tx.type === 'income' && total > 0 ? -1n : 1n;
    tx.payers.forEach((p, i) => {
      sums[p] = (sums[p] as bigint) + s * BigInt(tx.paid[i] as number);
    });
    tx.participants.forEach((p, i) => {
      sums[p] = (sums[p] as bigint) - s * BigInt(tx.owed[i] as number);
    });
    out.set(tx.currency, sums);
  }
  return out;
}

function planFor(file: SettleUpFile, mapAuthor: boolean, nextId = idSource()): ImportPlan {
  const existing = [{ id: AUTHOR_ID, name: 'Importer' }];
  const mapping = suggestMemberMapping(file, existing);
  if (mapAuthor) mapping[0] = { kind: 'existing', memberId: AUTHOR_ID };
  const rates = Object.fromEntries(
    requiredSettleUpRates(file, 'GBP').map((code) => [code, RATES[code] as string]),
  );
  return planSettleUpImport(
    file,
    settleUpOptions(file, { existingMembers: existing, mapping, rates, nextId }),
  );
}

const caseArb = fc.record({
  ledger: ledgerArb,
  inverse: fc.boolean(),
  withRates: fc.boolean(),
  crlf: fc.boolean(),
  mapAuthor: fc.boolean(),
});

describe('Settle Up import properties', () => {
  it('a random ledger, written as Settle Up CSV and imported, folds to the ledger balances', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const file = parseSettleUp(renderSettleUp(c.ledger, c));
        expect(file.rowErrors).toEqual([]);
        const plan = planFor(file, c.mapAuthor);
        expect(plan.blockers).toEqual([]);
        expect(plan.ready).toBe(true);
        expect(plan.currencies.every((x) => x.matches)).toBe(true);
        expect(plan.counts.expenses + plan.counts.settlements + plan.counts.skipped).toBe(
          c.ledger.txs.length,
        );
        // Members are in order of first use, so map the ledger names to plan members.
        const byName = new Map(file.members.map((m) => [m.name, m.index]));
        const want = new Map<string, bigint[]>();
        for (const [code, sums] of truth(c.ledger)) {
          const row = file.members.map(() => 0n);
          const indexOf = (i: number) => byName.get(c.ledger.names[i] as string);
          // A ledger name that is no plan member owes nothing.
          for (const v of sums.filter((_, i) => indexOf(i) === undefined)) expect(v).toBe(0n);
          sums.forEach((v, i) => {
            const index = indexOf(i);
            if (index !== undefined) row[index] = v;
          });
          want.set(code, row);
        }
        importSettleUp(plan, want);
        // The commit is last and counts the other events.
        const last = plan.events[plan.events.length - 1];
        expect(last?.type).toBe('import.committed');
        expect(last?.type === 'import.committed' && last.payload.event_count).toBe(
          plan.events.length - 1,
        );
      }),
      fcParams(),
    );
  });

  it('the plan is idempotent: same file and ID sequence give the same plan', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const text = renderSettleUp(c.ledger, c);
        const a = planFor(parseSettleUp(text), c.mapAuthor);
        const b = planFor(parseSettleUp(text), c.mapAuthor);
        expect(b).toEqual(a);
        const ids = a.events.map((e) => e.id);
        expect(new Set(ids).size).toBe(ids.length);
      }),
      fcParams({ numRuns: 50 }),
    );
  });
});
