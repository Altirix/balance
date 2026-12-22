import fc from 'fast-check';
import { categoryById } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  applyEvent,
  budgetIdFor,
  budgetReport,
  categoryParentId,
  categoryParentProblem,
  hasSubcategories,
  PERCENT_TOTAL,
  ProjectionError,
  resolveCategory,
  summarize,
  type ProjectionState,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  rollbackBody,
  uid,
  type LogBuilder,
} from '../projection/builders';
import { fcParams } from '../support/fc-config';

/*
 * Sub-categories (D37, I27): one level under a top-level category, default or custom. The summary
 * rolls a sub-category up into its parent and breaks the parent down; budgets on a parent cover
 * its sub-categories.
 */

const ALL = { from: null, to: null } as const;
const UTILITIES = categoryById('utilities').entityId;
const WATER = categoryById('water').entityId;
const ELECTRICITY = categoryById('electricity').entityId;
const INTERNET = categoryById('internet').entityId;
const FOOD = categoryById('food').entityId;

let counter = 0;
function fresh(): string {
  counter += 1;
  return uid(KIND.entity, 90_000 + counter);
}

function spend(
  log: LogBuilder,
  payer: string,
  amount: number,
  category: string,
  date = '2026-01-10',
) {
  const id = fresh();
  log.add(
    id,
    body(
      'expense.created',
      expensePayload(amount, payer, [[payer, amount]], {
        category_id: category,
        expense_date: date,
      }),
    ),
  );
  return id;
}

function category(log: LogBuilder, name: string, parent?: string): string {
  const id = fresh();
  const payload =
    parent === undefined ? { name, icon: 'tag' } : { name, icon: 'tag', parent_id: parent };
  log.add(id, body('category.created', payload));
  return id;
}

/** The error of applying `b` to `id`; the state must stay as it was. */
function refused(log: LogBuilder, id: string, b: ReturnType<typeof body>): ProjectionError {
  const before: ProjectionState = structuredClone(log.state);
  const stored = log.stamp(clientEvent(log.state, id, b));
  try {
    applyEvent(log.state, stored);
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectionError);
    expect(log.state).toEqual(before);
    return error as ProjectionError;
  }
  throw new Error('expected a refusal');
}

describe('sub-category rules in the fold (I27)', () => {
  it('takes a custom sub-category under a default or a custom top-level category', () => {
    const { log } = flatGroup();
    const pets = category(log, 'Pets');
    const vet = category(log, 'Vet', pets);
    const meter = category(log, 'Meter', UTILITIES);
    expect(log.state.categories[vet]?.data.parent_id).toBe(pets);
    expect(categoryParentId(log.state, vet)).toBe(pets);
    expect(categoryParentId(log.state, meter)).toBe(UTILITIES);
    expect(categoryParentId(log.state, WATER)).toBe(UTILITIES);
    expect(categoryParentId(log.state, pets)).toBeNull();
    expect(categoryParentId(log.state, UTILITIES)).toBeNull();
    expect(categoryParentId(log.state, 'no-such-id')).toBeNull();
    expect(hasSubcategories(log.state, pets)).toBe(true);
    expect(hasSubcategories(log.state, vet)).toBe(false);
    expect(validateStateInvariants(log.state)).toEqual([]);
  });

  it('refuses an unknown parent, itself, a sub-category as parent, and a grandchild', () => {
    const { log } = flatGroup();
    const pets = category(log, 'Pets');
    const vet = category(log, 'Vet', pets);
    expect(
      refused(
        log,
        fresh(),
        body('category.created', { name: 'X', icon: 't', parent_id: uid(KIND.entity, 1) }),
      ).code,
    ).toBe('UNKNOWN_REFERENCE');
    const self = fresh();
    const err = refused(
      log,
      self,
      body('category.created', { name: 'X', icon: 't', parent_id: self }),
    );
    expect(err.code).toBe('INVARIANT_VIOLATION');
    expect(err.violations.map((v) => v.invariant)).toEqual(['I27']);
    for (const parent of [vet, WATER, INTERNET]) {
      const e = refused(
        log,
        fresh(),
        body('category.created', { name: 'X', icon: 't', parent_id: parent }),
      );
      expect(e.violations.map((v) => v.invariant)).toEqual(['I27']);
    }
  });

  it('re-parents between top-level parents, and never makes a parent a child (no cycle)', () => {
    const { log } = flatGroup();
    const pets = category(log, 'Pets');
    const home = category(log, 'Home');
    const vet = category(log, 'Vet', pets);
    // Allowed: to another top-level parent, to a default one, and back to the top level.
    log.add(vet, body('category.updated', { name: 'Vet', icon: 'tag', parent_id: home }));
    log.add(vet, body('category.updated', { name: 'Vet', icon: 'tag', parent_id: FOOD }));
    log.add(vet, body('category.updated', { name: 'Vet', icon: 'tag', parent_id: pets }));
    // Pets has a child, so it cannot become one: no grandchild and no cycle.
    for (const parent of [home, vet, UTILITIES]) {
      const e = refused(
        log,
        pets,
        body('category.updated', { name: 'Pets', icon: 'tag', parent_id: parent }),
      );
      expect(e.violations.map((v) => v.invariant)).toEqual(['I27']);
    }
    // An archived child still counts.
    log.add(vet, body('category.archived'));
    expect(
      refused(log, pets, body('category.updated', { name: 'Pets', icon: 'tag', parent_id: home }))
        .code,
    ).toBe('INVARIANT_VIOLATION');
    // A category with no child may become one; then nothing can be filed under it.
    log.add(home, body('category.updated', { name: 'Home', icon: 'tag', parent_id: UTILITIES }));
    expect(
      refused(log, fresh(), body('category.created', { name: 'X', icon: 't', parent_id: home }))
        .code,
    ).toBe('INVARIANT_VIOLATION');
    expect(validateStateInvariants(log.state)).toEqual([]);
  });

  it('allows an archived parent, so offline edits of two devices still fold', () => {
    const { log } = flatGroup();
    const pets = category(log, 'Pets');
    log.add(pets, body('category.archived'));
    const vet = category(log, 'Vet', pets);
    expect(resolveCategory(log.state, vet).parent?.name).toBe('Pets');
  });

  it('refuses a rollback to a state whose parent became a sub-category since', () => {
    const { log } = flatGroup();
    const pets = category(log, 'Pets');
    const vet = category(log, 'Vet', pets);
    const created = log.events[log.events.length - 1]?.id ?? '';
    log.add(vet, body('category.updated', { name: 'Vet', icon: 'tag' }));
    log.add(pets, body('category.updated', { name: 'Pets', icon: 'tag', parent_id: UTILITIES }));
    const e = refused(log, vet, rollbackBody('category', created));
    expect(e.violations.map((v) => v.invariant)).toEqual(['I27']);
    // Back at the top level, Pets may take Vet again.
    log.add(pets, body('category.updated', { name: 'Pets', icon: 'tag' }));
    log.add(vet, rollbackBody('category', created));
    expect(log.state.categories[vet]?.data.parent_id).toBe(pets);
  });

  it('names the problem for a screen before any event is made', () => {
    const { log } = flatGroup();
    const pets = category(log, 'Pets');
    const vet = category(log, 'Vet', pets);
    expect(categoryParentProblem(log.state, pets, undefined)).toBeNull();
    expect(categoryParentProblem(log.state, pets, pets)).toBe('self');
    expect(categoryParentProblem(log.state, pets, uid(KIND.entity, 2))).toBe('unknown');
    expect(categoryParentProblem(log.state, fresh(), vet)).toBe('parent-is-sub');
    expect(categoryParentProblem(log.state, fresh(), WATER)).toBe('parent-is-sub');
    expect(categoryParentProblem(log.state, pets, UTILITIES)).toBe('has-children');
    expect(categoryParentProblem(log.state, vet, UTILITIES)).toBeNull();
  });
});

describe('summaries with sub-categories (D37)', () => {
  it('rolls a sub-category up into its parent and breaks the parent down', () => {
    const { log, ana } = flatGroup();
    const tax = category(log, 'Bin collection', UTILITIES);
    spend(log, ana, 3000, WATER);
    spend(log, ana, 5000, ELECTRICITY);
    spend(log, ana, 1000, ELECTRICITY);
    spend(log, ana, 2000, UTILITIES);
    spend(log, ana, 500, tax);
    spend(log, ana, 4000, FOOD);

    const s = summarize(everyExpense(log.state), ALL);
    expect(s.total).toBe(15_500);
    expect(s.byCategory.map((c) => [c.categoryId, c.total, c.count])).toEqual([
      ['utilities', 11_500, 5],
      ['food', 4000, 1],
    ]);
    const utilities = s.byCategory[0];
    expect(
      utilities?.subcategories.map((c) => [c.categoryId, c.total, c.count, c.remainder]),
    ).toEqual([
      ['electricity', 6000, 2, false],
      ['water', 3000, 1, false],
      [tax, 500, 1, false],
      // The remainder comes last, though it is larger than the bin collection.
      ['utilities', 2000, 1, true],
    ]);
    expect(utilities?.subcategories[2]).toMatchObject({ name: 'Bin collection', icon: 'tag' });
    expect(utilities?.subcategories.reduce((a, c) => a + c.percent, 0)).toBe(PERCENT_TOTAL);
    // Food has no sub-category with spending, so it has no breakdown.
    expect(s.byCategory[1]?.subcategories).toEqual([]);
  });

  it('has no remainder when nothing is filed under the parent itself', () => {
    const { log, ana } = flatGroup();
    const pets = category(log, 'Pets');
    const vet = category(log, 'Vet', pets);
    spend(log, ana, 700, vet);
    const s = summarize(everyExpense(log.state), ALL);
    expect(s.byCategory).toHaveLength(1);
    expect(s.byCategory[0]).toMatchObject({
      categoryId: pets,
      name: 'Pets',
      total: 700,
      percent: PERCENT_TOTAL,
    });
    expect(s.byCategory[0]?.subcategories).toEqual([
      expect.objectContaining({
        categoryId: vet,
        total: 700,
        percent: PERCENT_TOTAL,
        remainder: false,
      }),
    ]);
  });

  it('keeps the totals of the old Internet and Fuel expenses, now under their parents', () => {
    const { log, ana } = flatGroup();
    spend(log, ana, 2500, INTERNET);
    spend(log, ana, 4000, categoryById('fuel').entityId);
    const s = summarize(everyExpense(log.state), ALL);
    expect(s.byCategory.map((c) => [c.categoryId, c.total])).toEqual([
      ['transport', 4000],
      ['utilities', 2500],
    ]);
    expect(s.byCategory[1]?.subcategories.map((c) => c.name)).toEqual(['Internet']);
  });

  it('sums the breakdown to the parent on any log (property)', () => {
    const subs = [WATER, ELECTRICITY, INTERNET, UTILITIES, FOOD, categoryById('fuel').entityId];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            c: fc.nat(subs.length - 1),
            amount: fc.integer({ min: -5000, max: 20_000 }),
          }),
          {
            maxLength: 20,
          },
        ),
        (rows) => {
          const { log, ana } = flatGroup();
          for (const r of rows) if (r.amount !== 0) spend(log, ana, r.amount, subs[r.c] as string);
          const s = summarize(everyExpense(log.state), ALL);
          expect(s.byCategory.reduce((a, c) => a + c.total, 0)).toBe(s.total);
          for (const c of s.byCategory) {
            if (c.subcategories.length === 0) continue;
            expect(c.subcategories.reduce((a, x) => a + x.total, 0)).toBe(c.total);
            expect(c.subcategories.reduce((a, x) => a + x.count, 0)).toBe(c.count);
            expect(c.subcategories.filter((x) => x.remainder).length).toBeLessThanOrEqual(1);
            const percent = c.subcategories.reduce((a, x) => a + x.percent, 0);
            expect(percent).toBe(c.subcategories.some((x) => x.total > 0) ? PERCENT_TOTAL : 0);
          }
        },
      ),
      fcParams(),
    );
  });
});

describe('budgets with sub-categories (D37)', () => {
  it('covers the sub-categories with a budget on the parent, and only one with a budget on it', () => {
    const { log, ana } = flatGroup();
    spend(log, ana, 3000, WATER);
    spend(log, ana, 5000, ELECTRICITY);
    spend(log, ana, 2000, UTILITIES);
    log.add(
      budgetIdFor(log.state, UTILITIES),
      body('budget.set', { category_id: UTILITIES, amount: 9000 }),
    );
    log.add(
      budgetIdFor(log.state, WATER),
      body('budget.set', { category_id: WATER, amount: 2500 }),
    );
    log.add(
      budgetIdFor(log.state, INTERNET),
      body('budget.set', { category_id: INTERNET, amount: 4000 }),
    );
    const report = budgetReport(
      log.state,
      summarize(everyExpense(log.state), { from: '2026-01-01', to: '2026-01-31' }),
    );
    expect(report.categories.map((l) => [l.name, l.parentName, l.spent, l.over])).toEqual([
      ['Utilities', '', 10_000, true],
      ['Internet', 'Utilities', 0, false],
      ['Water', 'Utilities', 3000, true],
    ]);
  });
});
