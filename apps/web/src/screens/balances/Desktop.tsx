import { useMemo, type ReactNode } from 'react';
import { summarize } from '@balance/core';
import { Card } from '../../components/Card';
import { MemberAvatar } from '../../components/MemberAvatar';
import { formatAmount } from '../../features/currency/format';
import { rangeFor } from '../../features/summary';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { DayHeat } from '../summary/DayHeat';
import { ExpenseListRow } from '../expenses/ExpenseListRow';
import { listExpenseRows } from '../../features/expenses/view';
import { useNavigate } from '../../app/router';
import type { SummaryView } from '../../features/summary';
import type { GroupView } from './shared';
import '../../styles/summary.css';
import '../../styles/group-card.css';

/*
 * The side column of Balances on a wide window (board Desktop): the group card, then (in Home)
 * the transfers card, then this month by day. Loads only on wide windows.
 */

/** The side column: the group card, then `children` (the transfers card), then this month by day. */
export function DeskSide({ g, children }: { g: GroupView; children: ReactNode }) {
  return (
    <>
      <GroupCard g={g} />
      {children}
      <ByDay g={g} />
    </>
  );
}

/** Avatars, the group name, who is in it, and what it has spent (board Desktop, "The group"). */
function GroupCard({ g }: { g: GroupView }) {
  const s = t.summary.desk;
  const { state, view, group } = g;
  const tones = memberTones(state);
  const all = useMemo(() => summarize(state, rangeFor('all', g.today)), [state, g.today]);
  const people = view.rows.length;
  return (
    <Card id="balances-group" title={s.theGroup} className="group-card">
      <p className="group-card__avatars">
        {view.rows.map((row) => (
          <MemberAvatar key={row.memberId} name={row.name} index={tones.get(row.memberId) ?? 0} />
        ))}
      </p>
      <p className="group-card__name">{group.name}</p>
      <p className="group-card__people">{view.rows.map((row) => row.name).join(', ')}</p>
      <dl className="group-card__stats">
        <div>
          <dt>{s.spent}</dt>
          <dd>{formatAmount(all.total, view.currency)}</dd>
        </div>
        <div>
          <dt>{s.expenses(all.count)}</dt>
          <dd>{all.count}</dd>
        </div>
        <div>
          <dt>{s.members(people)}</dt>
          <dd>{people}</dd>
        </div>
      </dl>
    </Card>
  );
}

/** This month's spending as the Summary's day grid (board Desktop, "By day"). */
function ByDay({ g }: { g: GroupView }) {
  const range = useMemo(() => rangeFor('thisMonth', g.today), [g.today]);
  const month = useMemo(() => summarize(g.state, range), [g.state, range]);
  const navigate = useNavigate();
  const open = (view: SummaryView) => void navigate('/summaries', { state: { open: view } });
  if (month.count === 0) return null;
  return (
    <Card id="balances-by-day" title={t.summary.byDay} className="summary-card">
      <DayHeat
        byDay={month.byDay}
        range={range}
        currency={month.currency}
        today={g.today}
        onOpenDay={(date) => open({ kind: 'day', date })}
        onOpenWeek={(from, to) => open({ kind: 'week', from, to })}
      />
    </Card>
  );
}

/** Latest expenses in the Recently card (board Desktop). */
const RECENT_SHOWN = 3;

/** The latest expenses as rows of the Expenses list (board Desktop, "Recently"). */
export function Recently({ g }: { g: GroupView }) {
  const rows = useMemo(
    () => listExpenseRows(g.state, g.who.memberId).slice(0, RECENT_SHOWN),
    [g.state, g.who.memberId],
  );
  if (rows.length === 0) return null;
  return (
    <Card id="balances-recent" title={t.summary.desk.recently}>
      <ul className="balances__recent">
        {rows.map((row) => (
          <li key={row.id}>
            <ExpenseListRow row={row} today={g.today} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
