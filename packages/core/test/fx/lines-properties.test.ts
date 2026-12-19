import type { ExpenseCreatedPayload } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  convertExpenseLines,
  convertMinor,
  convertMinorExact,
  currencyExponent,
  formatRate,
  lockRate,
  parseRate,
  validateBaseMatchesRate,
  validateExpenseInvariants,
  type ConvertedExpense,
  type DecimalRate,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { expenseSpec } from '../support/group-history';
import {
  EXPONENT_CURRENCIES,
  exponentCurrency,
  fxGroup,
  inRange,
  originalExpense,
  plausibleRate,
  sum,
  wideRate,
} from '../support/fx';

/** A fixed group state: six members, all active for every generated date. */
const { log } = fxGroup('GBP');

/** Original lines of a generated expense: any split method, refunds, one to three payers. */
const originalLines = expenseSpec.map((spec) => {
  const payload = originalExpense(log.state, spec);
  return {
    amount: payload.amount,
    payers: payload.payers.map((p) => ({ member_id: p.member_id, amount: p.amount })),
    shares: payload.shares.map((s) => ({ member_id: s.member_id, amount: s.amount })),
    payload,
  };
});

type Lines = readonly { member_id: string; amount: number }[];

function convert(
  amount: number,
  payers: Lines,
  shares: Lines,
  from: string,
  to: string,
  rate: string | DecimalRate,
): ConvertedExpense | undefined {
  return inRange(() =>
    convertExpenseLines({
      amount,
      currency: from,
      baseCurrency: to,
      rate: from === to ? '1' : rate,
      payers,
      shares,
    }),
  );
}

/** The payload that a client would store: original data with the converted base values. */
function stored(
  payload: ExpenseCreatedPayload,
  from: string,
  rate: string,
  out: ConvertedExpense,
): ExpenseCreatedPayload {
  return {
    ...payload,
    currency: from,
    rate,
    rate_source: 'manual',
    base_amount: out.base_amount,
    payers: out.payers as ExpenseCreatedPayload['payers'],
    shares: out.shares as ExpenseCreatedPayload['shares'],
  };
}

describe('convertExpenseLines over every exponent pair (P10, P11)', () => {
  it('covers exponents 0, 2, 3 and 4', () => {
    expect(EXPONENT_CURRENCIES.map((c) => currencyExponent(c))).toEqual([0, 2, 3, 4]);
  });

  it('P10: payer lines and share lines each sum to base_amount, in any split method', () => {
    fc.assert(
      fc.property(originalLines, exponentCurrency, exponentCurrency, wideRate, (e, from, to, r) => {
        const out = convert(e.amount, e.payers, e.shares, from, to, r);
        if (out === undefined) return;
        expect(sum(out.payers.map((l) => l.base_amount))).toBe(out.base_amount);
        expect(sum(out.shares.map((l) => l.base_amount))).toBe(out.base_amount);
      }),
      fcParams(),
    );
  });

  it('keeps the order, member IDs and original amounts of every line', () => {
    fc.assert(
      fc.property(originalLines, exponentCurrency, exponentCurrency, wideRate, (e, from, to, r) => {
        const out = convert(e.amount, e.payers, e.shares, from, to, r);
        if (out === undefined) return;
        expect(out.payers.map(({ member_id, amount }) => ({ member_id, amount }))).toEqual(
          e.payers,
        );
        expect(out.shares.map(({ member_id, amount }) => ({ member_id, amount }))).toEqual(
          e.shares,
        );
      }),
      fcParams(),
    );
  });

  it('no line has the wrong sign and a zero original line gets zero', () => {
    fc.assert(
      fc.property(originalLines, exponentCurrency, exponentCurrency, wideRate, (e, from, to, r) => {
        const out = convert(e.amount, e.payers, e.shares, from, to, r);
        if (out === undefined) return;
        expect(out.base_amount === 0 || out.base_amount > 0 === e.amount > 0).toBe(true);
        const lines = [...out.payers, ...out.shares];
        for (const line of lines.filter((l) => l.amount === 0)) expect(line.base_amount).toBe(0);
        for (const line of lines.filter((l) => l.base_amount !== 0)) {
          expect(line.base_amount > 0).toBe(e.amount > 0);
        }
        for (const line of lines) {
          expect(Math.abs(line.base_amount)).toBeLessThanOrEqual(Math.abs(out.base_amount));
        }
      }),
      fcParams(),
    );
  });

  it('P11: same currency at rate 1 keeps every value, for each exponent', () => {
    fc.assert(
      fc.property(originalLines, exponentCurrency, (e, currency) => {
        const out = convert(e.amount, e.payers, e.shares, currency, currency, '1');
        expect(out?.base_amount).toBe(e.amount);
        for (const line of [...(out?.payers ?? []), ...(out?.shares ?? [])]) {
          expect(line.base_amount).toBe(line.amount);
        }
      }),
      fcParams(),
    );
  });

  it('a refund is the mirror of the expense: negated amounts give negated base values', () => {
    fc.assert(
      fc.property(originalLines, exponentCurrency, exponentCurrency, wideRate, (e, from, to, r) => {
        const neg = (lines: Lines) => lines.map((l) => ({ ...l, amount: -l.amount + 0 }));
        const pos = convert(e.amount, e.payers, e.shares, from, to, r);
        const mirror = convert(-e.amount, neg(e.payers), neg(e.shares), from, to, r);
        if (pos === undefined || mirror === undefined) return;
        expect(mirror.base_amount + 0).toBe(-pos.base_amount + 0);
        expect(mirror.payers.map((l) => l.base_amount + 0)).toEqual(
          pos.payers.map((l) => -l.base_amount + 0),
        );
        expect(mirror.shares.map((l) => l.base_amount + 0)).toEqual(
          pos.shares.map((l) => -l.base_amount + 0),
        );
      }),
      fcParams(),
    );
  });

  it('ties are deterministic: the line order does not change any member base amount', () => {
    fc.assert(
      fc.property(
        originalLines,
        exponentCurrency,
        exponentCurrency,
        plausibleRate,
        fc.nat(),
        (e, from, to, rate, seed) => {
          // Rotate and reverse the lines: tie breaking is by member ID, never by position.
          const turn = (lines: Lines) => {
            const k = seed % Math.max(lines.length, 1);
            return [...lines.slice(k), ...lines.slice(0, k)].reverse();
          };
          const a = convert(e.amount, e.payers, e.shares, from, to, rate);
          const b = convert(e.amount, turn(e.payers), turn(e.shares), from, to, rate);
          if (a === undefined || b === undefined) return;
          const byId = (lines: readonly { member_id: string; base_amount: number }[]) =>
            Object.fromEntries(lines.map((l) => [l.member_id, l.base_amount]));
          expect(byId(b.payers)).toEqual(byId(a.payers));
          expect(byId(b.shares)).toEqual(byId(a.shares));
          expect(b.base_amount).toBe(a.base_amount);
        },
      ),
      fcParams(),
    );
  });

  it('equal original lines differ by at most 1 base unit (ties go to the lower member ID)', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 4 }), { minLength: 2, maxLength: 9 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        exponentCurrency,
        exponentCurrency,
        plausibleRate,
        (ids, each, from, to, rate) => {
          const lines = ids.map((member_id) => ({ member_id, amount: each }));
          const out = convert(each * ids.length, lines, lines, from, to, rate);
          if (out === undefined) return;
          const bases = out.shares.map((l) => l.base_amount);
          expect(Math.max(...bases) - Math.min(...bases)).toBeLessThanOrEqual(1);
          // The units left over go to the lowest member IDs.
          const sorted = [...out.shares].sort((x, y) => (x.member_id < y.member_id ? -1 : 1));
          const high = sorted.map((l) => l.base_amount);
          for (let i = 1; i < high.length; i++) {
            expect(high[i - 1] as number).toBeGreaterThanOrEqual(high[i] as number);
          }
        },
      ),
      fcParams(),
    );
  });
});

describe('BASE_MATCHES_RATE accepts what convertExpenseLines produces (I12)', () => {
  const convertible = fc
    .tuple(originalLines, exponentCurrency, exponentCurrency, wideRate)
    .map(([e, from, to, r]) => {
      const out = from === to ? undefined : convert(e.amount, e.payers, e.shares, from, to, r);
      return out === undefined ? undefined : { e, from, to, rate: formatRate(r), out };
    })
    .filter((c) => c !== undefined);

  it('accepts the converted payload, including the whole expense invariants', () => {
    fc.assert(
      fc.property(convertible, (c) => {
        const payload = stored(c.e.payload, c.from, c.rate, c.out);
        expect(validateBaseMatchesRate(payload, c.to)).toEqual([]);
        expect(validateExpenseInvariants(payload, { baseCurrency: c.to })).toEqual([]);
      }),
      fcParams(),
    );
  });

  it('rejects a base_amount that is one unit off', () => {
    fc.assert(
      fc.property(convertible, fc.constantFrom(1, -1), (c, delta) => {
        const payload = stored(c.e.payload, c.from, c.rate, c.out);
        const bad = { ...payload, base_amount: payload.base_amount + delta };
        expect(validateBaseMatchesRate(bad, c.to).length).toBeGreaterThan(0);
        expect(validateExpenseInvariants(bad, { baseCurrency: c.to }).length).toBeGreaterThan(0);
      }),
      fcParams(),
    );
  });

  it('rejects one base line that is one unit off, in payers or in shares', () => {
    fc.assert(
      fc.property(
        convertible,
        fc.constantFrom(1, -1),
        fc.boolean(),
        fc.nat(),
        (c, delta, inPayers, pick) => {
          const payload = stored(c.e.payload, c.from, c.rate, c.out);
          const lines = inPayers ? payload.payers : payload.shares;
          const i = pick % lines.length;
          const changed = lines.map((l, j) =>
            j === i ? { ...l, base_amount: l.base_amount + delta } : l,
          );
          const bad = inPayers ? { ...payload, payers: changed } : { ...payload, shares: changed };
          // The list no longer sums to base_amount: I04 or I05 reports it.
          expect(validateExpenseInvariants(bad, { baseCurrency: c.to }).length).toBeGreaterThan(0);
        },
      ),
      fcParams(),
    );
  });

  it('rejects a unit moved from one base line to another line of the same list', () => {
    fc.assert(
      fc.property(convertible, fc.boolean(), fc.nat(), fc.nat(), (c, inPayers, p, q) => {
        const payload = stored(c.e.payload, c.from, c.rate, c.out);
        const lines = inPayers ? payload.payers : payload.shares;
        if (lines.length < 2) return;
        const i = p % lines.length;
        const j = (i + 1 + (q % (lines.length - 1))) % lines.length;
        const changed = lines.map((l, k) =>
          k === i
            ? { ...l, base_amount: l.base_amount + 1 }
            : k === j
              ? { ...l, base_amount: l.base_amount - 1 }
              : l,
        );
        const bad = inPayers ? { ...payload, payers: changed } : { ...payload, shares: changed };
        // The sums still hold, so only the allocation check can catch it.
        expect(validateBaseMatchesRate(bad, c.to).length).toBeGreaterThan(0);
      }),
      fcParams(),
    );
  });

  it('rejects a rate other than 1 between equal currencies, accepts "1" in any spelling', () => {
    fc.assert(
      fc.property(originalLines, exponentCurrency, wideRate, (e, currency, r) => {
        const out = convert(e.amount, e.payers, e.shares, currency, currency, '1');
        if (out === undefined) return;
        const base = { ...stored(e.payload, currency, '1', out) };
        expect(validateBaseMatchesRate(base, currency)).toEqual([]);
        expect(validateBaseMatchesRate({ ...base, rate: '1.000' }, currency)).toEqual([]);
        const other = formatRate(r);
        expect(validateBaseMatchesRate({ ...base, rate: other }, currency).length).toBe(
          other === '1' ? 0 : 1,
        );
      }),
      fcParams(),
    );
  });
});

describe('cross rate through the pivot agrees with direct conversion (04 section 4.6)', () => {
  const pair = fc.constantFrom('GBP', 'JPY', 'KWD', 'CLF', 'USD', 'EUR');

  it('differs from the exact rational conversion by at most 1 + 5e-10 of the exact value', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -9_999_999_999_999, max: 9_999_999_999_999 }),
        pair,
        pair,
        plausibleRate,
        plausibleRate,
        (amount, from, to, rateFrom, rateTo) => {
          if (from === to) return;
          const day: Record<string, string> = {};
          if (from !== 'EUR') day[from] = rateFrom;
          if (to !== 'EUR') day[to] = rateTo;
          const table = { pivot: 'EUR', days: { '2026-03-02': day } };
          const lock = lockRate({ table, expenseDate: '2026-03-02', from, to });
          if (lock.status !== 'locked') throw new Error('expected a locked rate');
          const pFrom = from === 'EUR' ? parseRate('1') : parseRate(rateFrom);
          const pTo = to === 'EUR' ? parseRate('1') : parseRate(rateTo);
          const num = pTo.mantissa * 10n ** BigInt(pFrom.scale);
          const den = pFrom.mantissa * 10n ** BigInt(pTo.scale);
          const viaPivot = inRange(() => convertMinor(amount, lock.rate, from, to));
          const direct = inRange(() => convertMinorExact(amount, num, den, from, to));
          if (viaPivot === undefined || direct === undefined) return;
          const k = BigInt(Math.abs(viaPivot - direct));
          if (k <= 1n) return;
          // exact value E = |amount| x num / den x 10^shift; (k - 1) x 2e9 <= E.
          const shift = currencyExponent(to) - currencyExponent(from);
          const n = BigInt(Math.abs(amount)) * num * (shift > 0 ? 10n ** BigInt(shift) : 1n);
          const d = den * (shift < 0 ? 10n ** BigInt(-shift) : 1n);
          expect((k - 1n) * 2n * 10n ** 9n * d <= n).toBe(true);
        },
      ),
      fcParams(),
    );
  });

  it('the two directions multiply to 1 within 1e-9, and a round trip of rates is stable', () => {
    fc.assert(
      fc.property(pair, pair, plausibleRate, plausibleRate, (from, to, rateFrom, rateTo) => {
        if (from === to) return;
        const day: Record<string, string> = {};
        if (from !== 'EUR') day[from] = rateFrom;
        if (to !== 'EUR') day[to] = rateTo;
        const table = { pivot: 'EUR', days: { '2026-03-02': day } };
        const there = lockRate({ table, expenseDate: '2026-03-02', from, to });
        const back = lockRate({ table, expenseDate: '2026-03-02', from: to, to: from });
        if (there.status !== 'locked' || back.status !== 'locked') {
          throw new Error('expected locked rates');
        }
        const a = parseRate(there.rate);
        const b = parseRate(back.rate);
        const product = a.mantissa * b.mantissa;
        const one = 10n ** BigInt(a.scale + b.scale);
        const diff = product > one ? product - one : one - product;
        // Each rate is within 5e-10 (relative) of the exact value, so the product within 1e-9 + eps.
        expect(diff * 10n ** 18n <= one * (10n ** 9n + 1n)).toBe(true);
      }),
      fcParams(),
    );
  });
});
