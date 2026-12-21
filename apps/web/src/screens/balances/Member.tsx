import { Suspense, useRef, type ComponentProps } from 'react';
import type { Transfer } from '@balance/core';
import { partOnUse } from '../../app/lazy';
import { Link, useLocation, useParams } from '../../app/router';
import { AmountHero, Money } from '../../components/AmountHero';
import { Card, List } from '../../components/Card';
import { categoryVisual } from '../../components/category-visual';
import { CategoryTile } from '../../components/CategoryTile';
import { BellIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { formatAmount, formatSigned } from '../../components/money';
import { OtherTransfer, RoundGo, TransferCard, TransferRow } from '../../components/TransferCard';
import { originState } from '../../app/up';
import type { GroupView } from '../../features/settlements/group-view';
import { directionOf, sharedExpenses } from '../../features/settlements/model';
import { usePushAvailable } from '../../features/instance';
import { useIsDemoGroup } from '../../features/demo';
import { formatShortDate } from '../../group/format';
import { loadLazyCopy, t } from '../../i18n';
import { createStore, useOwned } from '../../state/store';
import type { RemindSheet as RemindSheetPart } from '../push/RemindSheet';
import { useRecord } from '../RecordPage';
import { myTransfer, settlePath } from './shared';
import '../../styles/reach-row.css';
import '../../styles/expenses.css';
import '../../styles/balances.css';

const m = t.member;
const RemindSheet = partOnUse<ComponentProps<typeof RemindSheetPart>>(() =>
  loadLazyCopy()
    .then(() => import('../push/RemindSheet'))
    .then((part) => ({ default: part.RemindSheet })),
);
const BALANCES_GONE = {
  body: m.notFound,
  back: { to: '/group', label: t.common.backToBalances },
};
const LOADING = (
  <section aria-labelledby="screen-title">
    <PageHeader title={t.common.balances} backTo="/group" backLabel={t.common.backToBalances} />
  </section>
);

/**
 * One member, opened from a balance row (D46): their balance, the transfers that involve them
 * (Pay when I owe them and they saved payment details), and the expenses that moved money
 * between us.
 */
export function MemberBalance() {
  const { memberId: otherId = '' } = useParams();
  const found = useRecord((g) => g.state.members[otherId], BALANCES_GONE, LOADING);
  if (found.page !== undefined) return found.page;
  const { g, record: member } = found;
  const { view } = g;
  const isMe = otherId === g.who.memberId;
  const amount = view.balances.get(otherId) ?? 0;
  const direction = directionOf(amount);
  const since = member.data.periods[0]?.join_date;
  const stateText = {
    owed: isMe ? m.youAreOwed : m.isOwed,
    owes: isMe ? m.youOwe : m.owes,
    settled: isMe ? m.youAreSettled : m.settled,
  }[direction];
  const transfers = view.transfers.filter((x) => x.from === otherId || x.to === otherId);
  return (
    <section aria-labelledby="screen-title" className="balances member-balance">
      <PageHeader
        title={t.common.member}
        plainTitle
        backTo="/group"
        backLabel={t.common.backToBalances}
      />
      <div className="member-balance__head">
        <MemberAvatar name={member.data.name} index={g.tones.get(otherId) ?? 0} size="head" />
        <AmountHero
          label={member.data.name}
          labelKind={{ title: 'screen-title', big: true }}
          tone={direction}
          sub={
            since === undefined
              ? stateText
              : `${m.since(formatShortDate(since, g.today))} · ${stateText}`
          }
        >
          <Money text={formatSigned(amount, view.currency)} />
        </AmountHero>
      </div>
      {isMe ? (
        <MyTransfers g={g} transfers={transfers} />
      ) : (
        <>
          <MemberTransfers g={g} otherId={otherId} transfers={transfers} />
          <Remind
            g={g}
            debt={transfers.find((x) => x.from === otherId && x.to === g.who.memberId)}
          />
          <Shared g={g} otherId={otherId} />
        </>
      )}
    </section>
  );
}

/**
 * My own transfers on my member screen (D47), in the transfer card of Balances: one row each,
 * "You → Ben" with a round button, opening Settle up. None: the card's muted line.
 */
function MyTransfers({ g, transfers }: { g: GroupView; transfers: Transfer[] }) {
  const { view } = g;
  if (transfers.length === 0) {
    return (
      <Card id="member-transfers" title={m.transfersTitle}>
        <p className="empty-line">{m.noTransfers}</p>
      </Card>
    );
  }
  return (
    <TransferCard label={m.transfersTitle} title={m.transfersTitle} className="member-transfers">
      {transfers.map((x) => (
        <TransferRow
          key={`${x.from}:${x.to}`}
          {...myTransfer(x, view, g.who.memberId)}
          to={settlePath(x)}
        />
      ))}
    </TransferCard>
  );
}

/**
 * The transfers that involve another member (boards Person, PersonPaysYou, PersonSeveral; gap
 * 70). One of mine: a card that says it. Else "Transfers with Tiago · 2": my lines with a round
 * button, then the others' lines, "not yours to pay". My payment opens Pay when the payee saved
 * payment details, else Settle up.
 */
function MemberTransfers({
  g,
  otherId,
  transfers,
}: {
  g: GroupView;
  otherId: string;
  transfers: Transfer[];
}) {
  const origin = originState(useLocation());
  const { view } = g;
  const meId = g.who.memberId;
  const name = view.nameOf(otherId);
  const canPay = (g.state.members[otherId]?.data.payment_handles.length ?? 0) > 0;
  const pathOf = (x: Transfer) => settlePath(x, x.from === meId && canPay ? 'pay' : 'settle');
  const money = (minor: number) => formatAmount(minor, view.currency);
  const mine = (x: Transfer) => x.from === meId || x.to === meId;
  const only = transfers.length === 1 ? transfers[0] : undefined;
  if (only !== undefined && mine(only)) {
    const pays = only.from === meId;
    const amount = money(only.amount);
    return (
      <Link
        className="member-transfer"
        to={pathOf(only)}
        state={origin}
        aria-label={pays ? t.balances.payLabel(name, amount) : m.paysYouLabel(name, amount)}
      >
        <span className="member-transfer__text" aria-hidden="true">
          <span className="member-transfer__title">{m.transfersTitle}</span>
          <span className="member-transfer__line">
            {pays ? m.youPay(name) : m.paysYou(name)} <b>{amount}</b>
          </span>
          {pays ? null : <span className="text-meta member-transfer__hint">{m.recordHint}</span>}
        </span>
        <RoundGo kind={pays ? 'pay' : 'receive'} big />
      </Link>
    );
  }
  if (transfers.length === 0) return null;
  return (
    <TransferCard
      label={m.transfersWith(name)}
      title={m.transfersWithCount(name, transfers.length)}
      total={money(transfers.reduce((sum, x) => sum + x.amount, 0))}
      className="member-transfers"
    >
      {transfers.filter(mine).map((x) => (
        <TransferRow
          key={`${x.from}:${x.to}`}
          {...myTransfer(x, view, meId)}
          to={pathOf(x)}
          state={origin}
        />
      ))}
      {transfers
        .filter((x) => !mine(x))
        .map((x) => (
          <OtherTransfer
            key={`${x.from}:${x.to}`}
            to={pathOf(x)}
            state={origin}
            text={m.notYours(view.nameOf(x.from), view.nameOf(x.to), money(x.amount))}
          />
        ))}
    </TransferCard>
  );
}

/** Asks the member to pay what they owe me (D61). */
function Remind({ g, debt }: { g: GroupView; debt: Transfer | undefined }) {
  const available = usePushAvailable();
  const demo = useIsDemoGroup();
  const open = useOwned(() => createStore(false));
  const opener = useRef<HTMLButtonElement | null>(null);
  const shown = open.use();
  if (debt === undefined || !available || demo) return null;
  const name = g.view.nameOf(debt.from);
  return (
    <>
      <button
        ref={opener}
        type="button"
        className="button button--secondary button--block"
        onClick={() => open.set(true)}
      >
        <BellIcon />
        {m.remind(name)}
      </button>
      {shown ? (
        <Suspense fallback={null}>
          <RemindSheet
            groupId={g.groupId}
            groupName={g.group.name}
            me={g.memberId}
            member={{ id: debt.from, name }}
            amount={formatAmount(debt.amount, g.view.currency)}
            returnRef={opener}
            onClose={() => open.set(false)}
          />
        </Suspense>
      ) : null}
    </>
  );
}

/** The expenses I share with another member, each with what it moved between us. */
function Shared({ g, otherId }: { g: GroupView; otherId: string }) {
  const origin = originState(useLocation());
  const name = g.view.nameOf(otherId);
  const shared = sharedExpenses(g.view, g.who.memberId, otherId);
  return (
    <>
      <List id="member-shared" title={m.sharedTitle(name, shared.length)}>
        {shared.length === 0 ? (
          <p className="empty-line">{m.noShared(name)}</p>
        ) : (
          <ul className="shared-list">
            {shared.map(({ record: { id, data }, payerId, between }) => (
              <li key={id}>
                <Link
                  className="reach-row expense-row shared-row"
                  to={`/expenses/${id}`}
                  state={origin}
                  data-direction={between > 0 ? 'owed' : 'owes'}
                >
                  <CategoryTile visual={categoryVisual(g.state, data.category_id)} />
                  <span className="expense-row__main">
                    <span className="expense-row__title">{data.title}</span>
                    <span className="text-meta expense-row__meta">
                      {m.paidLine(
                        payerId === g.who.memberId ? t.common.you : g.view.nameOf(payerId),
                        formatAmount(data.amount, data.currency),
                        formatShortDate(data.expense_date, g.today),
                      )}
                    </span>
                  </span>
                  <span className="text-amount expense-row__money shared-row__amount">
                    {formatSigned(between, g.view.currency)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </List>
      <p className="member-balance__note">{m.note}</p>
    </>
  );
}
