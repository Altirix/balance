import { describe, expect, it } from 'vitest';
import { Draft } from '../../src/projection/draft';
import type { AppliedEvent, ConflictNotice, ExpenseRecord } from '../../src/index';
import { KIND, uid } from './builders';
import { IDS, richGroup } from './fixture';

/** Every part of a draft that a write can change, as plain data. */
function snapshot(d: Draft) {
  return structuredClone({
    lastSeq: d.lastSeq,
    expenses: d.expenses,
    history: d.history,
    stagedBatches: d.stagedBatches,
    conflicts: d.conflicts,
    pendingEventIds: d.pendingEventIds,
    occurrences: d.occurrences,
  });
}

function notice(n: number): ConflictNotice {
  return {
    eventId: uid(KIND.event, n),
    seq: n,
    entityType: 'expense',
    entityId: IDS.expense,
    version: n,
  };
}

/** Staged events are only stored, never read, so any object stands in for one. */
const staged = (n: number) => ({ id: uid(KIND.event, n) }) as unknown as AppliedEvent;

describe('Draft journal', () => {
  it('rollback undoes every write since begin, also on lists the draft already owns', () => {
    const { log } = richGroup();
    const draft = new Draft(log.state);
    const expense = log.state.expenses[IDS.expense] as ExpenseRecord;
    const batch = uid(KIND.batch, 1);
    // Writes before begin, so the maps and lists below are owned when the journal starts.
    draft.put('expense', { ...expense, version: 2 }, 'expense.updated');
    draft.addConflict(notice(1));
    draft.stage(batch, staged(1));
    draft.addPending('p1');
    draft.claimOccurrence('bill|2026-01-01', IDS.expense);
    const before = snapshot(draft);

    draft.begin();
    draft.put('expense', { ...expense, version: 3 }, 'expense.updated');
    draft.put('expense', { ...expense, id: uid(KIND.entity, 900) }, 'expense.created');
    draft.addConflict(notice(2));
    draft.stage(batch, staged(2));
    draft.stage(uid(KIND.batch, 2), staged(3));
    draft.unstage(batch);
    draft.addPending('p2');
    draft.claimOccurrence('bill|2026-02-01', IDS.expense);
    draft.setLastSeq(999);
    draft.rollback();

    expect(snapshot(draft)).toEqual(before);
  });

  it('never changes a finished state with later writes', () => {
    const { log } = richGroup();
    const draft = new Draft(log.state);
    const expense = log.state.expenses[IDS.expense] as ExpenseRecord;
    draft.put('expense', { ...expense, version: 2 }, 'expense.updated');
    draft.addConflict(notice(1));
    draft.addPending('p1');
    const finished = draft.finish();
    const copy = structuredClone(finished);

    draft.put('expense', { ...expense, version: 3 }, 'expense.updated');
    draft.addConflict(notice(2));
    draft.addPending('p2');

    expect(finished).toEqual(copy);
    expect(draft.history[IDS.expense]).toHaveLength(
      (finished.history[IDS.expense]?.length ?? 0) + 1,
    );
  });
});
