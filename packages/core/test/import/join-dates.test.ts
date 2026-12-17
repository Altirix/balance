import { describe, expect, it } from 'vitest';
import { ClientEvent, type MemberPeriod } from '@balance/schema';
import {
  inactiveMembersIn,
  joinDateFixes,
  parseSplitwiseCsv,
  planSplitwiseImport,
  type ExistingMember,
  type ImportPlan,
  type ProjectionState,
  type SplitwiseFile,
} from '../../src/index';
import { AUTHOR_ID, columnIds, options, startGroup, TestLog } from './helpers';
import { parseSettleUp, readySettleUpPlan } from './settleup-helpers';

/**
 * Imported history and join dates: nobody should show as "not active" on a row of their own
 * history. New members join on their first use; existing members that history names earlier
 * get their first join date moved back by a separate fix after the import.
 */

/** Ana pays from the start, Ben first shows up in March, Cleo only in a June payment. */
const HISTORY = [
  'Date,Description,Category,Cost,Currency,Ana,Ben,Cleo',
  '2024-01-10,Shop,General,20.00,GBP,10.00,0.00,-10.00',
  '2024-03-05,Pizza,General,30.00,GBP,20.00,-10.00,-10.00',
  '2024-06-20,Cleo paid Ana,Payment,10.00,GBP,-10.00,0.00,10.00',
  '',
  '2024-06-30,Total balance, , ,GBP,20.00,-10.00,-10.00',
].join('\n');

/** Cleo is named first by a payment. */
const PAYMENT_FIRST = [
  'Date,Description,Category,Cost,Currency,Ana,Ben,Cleo',
  '2024-01-10,Shop,General,20.00,GBP,10.00,-10.00,0.00',
  '2024-06-20,Cleo paid Ana,Payment,10.00,GBP,-10.00,0.00,10.00',
  '',
  '2024-06-30,Total balance, , ,GBP,0.00,-10.00,10.00',
].join('\n');

function parsed(csv: string): SplitwiseFile {
  const result = parseSplitwiseCsv(csv);
  if (!result.ok) throw new Error(result.error.code);
  return result.file;
}

function ready(plan: ImportPlan): ImportPlan {
  if (!plan.ready) throw new Error(`plan not ready: ${JSON.stringify(plan.blockers)}`);
  return plan;
}

/** Join date of each member that the plan creates, by column. */
function joinDatesOf(plan: ImportPlan): Map<string, string> {
  const dates = new Map<string, string>();
  for (const e of plan.events) {
    if (e.type === 'member.added') dates.set(e.entity_id, e.payload.periods[0]?.join_date ?? '');
  }
  return dates;
}

/** Every expense of the state that names a member who is not active on its date. */
function inactiveRows(state: ProjectionState): string[][] {
  return Object.values(state.expenses)
    .map((e) => inactiveMembersIn(state, e.data))
    .filter((ids) => ids.length > 0);
}

describe('new members from an import join on their first use', () => {
  it('joins each new member on the first row that names them', () => {
    const file = parsed(HISTORY);
    const plan = ready(planSplitwiseImport(file, options(file)));
    const [ana, ben, cleo] = columnIds(plan);
    const joins = joinDatesOf(plan);

    expect(joins.get(ana as string)).toBe('2024-01-10');
    expect(joins.get(ben as string)).toBe('2024-03-05');
    expect(joins.get(cleo as string)).toBe('2024-01-10');
  });

  it('counts a payment as a use when it is the first row that names someone', () => {
    const file = parsed(PAYMENT_FIRST);
    const plan = ready(planSplitwiseImport(file, options(file)));
    const cleo = columnIds(plan)[2] as string;

    expect(joinDatesOf(plan).get(cleo)).toBe('2024-06-20');
  });

  it('leaves no imported row showing a member as not active', () => {
    const file = parsed(HISTORY);
    const plan = ready(planSplitwiseImport(file, options(file)));
    const { log } = startGroup();

    log.push(plan.events);

    expect(inactiveRows(log.state)).toEqual([]);
  });
});

describe('a Settle Up import joins new members the same way', () => {
  it('joins Cleo on the transfer that first names her, not on the first row of the file', () => {
    const file = parseSettleUp(
      [
        'Who paid,Amount,Currency,For whom,Split amounts,Purpose,Category,Date & time,Type',
        'Ana,20.00,GBP,Ana;Ben,,Shop,,2024-01-10 12:00:00,expense',
        'Cleo,5.00,GBP,Ana,5.00,Cleo pays Ana,,2024-05-02 12:00:00,transfer',
      ].join('\n'),
    );
    const plan = readySettleUpPlan(file);
    const ids = new Map(plan.members.map((m) => [m.sourceName, m.memberId as string]));
    const joins = joinDatesOf(plan);

    expect(joins.get(ids.get('Ana') as string)).toBe('2024-01-10');
    expect(joins.get(ids.get('Cleo') as string)).toBe('2024-05-02');
  });
});

describe('existing members that imported history names earlier (joinDateFixes)', () => {
  const ben: ExistingMember = { id: '0190a000-0000-7000-8000-00000000b001', name: 'Ben' };

  /** Imports HISTORY with Ana mapped to the importer and Ben to an existing member. */
  function importOntoExisting() {
    const { log, existing } = startGroup('GBP', [ben]);
    const file = parsed(HISTORY);
    const mapping = [
      { kind: 'existing' as const, memberId: AUTHOR_ID },
      { kind: 'existing' as const, memberId: ben.id },
      { kind: 'new' as const, name: 'Cleo' },
    ];
    const plan = ready(
      planSplitwiseImport(file, options(file, { existingMembers: existing, mapping })),
    );
    log.push(plan.events);
    return { log, plan };
  }

  it('moves the first join date of each mapped member back to their first imported row', () => {
    const { log, plan } = importOntoExisting();

    const fixes = joinDateFixes(log.state, plan.batchId);

    expect(fixes.map((f) => [f.memberId, f.from, f.to])).toEqual(
      [
        [AUTHOR_ID, '2025-01-01', '2024-01-10'],
        [ben.id, '2025-01-01', '2024-03-05'],
      ].sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1)),
    );
  });

  it('clears every "not active" row once the fixes are applied', () => {
    const { log, plan } = importOntoExisting();
    expect(inactiveRows(log.state)).not.toEqual([]);

    applyFixes(log, joinDateFixes(log.state, plan.batchId));

    expect(inactiveRows(log.state)).toEqual([]);
    expect(joinDateFixes(log.state, plan.batchId)).toEqual([]);
  });

  it('keeps later periods: a member who left and came back keeps the gap', () => {
    const { log } = startGroup('GBP', [ben]);
    const periods = [
      { join_date: '2025-01-01', leave_date: '2025-03-31' },
      { join_date: '2025-09-01', leave_date: null },
    ];
    applyFixes(log, [{ memberId: ben.id, from: '', to: '', periods }]);
    const file = parsed(HISTORY);
    const mapping = [
      { kind: 'existing' as const, memberId: AUTHOR_ID },
      { kind: 'existing' as const, memberId: ben.id },
      { kind: 'new' as const, name: 'Cleo' },
    ];
    const existing = [{ id: AUTHOR_ID, name: 'Importer' }, ben];
    const plan = ready(
      planSplitwiseImport(file, options(file, { existingMembers: existing, mapping })),
    );
    log.push(plan.events);

    const fix = joinDateFixes(log.state, plan.batchId).find((f) => f.memberId === ben.id);

    expect(fix?.periods).toEqual([
      { join_date: '2024-03-05', leave_date: '2025-03-31' },
      { join_date: '2025-09-01', leave_date: null },
    ]);
  });

  it('only reads the given batch: older rows of the group are left as they are', () => {
    const { log } = importOntoExisting();

    expect(joinDateFixes(log.state, 'not-a-batch')).toEqual([]);
  });
});

let eventN = 0;

/** Pushes one `member.period_changed` for each fix, like the app does after an import. */
function applyFixes(
  log: TestLog,
  fixes: readonly { memberId: string; periods: readonly MemberPeriod[] }[],
): void {
  for (const fix of fixes) {
    eventN += 1;
    const member = log.state.members[fix.memberId];
    log.push([
      ClientEvent.parse({
        id: `0190d000-0000-7000-8000-${eventN.toString(16).padStart(12, '0')}`,
        group_id: log.state.group?.id,
        entity_id: fix.memberId,
        base_version: member?.version,
        author_kind: 'member',
        author_member_id: AUTHOR_ID,
        device_id: 'importDevice01',
        batch_id: null,
        client_ts: '2026-12-05T10:00:00.000Z',
        schema_version: 1,
        type: 'member.period_changed',
        entity_type: 'member',
        payload: { periods: fix.periods },
      }),
    ]);
  }
}
