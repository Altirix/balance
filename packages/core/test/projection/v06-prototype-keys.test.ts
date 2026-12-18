import type { StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { applyEvent, ProjectionError, refundStatus, revisionsOf } from '../../src/index';
import { body, clientEvent, expensePayload, flatGroup, KIND, uid } from './builders';

/*
 * Record maps of the state are plain objects keyed by IDs from events. The schema allows only
 * UUIDs, but the fold must not read the object prototype as a record when an unchecked event
 * names `constructor` or `__proto__` (0.6 security review): before, an expense could be owed by
 * a member `constructor` that the group does not have.
 */

const PROTOTYPE_NAMES = ['constructor', 'toString', 'hasOwnProperty', '__proto__'] as const;
const EXPENSE_ID = uid(KIND.entity, 77);

/** A valid stored expense event with every `from` string replaced by `to`. */
function renamed(event: StoredEvent, from: string, to: string): StoredEvent {
  return JSON.parse(JSON.stringify(event).split(from).join(to)) as StoredEvent;
}

function expenseEvent() {
  const { log, ana, ben } = flatGroup();
  const payload = expensePayload(1000, ana, [
    [ana, 500],
    [ben, 500],
  ]);
  const event = log.stamp(clientEvent(log.state, EXPENSE_ID, body('expense.created', payload)));
  return { log, ben, event };
}

function errorCode(apply: () => unknown): string | null {
  try {
    apply();
    return null;
  } catch (error) {
    return error instanceof ProjectionError ? error.code : String(error);
  }
}

describe('IDs that name the object prototype (0.6)', () => {
  it.each(PROTOTYPE_NAMES)('refuses an expense shared with a member named %s', (name) => {
    const { log, ben, event } = expenseEvent();
    const hostile = renamed(event, ben, name);

    expect(errorCode(() => applyEvent(log.state, hostile))).toBe('UNKNOWN_REFERENCE');
  });

  it('refuses to create an entity under __proto__', () => {
    const { log, event } = expenseEvent();
    const hostile = renamed(event, EXPENSE_ID, '__proto__');

    expect(errorCode(() => applyEvent(log.state, hostile))).toBe('ENTITY_EXISTS');
  });

  it.each(['constructor', 'toString'])(
    'creates an entity whose ID is %s as its own key',
    (name) => {
      const { log, event } = expenseEvent();

      const state = applyEvent(log.state, renamed(event, EXPENSE_ID, name));

      expect(Object.hasOwn(state.expenses, name)).toBe(true);
      expect(revisionsOf(state, name)).toHaveLength(1);
    },
  );

  it.each(PROTOTYPE_NAMES)('reads no refund status or history for %s', (name) => {
    const { log } = expenseEvent();

    expect(refundStatus(log.state, name)).toBeNull();
    expect(revisionsOf(log.state, name)).toEqual([]);
  });
});
