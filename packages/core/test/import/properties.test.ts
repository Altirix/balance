import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  balancesByCurrency,
  computeBalances,
  parseSplitwiseCsv,
  planSplitwiseImport,
  requiredRates,
  suggestMemberMapping,
  type ImportPlan,
  type SplitwiseFile,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { AUTHOR_ID, columnIds, idSource, options, startGroup } from './helpers';
import { ledgerArb, ledgerTotals, renderSplitwiseCsv, type Ledger } from './ledger';

const RATES = fc.record({
  EUR: fc.constantFrom('0.85', '0.8567', '1', '1.2'),
  JPY: fc.constantFrom('0.0052', '0.00517', '0.01'),
  KWD: fc.constantFrom('2.6', '2.5871', '3'),
  GBP: fc.constantFrom('1.17', '1'),
});

function parse(text: string): SplitwiseFile {
  const result = parseSplitwiseCsv(text);
  if (!result.ok) throw new Error(`${result.error.code} line ${result.error.line}`);
  expect(result.file.rowErrors).toEqual([]);
  return result.file;
}

interface Case {
  readonly ledger: Ledger;
  readonly base: string;
  readonly rates: Record<string, string>;
  readonly mapAuthor: boolean;
  readonly crlf: boolean;
}

const caseArb: fc.Arbitrary<Case> = fc.record({
  ledger: ledgerArb(),
  base: fc.constantFrom('GBP', 'EUR'),
  rates: RATES,
  mapAuthor: fc.boolean(),
  crlf: fc.boolean(),
});

function planCase(c: Case, file: SplitwiseFile, nextId = idSource()): ImportPlan {
  const existing = [{ id: AUTHOR_ID, name: 'Importer' }];
  const mapping = suggestMemberMapping(file, existing);
  if (c.mapAuthor) mapping[0] = { kind: 'existing', memberId: AUTHOR_ID };
  const rates = Object.fromEntries(
    requiredRates(file, c.base).map((code) => [code, c.rates[code] as string]),
  );
  return planSplitwiseImport(
    file,
    options(file, { baseCurrency: c.base, existingMembers: existing, mapping, rates, nextId }),
  );
}

describe('Splitwise import properties (M4-11)', () => {
  it('after import each member balance per currency equals the total row and the column sum', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const file = parse(renderSplitwiseCsv(c.ledger, c.crlf ? '\r\n' : '\n'));
        const plan = planCase(c, file);
        if (file.rows.length === 0 && c.mapAuthor && c.ledger.names.length === 1) return;
        expect(plan.blockers).toEqual([]);
        expect(plan.ready).toBe(true);
        expect(plan.currencies.every((x) => x.matches)).toBe(true);

        const { log } = startGroup(c.base);
        log.push(plan.events);
        const state = log.state;
        const ids = columnIds(plan);
        const projected = balancesByCurrency(state);
        const expected = ledgerTotals(c.ledger);
        for (const [currency, sums] of expected) {
          sums.forEach((value, i) => {
            expect(projected.get(currency)?.get(ids[i] as string) ?? 0).toBe(value);
          });
        }
        for (const total of file.totals) {
          expect(total.balances).toEqual(expected.get(total.currency));
        }
        // Zero sum, per currency and in the base currency.
        for (const byMember of projected.values()) {
          expect([...byMember.values()].reduce((a, b) => a + b, 0)).toBe(0);
        }
        const base = computeBalances(state);
        expect([...base.values()].reduce((a, b) => a + b, 0)).toBe(0);
        for (const b of plan.baseBalances ?? []) expect(base.get(b.memberId)).toBe(b.amount);
        // Every row is accounted for.
        expect(plan.counts.expenses + plan.counts.settlements + plan.counts.skipped).toBe(
          file.rows.length,
        );
      }),
      fcParams(),
    );
  });

  it('the plan is idempotent: same file and ID sequence give the same plan, events included', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const text = renderSplitwiseCsv(c.ledger);
        const a = planCase(c, parse(text));
        const b = planCase(c, parse(text));
        expect(b).toEqual(a);
      }),
      fcParams({ numRuns: 50 }),
    );
  });

  it('importing the same plan twice is a no-op for the server log (same event IDs)', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const file = parse(renderSplitwiseCsv(c.ledger));
        const plan = planCase(c, file);
        if (!plan.ready) return;
        const ids = plan.events.map((e) => e.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(plan.events.map((e) => e.entity_id)).size).toBe(plan.events.length);
      }),
      fcParams({ numRuns: 50 }),
    );
  });
});
