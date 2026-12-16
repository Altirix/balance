import { formatSigned } from '../../features/settlements/money';
import type { BalanceView } from '../../features/settlements/view';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

/** "since 2 Jun", "since 2024" for another year, or "today" for a group started today. */
function sinceText(since: string, today: string): string {
  const s = t.balances;
  if (since === today) return t.common.todayText;
  if (since.slice(0, 4) !== today.slice(0, 4)) return s.metaSince(since.slice(0, 4));
  return s.metaSince(formatShortDate(since, today));
}

interface HomeHeroProps {
  view: BalanceView;
  /** First join date in the group, `YYYY-MM-DD`. */
  since: string;
  today: string;
}

/**
 * The top of Balances (boards Main, BalancesOwed, BalancesSquare, Settled, NewGroup): people,
 * currency and age of the group; "Hi, <name>"; where the member stands, and their balance.
 */
export function HomeHero({ view, since, today }: HomeHeroProps) {
  const s = t.balances;
  const me = view.me;
  const everyoneSquare = view.transfers.length === 0;
  let line: string;
  if (!view.hasExpenses) line = s.heroEmpty;
  else if (me?.direction === 'owes') line = s.heroOwes;
  else if (me?.direction === 'owed') line = s.heroOwed;
  else line = everyoneSquare ? s.heroAllSquare : s.heroSquare;
  return (
    <div className="home-hero" data-direction={me?.direction ?? 'settled'}>
      <p className="home-hero__meta">
        {s.meta(view.rows.length, view.currency, sinceText(since, today))}
      </p>
      <h1 id="screen-title" className="home-hero__title">
        {s.greeting}
        <em>{me?.name ?? ''}</em>
      </h1>
      <p className="home-hero__line">{line}</p>
      {view.hasExpenses ? (
        <p className="home-hero__amount">{formatSigned(me?.amount ?? 0, view.currency)}</p>
      ) : null}
    </div>
  );
}
