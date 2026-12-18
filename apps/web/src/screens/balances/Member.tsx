import { AmountHero, Money } from '../../components/AmountHero';
import { Card, SectionLabel } from '../../components/Card';
import type { Transfer } from '@balance/core';
import { Link, useLocation, useParams } from '../../app/router';
import { CheckIcon, ChevronRightIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { formatAmount, formatSigned } from '../../features/currency/format';
import { originState } from '../../features/navigation/up';
import { directionOf, sharedExpenses } from '../../features/settlements/model';
import { formatShortDate } from '../../group/format';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { MyTransfer, OtherLine, settlePath, useGroupView, type GroupView } from './shared';
import '../../styles/balances.css';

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
        {g === null ? null : <p>{t.member.notFound}</p>}
      </section>
    );
  }
  const m = t.member;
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
          index={memberTones(g.state).get(otherId) ?? 0}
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
            <TransferCards g={g} transfers={transfers} />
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

/** My own transfers as cards: "Ana pays Ben" and the amount; each opens Settle up (D47). */
function TransferCards({ g, transfers }: { g: GroupView; transfers: Transfer[] }) {
  const { view } = g;
  return (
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
  );
}

/**
 * The transfers that involve another member (boards Person, PersonPaysYou, PersonSeveral; gap
 * 70). One of mine: a card that says it. Else "Transfers with Tiago · 2": my lines with a round
 * button, then the others' lines, "not yours to pay". My payment opens Pay when the payee saved
 * payment details, else Settle up.
 */
function MemberTransfers(props: { g: GroupView; otherId: string; transfers: Transfer[] }) {
  const m = t.member;
  const location = useLocation();
  const { g, transfers } = props;
  const { view } = g;
  const meId = g.who.memberId;
  const name = view.nameOf(props.otherId);
  const canPay = (g.state.members[props.otherId]?.data.payment_handles.length ?? 0) > 0;
  const pathOf = (x: Transfer) => settlePath(x, x.from === meId && canPay ? 'pay' : 'settle');
  const origin = originState(location);
  const money = (minor: number) => formatAmount(minor, view.currency);
  if (transfers.length === 0) return null;
  const only = transfers.length === 1 ? transfers[0] : undefined;
  if (only !== undefined && (only.from === meId || only.to === meId)) {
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
  const mine = (x: Transfer) => x.from === meId || x.to === meId;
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
  const m = t.member;
  const location = useLocation();
  const name = g.view.nameOf(otherId);
  const shared = sharedExpenses(g.view, g.who.memberId, otherId);
  return (
    <>
      <Card id="member-shared" title={m.sharedTitle(name, shared.length)}>
        {shared.length === 0 ? (
          <p className="empty-line">{m.noShared(name)}</p>
        ) : (
          <ul className="shared-list">
            {shared.map(({ record, payerId, between }) => (
              <li key={record.id}>
                <Link
                  className="shared-row"
                  to={`/expenses/${record.id}`}
                  state={originState(location)}
                  data-direction={between > 0 ? 'owed' : 'owes'}
                >
                  <span className="shared-row__main">
                    <span className="shared-row__title">{record.data.title}</span>
                    <span className="shared-row__meta">
                      {m.paidLine(
                        payerId === g.who.memberId ? t.common.you : g.view.nameOf(payerId),
                        formatAmount(record.data.amount, record.data.currency),
                        formatShortDate(record.data.expense_date, g.today),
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
