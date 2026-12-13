import { useMemo, useState, type ReactNode } from 'react';
import { EXACT_MEMBER_LIMIT } from '@balance/core';
import { Link, useSearchParams } from 'react-router-dom';
import type { GroupRow } from '../../db/schema';
import { useGroupState } from '../../features/expenses/state';
import { todayOf, type ActionScope } from '../../features/settlements/actions';
import { formatAmount } from '../../features/settlements/money';
import { shareGroupLink } from '../../group/share';
import { buildBalanceView, type BalanceView } from '../../features/settlements/view';
import { useGroupSession } from '../../group/session';
import { assignPath } from '../../features/receipt-assign/constants';
import { openReceiptIds } from '../../features/receipt-assign/model';
import { LinkIcon, PlusIcon } from '../../components/icons';
import { ScreenBar } from '../../components/HeaderSlot';
import { t } from '../../i18n';
import { ChildLink } from '../../components/ChildLink';
import { PageHeader } from '../../components/PageHeader';
import { BalanceList } from './BalanceList';
import { PaymentDetail } from './PaymentDetail';
import { PaymentsAll, PaymentsSection } from './PaymentsSection';
import { HomeHero } from './HomeHero';
import { InviteCard, SettledCard } from './HomeCards';
import { YourTransfers } from './YourTransfers';
import '../../styles/balances.css';

/** Group home (Balances tab): my balance, everyone's balance, suggested transfers, payments. */
export function GroupHome() {
  const session = useGroupSession();
  // The guard already knows the session. While this hook reads it again, keep the heading.
  if (session.status !== 'ready') {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.screens.groupHome.title} />
      </section>
    );
  }
  return <HomeBody group={session.group} memberId={session.memberId} />;
}

function HomeBody({ group, memberId }: { group: GroupRow; memberId: string }) {
  const state = useGroupState(group.group_id);
  const view = useMemo(() => (state ? buildBalanceView(state, memberId) : null), [state, memberId]);
  const [shareNote, setShareNote] = useState<string | null>(null);
  // Payment views live in the query: `?payment=<id>` is one payment, `?payments=all` the list.
  const [params] = useSearchParams();
  const s = t.balances;

  async function share() {
    const result = await shareGroupLink(
      group.group_id,
      group.token,
      group.name,
      s.shareMessage(group.name),
    );
    setShareNote(result === 'copied' ? s.shareCopied : result === 'failed' ? s.shareFailed : null);
  }

  if (!state || !view) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.screens.groupHome.title} />
        <p role="status" className="field__hint">
          {s.loading}
        </p>
      </section>
    );
  }

  const scope: ActionScope = { state, groupId: group.group_id, memberId };
  const openReceipts = openReceiptIds(state);

  const paymentId = params.get('payment');
  if (paymentId !== null) {
    return (
      <PaymentDetail
        payment={view.payments.find((p) => p.record.id === paymentId)}
        currency={view.currency}
        today={todayOf(state)}
        scope={scope}
      />
    );
  }
  if (params.get('payments') === 'all') {
    return (
      <PaymentsAll
        payments={view.payments}
        currency={view.currency}
        today={todayOf(state)}
        backTo="/group"
      />
    );
  }
  const today = todayOf(state);
  return (
    <section aria-labelledby="screen-title" className="balances">
      <ScreenBar>
        <p className="app-brand">
          <span className="group-dot" aria-hidden="true" />
          <span className="app-brand__name">{group.name}</span>
        </p>
        <button
          type="button"
          className="icon-button icon-button--framed share-button"
          aria-label={s.shareGroupLink}
          onClick={() => void share()}
        >
          <LinkIcon />
        </button>
      </ScreenBar>
      <HomeHero view={view} since={groupSince(state, today)} today={today} />
      <p role="status" className="sr-only">
        {shareNote}
      </p>
      <div className="home-actions">
        <ChildLink className="button home-actions__add" to="/group/add">
          <PlusIcon className="home-actions__icon" />
          {s.addExpense}
        </ChildLink>
      </div>
      {openReceipts.length > 0 ? (
        <Link
          className="receipt-home-notice"
          to={openReceipts.length === 1 ? assignPath(openReceipts[0] ?? '') : '/expenses'}
        >
          {t.receipt.homeNotice(openReceipts.length)}
        </Link>
      ) : null}
      <Populated view={view} scope={scope} group={group} />
    </section>
  );
}

/** First join date of anyone in the group: the day it started. */
function groupSince(state: NonNullable<ReturnType<typeof useGroupState>>, today: string): string {
  let first = today;
  for (const m of Object.values(state.members)) {
    const join = m.data.periods[0]?.join_date;
    if (join !== undefined && join < first) first = join;
  }
  return first;
}

function Populated({
  view,
  scope,
  group,
}: {
  view: BalanceView;
  scope: ActionScope;
  group: GroupRow;
}) {
  const s = t.balances;
  const today = todayOf(scope.state);
  let card: ReactNode;
  if (!view.hasExpenses) card = <InviteCard groupId={group.group_id} token={group.token} />;
  else if (view.transfers.length === 0)
    card = <SettledCard last={view.payments[0]} currency={view.currency} today={today} />;
  else card = <YourTransfers view={view} memberId={scope.memberId} />;

  return (
    <>
      <section aria-labelledby="balances-title" className="balances__section">
        <h2 id="balances-title">{s.balancesTitle}</h2>
        <BalanceList rows={view.rows} currency={view.currency} fresh={!view.hasExpenses} />
      </section>
      {card}
      {view.method === 'greedy' && view.transfers.length > 0 ? (
        <p className="field__hint">{s.greedyNote(EXACT_MEMBER_LIMIT)}</p>
      ) : null}

      {view.latest ? (
        <p className="balances__latest">
          {s.latest(
            view.latest.title,
            formatAmount(view.latest.amount, view.currency),
            view.latest.morePayers > 0
              ? s.latestPayer(view.latest.payerName, view.latest.morePayers)
              : view.latest.payerName,
          )}
        </p>
      ) : null}

      <PaymentsSection payments={view.payments} currency={view.currency} today={today} />
    </>
  );
}
