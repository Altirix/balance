import type { Transfer } from '@balance/core';
import { Link, useLocation, useParams } from '../../app/router';
import { AmountHero, Money } from '../../components/AmountHero';
import { Card, SectionLabel } from '../../components/Card';
import { CheckIcon, ChevronRightIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { formatAmount, formatSigned } from '../../features/currency/format';
import { originState } from '../../features/navigation/up';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { directionOf, sharedExpenses } from '../../features/settlements/model';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { MyTransfer, OtherLine, settlePath } from './shared';
import '../../styles/balances.css';

const m = t.member;

/**
 * One member, opened from a balance row (D46): their balance, the transfers that involve them
 * (Pay when I owe them and they saved payment details), and the expenses that moved money
 * between us.
 */
export function MemberBalance() {
  const { memberId: otherId = '' } = useParams();
  const g = useGroupView();
  const member = g?.state.members[otherId];
  if (g === null || member === undefined) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.balances} backTo="/group" backLabel={t.common.backToBalances} />
        {g === null ? null : <p>{m.notFound}</p>}
      </section>
    );
  }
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
        <MemberAvatar
          name={member.data.name}
          index={g.tones.get(otherId) ?? 0}
          className="member-balance__avatar"
        />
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
        <section aria-labelledby="member-transfers" className="card-section">
          <SectionLabel id="member-transfers">{m.transfersTitle}</SectionLabel>
          {transfers.length === 0 ? (
            <p className="field__hint">{m.noTransfers}</p>
          ) : (
            // My own transfers as cards: "Ana pays Ben" and the amount; each opens Settle up (D47).
            <ul className="transfer-list">
              {transfers.map((x) => (
                <li key={`${x.from}:${x.to}`}>
                  <Link className="transfer-card" to={settlePath(x)}>
                    <span className="transfer-card__text">
                      {t.balances.transferText(view.nameOf(x.from), view.nameOf(x.to))}
                    </span>
                    <strong className="transfer-card__amount">
                      {formatAmount(x.amount, view.currency)}
                    </strong>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          <MemberTransfers g={g} otherId={otherId} transfers={transfers} />
          <Shared g={g} otherId={otherId} />
        </>
      )}
    </section>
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
          {pays ? null : <span className="member-transfer__hint">{m.recordHint}</span>}
        </span>
        <span
          className="round-go round-go--big"
          data-kind={pays ? 'pay' : 'receive'}
          aria-hidden="true"
        >
          {pays ? <ChevronRightIcon /> : <CheckIcon />}
        </span>
      </Link>
    );
  }
  if (transfers.length === 0) return null;
  return (
    <section aria-label={m.transfersWith(name)} className="your-transfers member-transfers">
      <p className="your-transfers__head">
        <span className="your-transfers__title">
          {m.transfersWithCount(name, transfers.length)}
        </span>
        <span className="your-transfers__total">
          {money(transfers.reduce((sum, x) => sum + x.amount, 0))}
        </span>
      </p>
      {transfers.filter(mine).map((x) => (
        <MyTransfer
          key={`${x.from}:${x.to}`}
          x={x}
          view={view}
          meId={meId}
          to={pathOf(x)}
          state={origin}
        />
      ))}
      {transfers
        .filter((x) => !mine(x))
        .map((x) => (
          <OtherLine
            key={`${x.from}:${x.to}`}
            to={pathOf(x)}
            state={origin}
            text={m.notYours(view.nameOf(x.from), view.nameOf(x.to), money(x.amount))}
          />
        ))}
    </section>
  );
}

/** The expenses I share with another member, each with what it moved between us. */
function Shared({ g, otherId }: { g: GroupView; otherId: string }) {
  const origin = originState(useLocation());
  const name = g.view.nameOf(otherId);
  const shared = sharedExpenses(g.view, g.who.memberId, otherId);
  return (
    <>
      <Card id="member-shared" title={m.sharedTitle(name, shared.length)}>
        {shared.length === 0 ? (
          <p className="empty-line">{m.noShared(name)}</p>
        ) : (
          <ul className="shared-list">
            {shared.map(({ record: { id, data }, payerId, between }) => (
              <li key={id}>
                <Link
                  className="shared-row"
                  to={`/expenses/${id}`}
                  state={origin}
                  data-direction={between > 0 ? 'owed' : 'owes'}
                >
                  <span className="shared-row__main">
                    <span className="shared-row__title">{data.title}</span>
                    <span className="shared-row__meta">
                      {m.paidLine(
                        payerId === g.who.memberId ? t.common.you : g.view.nameOf(payerId),
                        formatAmount(data.amount, data.currency),
                        formatShortDate(data.expense_date, g.today),
                      )}
                    </span>
                  </span>
                  <span className="shared-row__amount">
                    {formatSigned(between, g.view.currency)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="member-balance__note">{m.note}</p>
    </>
  );
}
