import { useMemo, useState } from 'react';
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
import { CheckCircleIcon } from '../../components/icons';
import { t } from '../../i18n';
import { BalanceList } from './BalanceList';
import { SMALL_GROUP } from './collapse';
import { PaymentDetail } from './PaymentDetail';
import { PaymentsAll, PaymentsSection } from './PaymentsSection';
import { TransferList } from './TransferList';
import '../../styles/balances.css';

/** Group home (Balances tab): my balance, everyone's balance, suggested transfers, payments. */
export function GroupHome() {
  const session = useGroupSession();
  // The guard already knows the session. While this hook reads it again, keep the heading.
  if (session.status !== 'ready') {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{t.screens.groupHome.title}</h1>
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
        <h1 id="screen-title">{t.screens.groupHome.title}</h1>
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
  return (
    <section aria-labelledby="screen-title" className="balances">
      <header className="balances__top">
        <div className="balances__top-text">
          <p className="balances__group">{group.name}</p>
          <h1 id="screen-title" className="balances__title">
            {t.screens.groupHome.title}
          </h1>
          {view.hasExpenses ? <MyBalance view={view} /> : null}
        </div>
        <button
          type="button"
          className="button button--secondary balances__share"
          onClick={() => void share()}
        >
          {s.shareLink}
        </button>
      </header>
      <p role="status" className="field__hint balances__note">
        {shareNote}
      </p>
      {view.hasExpenses ? (
        <Link className="button button--block" to="/group/add">
          <span aria-hidden="true">+</span>&nbsp;{s.addExpense}
        </Link>
      ) : null}
      {openReceipts.length > 0 ? (
        <Link
          className="receipt-home-notice"
          to={openReceipts.length === 1 ? assignPath(openReceipts[0] ?? '') : '/expenses'}
        >
          {t.receipt.homeNotice(openReceipts.length)}
        </Link>
      ) : null}

      {view.hasExpenses ? (
        <Populated view={view} scope={scope} />
      ) : (
        <div className="empty-state">
          <p className="empty-state__title">{s.emptyTitle}</p>
          <Link className="button" to="/group/add">
            {s.emptyAction}
          </Link>
        </div>
      )}
    </section>
  );
}

function MyBalance({ view }: { view: BalanceView }) {
  const s = t.balances;
  const me = view.me;
  if (!me) return null;
  const label =
    me.direction === 'owed' ? s.youAreOwed : me.direction === 'owes' ? s.youOwe : s.youAreSettled;
  return (
    <div className="my-balance" data-direction={me.direction}>
      <p className="eyebrow">{s.yourBalance}</p>
      <p className="my-balance__line">
        <span className="my-balance__status">{label}</span>{' '}
        {me.direction === 'settled' ? null : (
          <strong className="my-balance__amount">
            {formatAmount(Math.abs(me.amount), view.currency)}
          </strong>
        )}
      </p>
    </div>
  );
}

function Populated({ view, scope }: { view: BalanceView; scope: ActionScope }) {
  const s = t.balances;
  const today = todayOf(scope.state);
  // A big group puts the member's own transfers before the balances of everyone.
  const big = view.rows.length > SMALL_GROUP;
  const mine = view.transfers.filter((x) => x.from === scope.memberId || x.to === scope.memberId);
  const settled = view.transfers.length === 0;

  const balances = (
    <section aria-labelledby="balances-title" className="balances__section">
      <h2 id="balances-title">{s.balancesIn(view.currency)}</h2>
      <BalanceList rows={view.rows} currency={view.currency} />
    </section>
  );

  const transfers = settled ? (
    <section aria-label={s.settledTitle} className="balances__section">
      <div className="settled-state" role="status">
        <CheckCircleIcon className="settled-state__icon" />
        <div>
          <p className="settled-state__title">{s.settledTitle}</p>
          <p className="field__hint">{s.settledBody}</p>
        </div>
      </div>
    </section>
  ) : (
    <section aria-labelledby="transfers-title" className="balances__section">
      <h2 id="transfers-title">{s.transfersTitle(view.transfers.length)}</h2>
      <TransferList
        transfers={view.transfers}
        currency={view.currency}
        nameOf={view.nameOf}
        canPay={(x) =>
          x.from === scope.memberId &&
          (scope.state.members[x.to]?.data.payment_handles.length ?? 0) > 0
        }
        {...(big ? { visible: mine.length > 0 ? mine.length : 3 } : {})}
      />
      {view.method === 'greedy' ? (
        <p className="field__hint">{s.greedyNote(EXACT_MEMBER_LIMIT)}</p>
      ) : null}
      <Link className="button button--secondary button--block" to="/group/settle">
        {s.settleUp}
      </Link>
    </section>
  );

  return (
    <>
      {big ? transfers : balances}
      {big ? balances : transfers}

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
