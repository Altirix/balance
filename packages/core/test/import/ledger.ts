import fc from 'fast-check';
import { allocate, currencyExponent, formatDecimalMinor } from '../../src/index';

/** One expense of a generated ledger: what each member paid and owes, in minor units. */
export interface LedgerExpense {
  readonly kind: 'expense';
  readonly day: number;
  readonly currency: string;
  readonly description: string;
  readonly category: string;
  readonly paid: readonly number[];
  readonly owed: readonly number[];
}

/** One payment from member `from` to member `to`. */
export interface LedgerPayment {
  readonly kind: 'payment';
  readonly day: number;
  readonly currency: string;
  readonly from: number;
  readonly to: number;
  readonly amount: number;
}

/** A generated Splitwise group: member names and rows. */
export interface Ledger {
  readonly names: readonly string[];
  readonly rows: readonly (LedgerExpense | LedgerPayment)[];
}

const CURRENCIES = ['GBP', 'GBP', 'EUR', 'JPY', 'KWD'];
const CATEGORIES = ['General', 'Dining out', 'Groceries', 'Hotel', 'Rent', '=cmd()', '', 'Plane'];
const TEXT = fc.string({
  unit: fc.constantFrom('a', 'B', ' ', ',', '"', '=', '+', '-', '@', 'é', '\n', '😀'),
  maxLength: 12,
});
const NAME_UNIT = fc.constantFrom('a', 'Z', ',', '"', '=', '+', '@', '-', ' ', 'ö');

/** Names of 2 to `max` members: unique, and non-empty after trimming. */
function namesArb(max: number): fc.Arbitrary<string[]> {
  return fc
    .uniqueArray(fc.string({ unit: NAME_UNIT, minLength: 1, maxLength: 8 }), {
      minLength: 2,
      maxLength: max,
      selector: (s) => s.trim().replace(/\s+/g, ' '),
    })
    .filter((names) => names.every((n) => n.trim() !== ''));
}

const magnitude = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: 1, max: 100_000 }) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 100_000_000 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 1_000_000_000 }) },
);

function ids(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `m${String(i).padStart(4, '0')}`);
}

/** Splits `amount` by weights; all weights 0 means the first member takes all. */
function spread(amount: number, weights: readonly number[]): number[] {
  const w = weights.some((x) => x > 0) ? weights : weights.map((_, i) => (i === 0 ? 1 : 0));
  return allocate(amount, ids(w.length), w);
}

function expenseArb(n: number): fc.Arbitrary<LedgerExpense> {
  const weights = fc.array(fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 9 })), {
    minLength: n,
    maxLength: n,
  });
  return fc
    .record({
      day: fc.integer({ min: 0, max: 300 }),
      currency: fc.constantFrom(...CURRENCIES),
      description: TEXT,
      category: fc.constantFrom(...CATEGORIES),
      amount: magnitude,
      refund: fc.nat({ max: 5 }).map((x) => x === 0),
      payerWeights: weights,
      owedWeights: weights,
    })
    .map((r) => {
      const amount = r.refund ? -r.amount : r.amount;
      return {
        kind: 'expense' as const,
        day: r.day,
        currency: r.currency,
        description: r.description,
        category: r.category,
        paid: spread(amount, r.payerWeights),
        owed: spread(amount, r.owedWeights),
      };
    });
}

function paymentArb(n: number): fc.Arbitrary<LedgerPayment> {
  return fc
    .record({
      day: fc.integer({ min: 0, max: 300 }),
      currency: fc.constantFrom(...CURRENCIES),
      from: fc.nat({ max: n - 1 }),
      shift: fc.integer({ min: 1, max: n - 1 }),
      amount: magnitude,
    })
    .map((r) => ({
      kind: 'payment' as const,
      day: r.day,
      currency: r.currency,
      from: r.from,
      to: (r.from + r.shift) % n,
      amount: r.amount,
    }));
}

/** Random ledger: 2 to `maxMembers` members and 0 to `maxRows` rows in several currencies. */
export function ledgerArb(maxMembers = 6, maxRows = 25): fc.Arbitrary<Ledger> {
  return namesArb(maxMembers).chain((names) =>
    fc
      .array(
        fc.oneof({ weight: 4, arbitrary: expenseArb(names.length) }, paymentArb(names.length)),
        { maxLength: maxRows },
      )
      .map((rows) => ({ names, rows })),
  );
}

function dayToIso(day: number): string {
  const d = new Date(Date.UTC(2026, 0, 1 + day));
  return d.toISOString().slice(0, 10);
}

/** RFC 4180 quoting, as Splitwise writes it. */
function quote(cell: string): string {
  return /[",\r\n]/.test(cell) || cell !== cell.trim() ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/** Net of each member for one row: + is owed, - owes. */
export function rowNets(row: LedgerExpense | LedgerPayment, n: number): number[] {
  if (row.kind === 'expense') return row.paid.map((p, i) => p - (row.owed[i] as number));
  const nets = new Array<number>(n).fill(0);
  nets[row.from] = row.amount;
  nets[row.to] = -row.amount;
  return nets;
}

/** Sum of each member column per currency: what the "Total balance" rows hold. */
export function ledgerTotals(ledger: Ledger): Map<string, number[]> {
  const totals = new Map<string, number[]>();
  for (const row of ledger.rows) {
    const sums = totals.get(row.currency) ?? ledger.names.map(() => 0);
    rowNets(row, ledger.names.length).forEach((v, i) => {
      sums[i] = (sums[i] as number) + v;
    });
    totals.set(row.currency, sums);
  }
  return totals;
}

/** Writes the ledger as a Splitwise group export, with one total row per currency. */
export function renderSplitwiseCsv(ledger: Ledger, lineEnd = '\n'): string {
  const n = ledger.names.length;
  const lines = [
    ['Date', 'Description', 'Category', 'Cost', 'Currency', ...ledger.names].map(quote).join(','),
    '',
  ];
  for (const row of ledger.rows) {
    const exp = currencyExponent(row.currency);
    const cost = row.kind === 'expense' ? row.paid.reduce((a, b) => a + b, 0) : row.amount;
    const cells = [
      dayToIso(row.day),
      row.kind === 'expense'
        ? row.description
        : `${ledger.names[row.from]} paid ${ledger.names[row.to]}`,
      row.kind === 'expense' ? row.category : 'Payment',
      formatDecimalMinor(cost, exp),
      row.currency,
      ...rowNets(row, n).map((v) => formatDecimalMinor(v, exp)),
    ];
    lines.push(cells.map(quote).join(','));
  }
  lines.push('');
  for (const [currency, sums] of [...ledgerTotals(ledger)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const exp = currencyExponent(currency);
    const cells = [
      '2026-12-31',
      'Total balance',
      ' ',
      ' ',
      currency,
      ...sums.map((v) => formatDecimalMinor(v, exp)),
    ];
    lines.push(cells.map(quote).join(','));
  }
  return lines.join(lineEnd) + lineEnd;
}
