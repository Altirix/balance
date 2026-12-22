import type { ExpenseCreatedPayload, SettlementCreatedPayload } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  applyEvent,
  applyEvents,
  computeBalances,
  convertExpenseLines,
  convertMinor,
  countProvisionalRates,
  emptyState,
  FxError,
  lockRate,
  planRateConfirmations,
  project,
  ProjectionBuilder,
  ProjectionError,
  rateIsFinal,
  ratesEqual,
  type ProjectionState,
  type RateConfirmationBody,
  type RateTable,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import { dayToIso } from '../support/arbitraries';
import { fcParams } from '../support/fc-config';
import { expenseSpec, type ExpenseSpec } from '../support/group-history';
import {
  EXPONENT_CURRENCIES,
  fxGroup,
  inRange,
  originalExpense,
  plausibleRate,
  TABLE_CURRENCIES,
  TABLE_DAYS,
  tableOf,
} from '../support/fx';
import { body, GROUP_ID, KIND, LogBuilder, rollbackBody, uid } from '../projection/builders';

const CURRENCIES = [...TABLE_CURRENCIES, 'EUR'] as const;
const SOURCES = ['provisional', 'provisional', 'provisional', 'manual', 'provider'] as const;

/** One random step of a program. The interpreter maps it to a valid event, or skips it. */
type Step =
  | {
      op: 'expense';
      spec: ExpenseSpec;
      currency: number;
      source: number;
      rate: string;
    }
  | { op: 'edit'; pick: number; spec: ExpenseSpec; currency: number; source: number; rate: string }
  | {
      op: 'settle';
      from: number;
      to: number;
      amount: number;
      currency: number;
      source: number;
      rate: string;
      day: number;
    }
  | { op: 'publish'; day: number; rates: Record<string, string | undefined> }
  | { op: 'confirm'; seed: number }
  | { op: 'delete' | 'restore' | 'rollback'; pick: number; version: number; settlement: boolean };

const publishedRates = fc.record(
  Object.fromEntries(
    TABLE_CURRENCIES.map((c) => [c, fc.option(plausibleRate, { nil: undefined, freq: 8 })]),
  ),
);

const idx = fc.nat({ max: 30 });
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      op: fc.constant('expense' as const),
      spec: expenseSpec,
      currency: idx,
      source: idx,
      rate: plausibleRate,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('edit' as const),
      pick: idx,
      spec: expenseSpec,
      currency: idx,
      source: idx,
      rate: plausibleRate,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('settle' as const),
      from: idx,
      to: idx,
      amount: fc.integer({ min: 1, max: 5_000_000 }),
      currency: idx,
      source: idx,
      rate: plausibleRate,
      day: fc.integer({ min: 0, max: TABLE_DAYS + 10 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant('publish' as const),
      day: fc.integer({ min: 0, max: TABLE_DAYS + 5 }),
      rates: publishedRates,
    }),
  },
  { weight: 4, arbitrary: fc.record({ op: fc.constant('confirm' as const), seed: fc.nat() }) },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constantFrom('delete' as const, 'restore' as const, 'rollback' as const),
      pick: idx,
      version: idx,
      settlement: fc.boolean(),
    }),
  },
);

/** A program: the base currency (exponents 0, 2, 3, 4 and the pivot), a first table, and steps. */
const program = fc.record({
  base: fc.constantFrom(...EXPONENT_CURRENCIES, 'EUR'),
  rows: fc.array(
    fc.record({ day: fc.integer({ min: 0, max: TABLE_DAYS }), rates: publishedRates }),
    { minLength: 4, maxLength: 20 },
  ),
  steps: fc
    .array(step, { minLength: 4, maxLength: 24 })
    // End with a confirmation, so every program checks at least one plan.
    .map((steps): Step[] => [...steps, { op: 'confirm', seed: steps.length }]),
});

type ProgramInput = typeof program extends fc.Arbitrary<infer T> ? T : never;

function at<T>(items: readonly T[], n: number): T | undefined {
  return items.length === 0 ? undefined : items[n % items.length];
}

/** Order of the plan that a seed picks: a deterministic shuffle. */
function shuffleBy<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed + 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** What the user can see of the records: data, deleted flag, balances. Meta (seq, ids) excluded. */
function visible(state: ProjectionState) {
  return {
    expenses: Object.fromEntries(
      Object.entries(state.expenses).map(([id, r]) => [id, { data: r.data, deleted: r.deleted }]),
    ),
    settlements: Object.fromEntries(
      Object.entries(state.settlements).map(([id, r]) => [
        id,
        { data: r.data, deleted: r.deleted },
      ]),
    ),
    balances: [...computeBalances(everyExpense(state))],
  };
}

/** The part of a record that a rate confirmation may never change (original currency side). */
function originalSide(data: ExpenseCreatedPayload | SettlementCreatedPayload) {
  const rest: Record<string, unknown> = { ...data };
  for (const key of ['rate', 'rate_source', 'rate_date', 'base_amount']) delete rest[key];
  if ('payers' in data) {
    const keep = (lines: readonly { member_id: string; amount: number }[]) =>
      lines.map(({ member_id, amount }) => ({ member_id, amount }));
    return { ...rest, payers: keep(data.payers), shares: keep(data.shares) };
  }
  return rest;
}

/** The interpreter. `onConfirm` sees each plan before it is applied. */
class World {
  readonly log: LogBuilder;
  readonly members: string[];
  table: RateTable;
  readonly base: string;
  confirmations = 0;

  constructor(input: ProgramInput) {
    const group = fxGroup(input.base);
    this.log = group.log;
    this.members = group.members;
    this.base = input.base;
    this.table = tableOf(input.rows);
  }

  get state(): ProjectionState {
    return this.log.state;
  }

  /** Adds an event; a rejected one leaves everything as it was and returns false. */
  tryAdd(id: string, b: ReturnType<typeof body>, baseVersion?: number): boolean {
    try {
      this.log.add(id, b, baseVersion === undefined ? {} : { baseVersion });
      return true;
    } catch (error) {
      if (error instanceof ProjectionError) return false;
      throw error;
    }
  }

  expensePayload(
    spec: ExpenseSpec,
    currencyPick: number,
    sourcePick: number,
    rate: string,
  ): ExpenseCreatedPayload | undefined {
    const currency = at(CURRENCIES, currencyPick) as string;
    const day = spec.day % (TABLE_DAYS + 10);
    const original = originalExpense(this.state, { ...spec, day });
    const same = currency === this.base;
    const useRate = same ? '1' : rate;
    let out;
    try {
      out = convertExpenseLines({
        amount: original.amount,
        currency,
        baseCurrency: this.base,
        rate: useRate,
        payers: original.payers,
        shares: original.shares,
      });
    } catch (error) {
      if (error instanceof FxError) return undefined;
      throw error;
    }
    return {
      ...original,
      currency,
      rate: useRate,
      rate_source: same ? 'provider' : (at(SOURCES, sourcePick) as 'provisional'),
      base_amount: out.base_amount,
      payers: out.payers,
      shares: out.shares,
    } as ExpenseCreatedPayload;
  }

  run(
    steps: readonly Step[],
    onConfirm: (plan: RateConfirmationBody[], before: ProjectionState) => void = () => {},
  ): void {
    let counter = 0;
    const fresh = () => uid(KIND.entity, 800_000 + ++counter);
    for (const s of steps) {
      const st = this.state;
      const expenses = Object.keys(st.expenses);
      const settlements = Object.keys(st.settlements);
      switch (s.op) {
        case 'expense': {
          const payload = this.expensePayload(s.spec, s.currency, s.source, s.rate);
          if (payload) this.tryAdd(fresh(), body('expense.created', payload));
          break;
        }
        case 'edit': {
          const id = at(expenses, s.pick);
          const payload = this.expensePayload(s.spec, s.currency, s.source, s.rate);
          if (id && payload) this.tryAdd(id, body('expense.updated', payload));
          break;
        }
        case 'settle': {
          const from = at(this.members, s.from) as string;
          const to = at(
            this.members.filter((m) => m !== from),
            s.to,
          ) as string;
          const currency = at(CURRENCIES, s.currency) as string;
          const same = currency === this.base;
          const rate = same ? '1' : s.rate;
          let base: number;
          try {
            base = convertMinor(s.amount, rate, currency, this.base);
          } catch (error) {
            if (error instanceof FxError) break;
            throw error;
          }
          if (base <= 0) break;
          this.tryAdd(
            fresh(),
            body('settlement.created', {
              from_member_id: from,
              to_member_id: to,
              amount: s.amount,
              currency,
              rate,
              rate_source: same ? 'provider' : at(SOURCES, s.source),
              base_amount: base,
              settled_date: dayToIso(s.day),
              method: 'manual',
              note: null,
            }),
          );
          break;
        }
        case 'publish': {
          const more = tableOf([{ day: s.day, rates: s.rates }]);
          // A published day never changes later: keep the first rates of a day.
          this.table = { pivot: 'EUR', days: { ...more.days, ...this.table.days } };
          break;
        }
        case 'confirm': {
          const plan = planRateConfirmations(this.state, this.table);
          onConfirm(plan, this.state);
          for (const p of shuffleBy(plan, s.seed)) {
            const ok = this.tryAdd(p.entity_id, body(p.type, p.payload), p.base_version);
            expect(ok).toBe(true);
            this.confirmations += 1;
          }
          break;
        }
        case 'delete':
        case 'restore': {
          const id = at(s.settlement ? settlements : expenses, s.pick);
          if (id === undefined) break;
          const kind = s.settlement ? 'settlement' : 'expense';
          this.tryAdd(id, body(`${kind}.${s.op}d` as 'expense.deleted'));
          break;
        }
        case 'rollback': {
          const id = at(s.settlement ? settlements : expenses, s.pick);
          if (id === undefined) break;
          const direct = (st.history[id] ?? []).filter((r) => r.direct);
          const target = at(direct, s.version);
          if (target) {
            this.tryAdd(
              id,
              rollbackBody(s.settlement ? 'settlement' : 'expense', target.record.lastEventId),
            );
          }
          break;
        }
      }
    }
  }
}

describe('planRateConfirmations over random programs (04 section 4.5, D13)', () => {
  it('plans exactly the final provisional records, and only changes the rate side', () => {
    fc.assert(
      fc.property(program, (input) => {
        const world = new World(input);
        world.run(input.steps, (plan, before) => {
          const base = before.group?.data.base_currency as string;
          const planned = new Set(plan.map((p) => p.entity_id));
          // Pure and idempotent: the same state gives the same plan.
          expect(planRateConfirmations(before, world.table)).toEqual(plan);
          // Sorted by entity ID, expenses first, then settlements.
          const ids = plan.map((p) => [p.entity_type, p.entity_id] as const);
          expect(ids).toEqual(
            [...ids].sort((a, b) =>
              a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] === 'expense' ? -1 : 1,
            ),
          );
          const records = [
            ...Object.values(before.expenses).map((r) => ({
              kind: 'expense',
              r,
              date: r.data.expense_date,
            })),
            ...Object.values(before.settlements).map((r) => ({
              kind: 'settlement',
              r,
              date: r.data.settled_date,
            })),
          ];
          const checks = records.map(({ kind, r, date }) => {
            const lock = lockRate({
              table: world.table,
              expenseDate: date,
              from: r.data.currency,
              to: base,
            });
            const open = !r.deleted && r.data.rate_source === 'provisional';
            const final =
              open &&
              lock.status === 'locked' &&
              rateIsFinal(world.table, date, r.data.currency, base);
            const rate = lock.status === 'locked' ? lock.rate : '';
            const rateDate = lock.status === 'locked' ? lock.rateDate : null;
            return {
              kind,
              r,
              data: r.data,
              final,
              rate,
              rateDate,
              body: plan.find((p) => p.entity_id === r.id),
            };
          });
          // Never touches manual or provider rates, nor a deleted record, nor a rate not yet final.
          for (const c of checks.filter((c) => !c.final)) {
            expect(planned.has(c.r.id)).toBe(false);
          }
          // Only an amount that cannot convert is skipped.
          const skipped = checks.filter((c) => c.final && c.body === undefined);
          for (const c of skipped.filter((c) => c.kind === 'settlement')) {
            const amount = (c.data as SettlementCreatedPayload).amount;
            // Either the base rounds to 0 (I08) or the amount is over the money range.
            const b = inRange(() => convertMinor(amount, c.rate, c.data.currency, base));
            expect(b === undefined || b <= 0).toBe(true);
          }
          for (const c of skipped.filter((c) => c.kind === 'expense')) {
            const e = c.data as ExpenseCreatedPayload;
            expect(() =>
              convertExpenseLines({
                amount: e.amount,
                currency: e.currency,
                baseCurrency: base,
                rate: c.rate,
                payers: e.payers,
                shares: e.shares,
              }),
            ).toThrow(FxError);
          }
          const confirmed = checks.flatMap((c) =>
            c.final && c.body !== undefined ? [{ ...c, body: c.body }] : [],
          );
          for (const { r, rate, rateDate, body: body_ } of confirmed) {
            expect(body_.base_version).toBe(r.version);
            expect(ratesEqual(body_.payload.rate, rate)).toBe(true);
            expect(body_.payload.rate_date).toBe(rateDate);
          }
          // Equal value: the stored text stays, so every base value stays.
          const sameRate = confirmed.filter((c) => ratesEqual(c.data.rate, c.body.payload.rate));
          for (const { data, body: body_ } of sameRate) {
            expect(body_.payload.rate).toBe(data.rate);
            expect(body_.payload.base_amount).toBe(data.base_amount);
          }
          for (const { data, body: body_ } of sameRate) {
            if (body_.type !== 'expense.rate_confirmed') continue;
            const e = data as ExpenseCreatedPayload;
            const baseSide = (lines: ExpenseCreatedPayload['payers']) =>
              lines.map((l) => ({ member_id: l.member_id, base_amount: l.base_amount }));
            expect(body_.payload.payers).toEqual(baseSide(e.payers));
            expect(body_.payload.shares).toEqual(baseSide(e.shares));
          }
          // Apply the plan on a copy and check the effect on every planned record.
          const after = (() => {
            const copy = new LogBuilder(before);
            copy.events.push(...world.log.events);
            for (const p of plan) {
              copy.add(p.entity_id, body(p.type, p.payload), { baseVersion: p.base_version });
            }
            return copy.state;
          })();
          for (const p of plan) {
            const was =
              p.entity_type === 'expense'
                ? before.expenses[p.entity_id]
                : before.settlements[p.entity_id];
            const now =
              p.entity_type === 'expense'
                ? after.expenses[p.entity_id]
                : after.settlements[p.entity_id];
            expect(now?.data.rate_source).toBe('provider');
            expect(originalSide(now?.data as ExpenseCreatedPayload)).toEqual(
              originalSide(was?.data as ExpenseCreatedPayload),
            );
          }
          const unplanned = <T>(records: Readonly<Record<string, T>>) =>
            Object.entries(records).filter(([id]) => !planned.has(id));
          for (const [id, r] of unplanned(before.expenses)) {
            expect(after.expenses[id]?.data).toEqual(r.data);
          }
          for (const [id, r] of unplanned(before.settlements)) {
            expect(after.settlements[id]?.data).toEqual(r.data);
          }
          // Idempotent: nothing is left to plan for those records.
          expect(
            planRateConfirmations(after, world.table).filter((p) => planned.has(p.entity_id)),
          ).toEqual([]);
          // The confirmed state passes every invariant, and balances sum to 0.
          expect(validateStateInvariants(after)).toEqual([]);
          expect(
            [...computeBalances(everyExpense(after)).values()].reduce((a, b) => a + b, 0),
          ).toBe(0);
        });
        expect(validateStateInvariants(world.state)).toEqual([]);
      }),
      fcParams(),
    );
  });

  it('applying the confirmations in any order gives the same state', () => {
    fc.assert(
      fc.property(program, fc.nat(), fc.nat(), (input, seedA, seedB) => {
        const world = new World(input);
        world.run(input.steps.filter((s) => s.op !== 'confirm'));
        const plan = planRateConfirmations(world.state, world.table);
        const apply = (seed: number) => {
          const copy = new LogBuilder(world.state);
          copy.events.push(...world.log.events);
          for (const p of shuffleBy(plan, seed)) {
            copy.add(p.entity_id, body(p.type, p.payload), { baseVersion: p.base_version });
          }
          return copy.state;
        };
        const a = visible(apply(seedA));
        expect(visible(apply(seedB))).toEqual(a);
        expect(visible(apply(0))).toEqual(a);
        // A second device that sends the same plan again changes nothing.
        const twice = new LogBuilder(apply(seedA));
        twice.events.push(...world.log.events, ...world.log.events.slice(0, 0));
        for (const p of plan) {
          // The record is provider now: the event applies as a no-op, without a conflict.
          const ok = (() => {
            try {
              twice.add(p.entity_id, body(p.type, p.payload), { baseVersion: p.base_version });
              return true;
            } catch (error) {
              if (error instanceof ProjectionError) return false;
              throw error;
            }
          })();
          expect(ok).toBe(true);
        }
        expect(visible(twice.state)).toEqual(a);
      }),
      fcParams(),
    );
  });

  it('with every day published, one pass confirms every live provisional record that can convert', () => {
    fc.assert(
      fc.property(program, (input) => {
        const world = new World(input);
        world.run(input.steps);
        const all = tableOf(
          Array.from({ length: TABLE_DAYS + 11 }, (_, day) => ({
            day,
            rates: Object.fromEntries(TABLE_CURRENCIES.map((c) => [c, '1.25'])),
          })),
        );
        const before = world.state;
        const plan = planRateConfirmations(before, all);
        const copy = new LogBuilder(before);
        copy.events.push(...world.log.events);
        for (const p of plan) {
          copy.add(p.entity_id, body(p.type, p.payload), { baseVersion: p.base_version });
        }
        // A deleted record is never confirmed: it stays provisional until it is restored.
        const records = [...Object.values(before.expenses), ...Object.values(before.settlements)];
        for (const r of records.filter((x) => x.deleted)) {
          expect(plan.some((p) => p.entity_id === r.id)).toBe(false);
        }
        // Only a record that cannot convert at the final rate stays provisional: a settlement
        // whose base rounds to 0 (I08), or a base past the money range. A provisional rate can
        // keep a base in range that the final rate takes out of it, for expenses too.
        const lockedRate = (date: string, from: string) =>
          (lockRate({ table: all, expenseDate: date, from, to: world.base }) as { rate: string })
            .rate;
        const cannotConvert = [
          ...Object.values(before.expenses)
            .filter((r) => !r.deleted && r.data.rate_source === 'provisional')
            .filter((r) => {
              const e = r.data;
              const rate = lockedRate(e.expense_date, e.currency);
              const converted = inRange(() =>
                convertExpenseLines({
                  amount: e.amount,
                  currency: e.currency,
                  baseCurrency: world.base,
                  rate: ratesEqual(e.rate, rate) ? e.rate : rate,
                  payers: e.payers,
                  shares: e.shares,
                }),
              );
              return converted === undefined;
            }),
          ...Object.values(before.settlements)
            .filter((r) => !r.deleted && r.data.rate_source === 'provisional')
            .filter((r) => {
              const d = r.data;
              const rate = lockedRate(d.settled_date, d.currency);
              const b = inRange(() =>
                convertMinor(
                  d.amount,
                  ratesEqual(d.rate, rate) ? d.rate : rate,
                  d.currency,
                  world.base,
                ),
              );
              return b === undefined || b <= 0;
            }),
        ].map((r) => r.id);
        const left = [
          ...Object.values(copy.state.expenses),
          ...Object.values(copy.state.settlements),
        ]
          .filter((r) => !r.deleted && r.data.rate_source === 'provisional')
          .map((r) => r.id);
        expect(left.sort()).toEqual(cannotConvert.sort());
        expect(countProvisionalRates(copy.state)).toBe(cannotConvert.length);
        expect(validateStateInvariants(copy.state)).toEqual([]);
        expect(planRateConfirmations(copy.state, all)).toEqual([]);
      }),
      fcParams(),
    );
  });
});

describe('a random program folds the same way every time (F2, P12)', () => {
  it('a fresh fold equals the incremental fold, and balances in the base currency sum to 0', () => {
    fc.assert(
      fc.property(program, fc.nat(), (input, cut) => {
        const world = new World(input);
        const seen: ProjectionState[] = [];
        world.run(input.steps, () => seen.push(world.state));
        const { events } = world.log;
        const final = world.state;
        // Fresh fold, every entry point.
        expect(project(events, GROUP_ID)).toEqual(final);
        const at = cut % (events.length + 1);
        const head = project(events.slice(0, at), GROUP_ID);
        expect(events.slice(at).reduce((s, e) => applyEvent(s, e), head)).toEqual(final);
        expect(applyEvents(head, events.slice(at))).toEqual(final);
        const builder = new ProjectionBuilder(head);
        for (const e of events.slice(at)) builder.apply(e);
        expect(builder.finish()).toEqual(final);
        expect(applyEvents(emptyState(GROUP_ID), events)).toEqual(final);
        // P12: balances sum to zero after the whole sequence, and after every confirmation round.
        for (const state of [...seen, final]) {
          const balances = computeBalances(everyExpense(state));
          expect([...balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
        }
        expect(validateStateInvariants(final)).toEqual([]);
      }),
      fcParams(),
    );
  });
});
