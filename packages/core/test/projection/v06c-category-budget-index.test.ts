import fc from 'fast-check';
import type { StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { Draft } from '../../src/projection/draft';
import {
  hasSubcategories,
  ProjectionBuilder,
  ProjectionError,
  stampEvent,
  type BudgetRecord,
  type CategoryRecord,
  type ProjectionState,
} from '../../src/index';
import { body, clientEvent, flatGroup, KIND, uid, type Body } from './builders';
import { fcParams } from '../support/fc-config';

/*
 * Fable review S5: the sub-category check (I27) and the budget scope check (I22) read lookups that
 * the working state keeps in step with its records, instead of scanning every category or budget
 * for each event. The answers stay those of a scan, also across undone events.
 */

/** Builder that stamps and applies events as the server does, on one working state. */
function server(base: ProjectionState) {
  const builder = new ProjectionBuilder(base);
  let n = 0;
  const add = (entityId: string, b: Body): StoredEvent => {
    n += 1;
    const event = clientEvent(builder.state, entityId, b, { id: uid(KIND.event, 500_000 + n) });
    const stored = stampEvent(builder.state, event, {
      seq: builder.state.lastSeq + 1,
      serverTs: '2026-01-02T00:00:00.000Z',
    });
    builder.apply(stored);
    return stored;
  };
  return { builder, add };
}

const categoryId = (n: number) => uid(KIND.entity, 700_000 + n);
const budgetId = (n: number) => uid(KIND.entity, 800_000 + n);

/** The error that `run` throws. */
function refusal(run: () => unknown): ProjectionError {
  try {
    run();
  } catch (error) {
    if (error instanceof ProjectionError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

function scanLive(state: ProjectionState): number {
  return Object.values(state.categories).filter((c) => !c.archived).length;
}

function scanBudget(state: ProjectionState, scope: string | null): string | undefined {
  return Object.values(state.budgets).find((b) => b.data.category_id === scope)?.id;
}

describe('category and budget lookups of a fold (Fable review S5)', () => {
  it('refuses as before: a parent that has children, and a second budget of a scope', () => {
    const { log } = flatGroup();
    const { builder, add } = server(log.state);
    add(categoryId(1), body('category.created', { name: 'Pets', icon: 'tag' }));
    add(
      categoryId(2),
      body('category.created', { name: 'Vet', icon: 'tag', parent_id: categoryId(1) }),
    );
    add(categoryId(3), body('category.created', { name: 'Home', icon: 'tag' }));
    // Pets has a child, so it cannot become a sub-category of Home (I27).
    const moved = { name: 'Pets', icon: 'tag', parent_id: categoryId(3) };
    const childError = refusal(() => add(categoryId(1), body('category.updated', moved)));
    expect(childError.code).toBe('INVARIANT_VIOLATION');
    expect(childError.message).toContain('has-children');
    // Once Vet moves to Home, Pets has no child and may move.
    add(
      categoryId(2),
      body('category.updated', { name: 'Vet', icon: 'tag', parent_id: categoryId(3) }),
    );
    expect(builder.state.hasSubcategories(categoryId(1))).toBe(false);
    expect(builder.state.hasSubcategories(categoryId(3))).toBe(true);

    add(budgetId(1), body('budget.set', { category_id: categoryId(3), amount: 100 }));
    add(budgetId(1), body('budget.cleared'));
    // A cleared budget still holds its scope.
    const second = { category_id: categoryId(3), amount: 200 };
    const scopeError = refusal(() => add(budgetId(2), body('budget.set', second)));
    expect(scopeError.code).toBe('INVARIANT_VIOLATION');
    expect(scopeError.message).toContain(`budget ${budgetId(1)} has this scope`);
    expect(builder.state.liveCategoryCount()).toBe(3);
  });

  it('reads each category and budget once per fold, not once per event', () => {
    const { log } = flatGroup();
    const { builder, add } = server(log.state);
    const n = 1_000;
    for (let i = 0; i < n; i++) {
      add(categoryId(i), body('category.created', { name: `C${i}`, icon: 'tag' }));
      if (i < n / 2) {
        add(budgetId(i), body('budget.set', { category_id: categoryId(i), amount: 100 }));
      }
    }
    // The same state, with each record counting the reads of its data.
    let reads = 0;
    const counted = <R extends { data: unknown }>(map: Readonly<Record<string, R>>) => {
      const out: Record<string, R> = {};
      for (const [id, record] of Object.entries(map)) {
        const { data, ...rest } = record;
        out[id] = Object.defineProperty({ ...rest }, 'data', {
          enumerable: true,
          get: () => {
            reads += 1;
            return data;
          },
        }) as R;
      }
      return out;
    };
    const base = builder.finish();
    const state: ProjectionState = {
      ...base,
      categories: counted<CategoryRecord>(base.categories),
      budgets: counted<BudgetRecord>(base.budgets),
    };

    const k = n / 2;
    const next = server(state);
    for (let i = 0; i < k; i++) {
      // A sub-category of a category of the base state, and a budget of a scope with none yet.
      const sub = { name: `S${i}`, icon: 'tag', parent_id: categoryId(i) };
      next.add(categoryId(n + i), body('category.created', sub));
      next.add(
        budgetId(n + i),
        body('budget.set', { category_id: categoryId(n / 2 + i), amount: 1 }),
      );
    }
    // One read of every record to build the lookups, and a few for each event. A scan for each
    // event would read about k * 1.5n = 750 000 times.
    expect(reads).toBeLessThan(n + n / 2 + 4 * 2 * k);
    expect(next.builder.state.liveCategoryCount()).toBe(n + k);
    expect(next.builder.state.hasSubcategories(categoryId(0))).toBe(true);
    expect(next.builder.state.hasSubcategories(categoryId(k))).toBe(false);
  });

  it('gives the answers of a scan after any mix of writes, reads and undone events', () => {
    type Op =
      | { kind: 'category'; id: number; parent: number | null; archived: boolean }
      | { kind: 'budget'; id: number; scope: number | null }
      | { kind: 'read' }
      | { kind: 'begin' }
      | { kind: 'rollback' }
      | { kind: 'commit' };
    const small = fc.integer({ min: 0, max: 5 });
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant('category' as const),
        id: small,
        parent: fc.option(small, { nil: null }),
        archived: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant('budget' as const),
        id: small,
        scope: fc.option(small, { nil: null }),
      }),
      fc.constant({ kind: 'read' as const }),
      fc.constant({ kind: 'begin' as const }),
      fc.constant({ kind: 'rollback' as const }),
      fc.constant({ kind: 'commit' as const }),
    );
    const meta = (id: string, n: number) => ({
      id,
      version: 1,
      lastSeq: n,
      lastEventId: uid(KIND.event, n),
      conflict: false,
      batchId: null,
    });

    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        const draft = new Draft(flatGroup().log.state);
        let open = false;
        const agree = () => {
          for (let i = 0; i <= 5; i++) {
            expect(draft.hasSubcategories(categoryId(i))).toBe(
              hasSubcategories(draft, categoryId(i)),
            );
            expect(draft.budgetWithScope(categoryId(i))).toBe(scanBudget(draft, categoryId(i)));
          }
          expect(draft.budgetWithScope(null)).toBe(scanBudget(draft, null));
          expect(draft.liveCategoryCount()).toBe(scanLive(draft));
        };
        ops.forEach((o, n) => {
          if (o.kind === 'category') {
            const data =
              o.parent === null
                ? { name: 'C', icon: 'tag' }
                : { name: 'C', icon: 'tag', parent_id: categoryId(o.parent) };
            const record = { ...meta(categoryId(o.id), n), data, archived: o.archived };
            draft.put('category', record as CategoryRecord, 'category.updated');
          } else if (o.kind === 'budget') {
            const scope = o.scope === null ? null : categoryId(o.scope);
            const id = budgetId(o.id);
            // One budget for each scope, whose scope never changes (I22), as the fold keeps it.
            const known = draft.budgets[id];
            if (known === undefined && scanBudget(draft, scope) !== undefined) return;
            const data = {
              category_id: known === undefined ? scope : known.data.category_id,
              amount: 1,
            };
            const record = { ...meta(id, n), data, cleared: false };
            draft.put('budget', record as BudgetRecord, 'budget.set');
          } else if (o.kind === 'read') {
            agree();
          } else if (o.kind === 'begin' && !open) {
            draft.begin();
            open = true;
          } else if (o.kind === 'rollback' && open) {
            draft.rollback();
            open = false;
          } else if (o.kind === 'commit' && open) {
            draft.commit();
            open = false;
          }
        });
        if (open) draft.rollback();
        agree();
      }),
      fcParams(),
    );
  });
});
