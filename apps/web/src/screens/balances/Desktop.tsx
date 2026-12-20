import type { ReactNode } from 'react';
import { useNavigate } from '../../app/router';
import { Card } from '../../components/Card';
import { MemberAvatar } from '../../components/MemberAvatar';
import { formatAmount } from '../../components/money';
import type { GroupView } from '../../features/settlements/group-view';
import { rangeFor, summaryOf, type SummaryView } from '../../features/summary';
import { t } from '../../i18n';
import { DayHeat } from '../summary/DayHeat';
import '../../styles/summary.css';
import '../../styles/group-card.css';

/**
 * The side column of Balances on a wide window (board Desktop): the group card with its
 * avatars, people and spending, then `children` (the transfers card), then this month by day.
 */
export function DeskSide({ g, children }: { g: GroupView; children: ReactNode }) {
  const s = t.summary.desk;
  const navigate = useNavigate();
  const { state, view, group, tones } = g;
  const all = summaryOf(state, rangeFor('all', g.today));
  const people = view.rows.length;
  const range = rangeFor('thisMonth', g.today);
  const month = summaryOf(state, range);
  const open = (next: SummaryView) => {
    navigate('/summaries', { state: { open: next } }).catch(() => undefined);
  };
  const stats: [string, ReactNode][] = [
    [s.spent, formatAmount(all.total, view.currency)],
    [s.expenses(all.count), all.count],
    [s.members(people), people],
  ];
  return (
    <>
      <Card id="balances-group" title={s.theGroup} className="group-card">
        <p className="group-card__avatars">
          {view.rows.map((row) => (
            <MemberAvatar
              key={row.memberId}
              name={row.name}
              index={tones.get(row.memberId) ?? 0}
              size="group"
            />
          ))}
        </p>
        <p className="group-card__name">{group.name}</p>
        <p className="group-card__people">{view.rows.map((row) => row.name).join(', ')}</p>
        <dl className="group-card__stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      {children}
      {month.count === 0 ? null : (
        <Card id="balances-by-day" title={t.summary.byDay} className="split-card--even">
          <DayHeat
            byDay={month.byDay}
            range={range}
            currency={month.currency}
            today={g.today}
            onOpenDay={(date) => open({ kind: 'day', date })}
            onOpenWeek={(from, to) => open({ kind: 'week', from, to })}
          />
        </Card>
      )}
    </>
  );
}
