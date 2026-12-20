import { describe, expect, it } from 'vitest';
import type { ProjectionState } from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import {
  body,
  expensePayload,
  flatGroup,
  rollbackBody,
  settlementPayload,
  uid,
  KIND,
} from './builders';

/** Base-currency balance: paid minus owed, plus settlements sent, minus received. */
function balances(state: ProjectionState): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string, v: number) => out.set(id, (out.get(id) ?? 0) + v);
  for (const e of Object.values(state.expenses)) {
    if (e.deleted) continue;
    e.data.payers.forEach((p) => add(p.member_id, p.base_amount));
    e.data.shares.forEach((s) => add(s.member_id, -s.base_amount));
  }
  for (const s of Object.values(state.settlements)) {
    if (s.deleted) continue;
    add(s.data.from_member_id, s.data.base_amount);
    add(s.data.to_member_id, -s.data.base_amount);
  }
  return out;
}

describe('worked example (03 Data model section 8)', () => {
  const { log, ana, ben } = flatGroup();
  const e1 = uid(KIND.entity, 1);
  const s1 = uid(KIND.entity, 2);
  const seq4 = log.add(
    e1,
    body(
      'expense.created',
      expensePayload(3001, ana, [
        [ana, 1501],
        [ben, 1500],
      ]),
    ),
    { author: ana },
  );
  const seq5 = log.add(
    e1,
    body(
      'expense.updated',
      expensePayload(4500, ana, [
        [ana, 2250],
        [ben, 2250],
      ]),
    ),
    { author: ben },
  );
  const seq6 = log.add(e1, rollbackBody('expense', seq4.id), { author: ana });
  log.add(s1, body('settlement.created', settlementPayload(ben, ana, 1000)), { author: ben });
  const state = log.state;

  it('stamps the versions from the table', () => {
    expect(log.events.map((e) => [e.seq, e.type, e.base_version, e.entity_version])).toEqual([
      [1, 'group.created', 0, 1],
      [2, 'member.added', 0, 1],
      [3, 'member.added', 0, 1],
      [4, 'expense.created', 0, 1],
      [5, 'expense.updated', 1, 2],
      [6, 'entity.rolled_back', 2, 3],
      [7, 'settlement.created', 0, 1],
    ]);
    expect([seq5.conflict, seq6.conflict]).toEqual([false, false]);
  });

  it('gives E1 version 3 with the seq 4 content', () => {
    const exp = state.expenses[e1];
    expect(exp?.version).toBe(3);
    expect(exp?.deleted).toBe(false);
    expect(exp?.data.amount).toBe(3001);
    expect(exp?.data.payers).toEqual([{ member_id: ana, amount: 3001, base_amount: 3001 }]);
    expect(exp?.data.shares.map((s) => [s.member_id, s.amount])).toEqual([
      [ana, 1501],
      [ben, 1500],
    ]);
  });

  it('gives S1 version 1, Ben to Ana 1000 EUR', () => {
    const s = state.settlements[s1];
    expect(s?.version).toBe(1);
    expect([
      s?.data.from_member_id,
      s?.data.to_member_id,
      s?.data.amount,
      s?.data.currency,
    ]).toEqual([ben, ana, 1000, 'EUR']);
  });

  it('gives balances Ana +500, Ben -500, sum 0', () => {
    const b = balances(state);
    expect(b.get(ana)).toBe(500);
    expect(b.get(ben)).toBe(-500);
    expect(validateStateInvariants(state)).toEqual([]);
    expect(state.lastSeq).toBe(7);
    expect(state.group?.data).toEqual({
      name: 'Flat 3',
      base_currency: 'EUR',
      time_zone: 'Europe/Berlin',
    });
  });
});
