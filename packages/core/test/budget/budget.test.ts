import { DEFAULT_CATEGORIES, isUuidV7 } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  applyPending,
  budgetEntityId,
  budgetIdFor,
  budgetProgress,
  budgetReport,
  MAX_BUDGET_PERCENT,
  planRollback,
  resolveCategory,
  summarize,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import { body, clientEvent, expensePayload, GROUP_ID, KIND, uid } from '../projection/builders';
import { IDS, richGroup } from '../projection/fixture';

const FOOD = DEFAULT_CATEGORIES[0]?.entityId ?? '';

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('budget entity IDs', () => {
  it('are UUIDv7, stable, and differ by group and scope', () => {
    const group = budgetEntityId(GROUP_ID, null);
    expect(isUuidV7(group)).toBe(true);
    expect(budgetEntityId(GROUP_ID, null)).toBe(group);
    expect(budgetEntityId(GROUP_ID, FOOD)).not.toBe(group);
    expect(budgetEntityId(uid(KIND.group, 2), null)).not.toBe(group);
  });

  it('prefer the budget that the state already has for the scope', () => {
    const { log } = richGroup();
    const mapped = uid(KIND.entity, 777);
    log.add(mapped, body('budget.set', { category_id: null, amount: 100 }));
    expect(budgetIdFor(log.state, null)).toBe(mapped);
    expect(budgetIdFor(log.state, FOOD)).toBe(budgetEntityId(GROUP_ID, FOOD));
  });
});

describe('budget events (I22)', () => {
  it('two first sets of one scope from two devices: the later one wins with a conflict', () => {
    const { log } = richGroup();
    const id = budgetIdFor(log.state, null);
    log.add(id, body('budget.set', { category_id: null, amount: 50_000 }), { baseVersion: 0 });
    const second = log.add(id, body('budget.set', { category_id: null, amount: 60_000 }), {
      baseVersion: 0,
    });
    expect(second).toMatchObject({ entity_version: 2, conflict: true });
    expect(log.state.budgets[id]).toMatchObject({ data: { amount: 60_000 }, conflict: true });
    expect(log.state.conflicts.at(-1)?.entityId).toBe(id);
  });

  it('a set after a clear brings the budget back', () => {
    const { log } = richGroup();
    const id = budgetIdFor(log.state, FOOD);
    log.add(id, body('budget.set', { category_id: FOOD, amount: 1_000 }));
    log.add(id, body('budget.cleared'));
    log.add(id, body('budget.set', { category_id: FOOD, amount: 2_000 }));
    expect(log.state.budgets[id]).toMatchObject({ version: 3, cleared: false });
    expect(validateStateInvariants(log.state)).toEqual([]);
  });

  it('refuses a second budget of the same scope and a change of scope', () => {
    const { log } = richGroup();
    const id = budgetIdFor(log.state, null);
    log.add(id, body('budget.set', { category_id: null, amount: 100 }));
    const other = uid(KIND.entity, 778);
    expect(
      errorCode(() => log.add(other, body('budget.set', { category_id: null, amount: 100 }))),
    ).toBe('INVARIANT_VIOLATION');
    expect(
      errorCode(() => log.add(id, body('budget.set', { category_id: FOOD, amount: 100 }))),
    ).toBe('INVARIANT_VIOLATION');
  });

  it('refuses an unknown category, a clear of no budget, an ID of another entity, a batch', () => {
    const { log } = richGroup();
    const unknown = uid(KIND.entity, 4242);
    expect(
      errorCode(() =>
        log.add(
          budgetIdFor(log.state, unknown),
          body('budget.set', { category_id: unknown, amount: 1 }),
        ),
      ),
    ).toBe('UNKNOWN_REFERENCE');
    expect(errorCode(() => log.add(uid(KIND.entity, 779), body('budget.cleared')))).toBe(
      'UNKNOWN_ENTITY',
    );
    expect(
      errorCode(() => log.add(IDS.expense, body('budget.set', { category_id: null, amount: 1 }))),
    ).toBe('ENTITY_EXISTS');
    expect(
      errorCode(() =>
        log.add(
          budgetIdFor(log.state, null),
          body('budget.set', { category_id: null, amount: 1 }),
          {
            batchId: IDS.batch,
          },
        ),
      ),
    ).toBe('BATCH_INVALID');
  });

  it('accepts a budget of an archived custom category', () => {
    const { log } = richGroup();
    log.add(IDS.category, body('category.archived'));
    const id = budgetIdFor(log.state, IDS.category);
    log.add(id, body('budget.set', { category_id: IDS.category, amount: 300 }));
    expect(log.state.budgets[id]?.cleared).toBe(false);
  });

  it('rolls back to an earlier amount, and a pending set applies on top', () => {
    const { log } = richGroup();
    const id = budgetIdFor(log.state, null);
    const first = log.add(id, body('budget.set', { category_id: null, amount: 100 }));
    log.add(id, body('budget.set', { category_id: null, amount: 200 }));
    log.add(id, body('budget.cleared'));
    const plan = planRollback(log.state, first);
    expect(plan.preview.changes.map((c) => c.field).sort()).toEqual(['amount', 'cleared']);
    log.add(id, body('entity.rolled_back', plan.event.payload, 'budget'));
    expect(log.state.budgets[id]).toMatchObject({ data: { amount: 100 }, cleared: false });

    const pending = clientEvent(
      log.state,
      id,
      body('budget.set', { category_id: null, amount: 7 }),
    );
    const view = applyPending(log.state, [pending]);
    expect(view.failed).toEqual([]);
    expect(view.state.budgets[id]?.data.amount).toBe(7);
  });
});

describe('budget report', () => {
  it('compares with integer math and states over budget', () => {
    expect(budgetProgress(1_000, 250)).toEqual({
      amount: 1_000,
      spent: 250,
      remaining: 750,
      over: false,
      percent: 2_500,
    });
    expect(budgetProgress(1_000, 1_000).over).toBe(false);
    expect(budgetProgress(3, 1)).toMatchObject({ percent: 3_333 });
    expect(budgetProgress(1_000, 1_500)).toMatchObject({
      over: true,
      remaining: -500,
      percent: 15_000,
    });
    expect(budgetProgress(1_000, -40)).toMatchObject({ percent: 0, remaining: 1_040 });
    expect(budgetProgress(1, 9_999_999_999_999).percent).toBe(MAX_BUDGET_PERCENT);
  });

  it('reports the group and category budgets of one month, without cleared ones', () => {
    const { log, ana, ben } = richGroup();
    const pay = (amount: number, category: string, date: string) =>
      log.add(
        uid(KIND.entity, 900 + log.nextSeq),
        body(
          'expense.created',
          expensePayload(
            amount,
            ana,
            [
              [ana, amount / 2],
              [ben, amount / 2],
            ],
            {
              category_id: category,
              expense_date: date,
            },
          ),
        ),
      );
    pay(4_000, FOOD, '2026-03-02');
    pay(2_000, IDS.category, '2026-03-05');
    pay(6_000, FOOD, '2026-04-01');
    const set = (scope: string | null, amount: number) =>
      log.add(budgetIdFor(log.state, scope), body('budget.set', { category_id: scope, amount }));
    set(null, 5_000);
    set(FOOD, 3_000);
    set(IDS.category, 9_000);
    log.add(budgetIdFor(log.state, IDS.category), body('budget.cleared'));

    const march = summarize(everyExpense(log.state), { from: '2026-03-01', to: '2026-03-31' });
    const report = budgetReport(log.state, march);
    expect(report.group).toMatchObject({ amount: 5_000, spent: march.total, categoryId: null });
    expect(report.categories).toHaveLength(1);
    expect(report.categories[0]).toMatchObject({
      categoryId: FOOD,
      name: 'Food',
      spent: 4_000,
      over: true,
      remaining: -1_000,
    });
  });

  it('reads a category ID with the summary resolver, so a default ID is never a custom one', () => {
    const { log, ana, ben } = richGroup();
    log.add(
      uid(KIND.entity, 950),
      body(
        'expense.created',
        expensePayload(
          4_000,
          ana,
          [
            [ana, 2_000],
            [ben, 2_000],
          ],
          {
            category_id: FOOD,
            expense_date: '2026-03-02',
          },
        ),
      ),
    );
    log.add(budgetIdFor(log.state, FOOD), body('budget.set', { category_id: FOOD, amount: 3_000 }));
    // A record under a default ID that an old log may hold: the fold refuses it now (I25).
    const state = {
      ...log.state,
      categories: {
        ...log.state.categories,
        [FOOD]: {
          ...Object.values(log.state.categories)[0],
          id: FOOD,
          data: { name: 'Mine', icon: 'paw' },
        },
      },
    } as typeof log.state;
    expect(resolveCategory(state, FOOD)).toMatchObject({ categoryId: 'food', custom: false });
    const march = summarize(everyExpense(state), { from: '2026-03-01', to: '2026-03-31' });
    expect(march.byCategory.map((c) => c.categoryId)).toEqual(['food']);
    expect(budgetReport(state, march).categories[0]).toMatchObject({ name: 'Food', spent: 4_000 });
  });
});
