import { countedState, project, type ProjectionState } from '@balance/core';
import { newId, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildActivity } from '../src/features/activity/build';
import { expenseList, groupDays } from '../src/features/expenses/list';
import { buildExportFile } from '../src/features/export';
import { buildExpensesCsv } from '../src/features/export/csv';
import { buildPrintModel } from '../src/features/export/print';
import { planNewGroup, prepareImport } from '../src/features/import';
import { buildBalanceView } from '../src/features/settlements/model';
import { summaryOf } from '../src/features/summary/view';
import { SAVED_LOGS, scaledLog, workOf } from './any-history';

/**
 * What a screen or a file is worked out from grows with the group and no faster. The work is
 * counted, not timed: a group with four times the history may take five times the work, and
 * something that reads the whole group for each of its rows takes sixteen.
 */

const TODAY = '2026-01-20';
const ALL = { from: null, to: null };
const TIMES = 4;
const MAX_GROWTH = 5;

interface Group {
  log: StoredEvent[];
  state: ProjectionState;
  me: string;
}

function groupOf(log: readonly StoredEvent[], times: number): Group {
  const events = scaledLog(log, times);
  const state = project(events);
  return { log: events, state, me: Object.keys(state.members)[0] ?? '' };
}

const READERS: Record<string, (group: Group) => unknown> = {
  Balances: ({ state, me }) => buildBalanceView(countedState(state, TODAY), me),
  Expenses: ({ state, me }) => {
    const { rowsFor } = expenseList(state, me, TODAY);
    return groupDays(rowsFor(''), rowsFor(''), TODAY);
  },
  'Expenses, searched': ({ state, me }) => expenseList(state, me, TODAY).rowsFor('dinner paid:ana'),
  Summary: ({ state }) => summaryOf(countedState(state, TODAY), ALL),
  Activity: ({ log, state, me }) =>
    buildActivity({
      groupId: state.groupId ?? '',
      events: log,
      outbox: [],
      meId: me,
      confirmed: state,
    }),
  'CSV file': ({ state }) => buildExpensesCsv(state, countedState(state, TODAY)),
  'Printed summary': ({ state }) => buildPrintModel(countedState(state, TODAY), ALL, TODAY),
  'Backup and restore': ({ log }) => {
    const file = buildExportFile({ confirmed: log, pending: [], now: new Date(TODAY) });
    const prepared = prepareImport(JSON.stringify(file), 'device-of-importer');
    if (!prepared.ok) throw new Error(prepared.code);
    return planNewGroup(prepared, newId());
  },
};

describe('work grows with the group and no faster', () => {
  it.each(Object.entries(READERS))('%s', (_, read) => {
    const growths = SAVED_LOGS.map((log) => {
      const small = groupOf(log, 15);
      const large = groupOf(log, 15 * TIMES);
      return workOf(() => read(large)) / workOf(() => read(small));
    });

    expect(Math.max(...growths)).toBeLessThanOrEqual(MAX_GROWTH);
  });
});
