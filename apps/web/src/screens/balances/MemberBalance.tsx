import { useMemo } from 'react';
import { Link, useLocation, useParams } from '../../app/router';
import { MemberAvatar } from '../../components/MemberAvatar';
import { memberTones } from '../../group/local';
import { PageHeader } from '../../components/PageHeader';
import { useGroupState } from '../../features/expenses/state';
import { originState } from '../../features/navigation/up';
import { todayOf } from '../../features/settlements/actions';
import { buildMemberView, type MemberView } from '../../features/settlements/member';
import { formatAmount, formatSigned } from '../../features/settlements/money';
import { buildBalanceView } from '../../features/settlements/view';
import { formatShortDate } from '../../group/format';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { MemberTransfers } from './MemberTransfers';
import { TransferList } from './TransferList';
import '../../styles/balances.css';

/**
 * One member, opened from a balance row (D46): their balance in the group, the suggested
 * transfers that involve them, Pay when you owe them and they saved payment details, and the
 * expenses that moved money between you.
 */
export function MemberBalance() {
  const { memberId: otherId = '' } = useParams();
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const memberId = session.status === 'ready' ? session.memberId : '';
  const state = useGroupState(groupId);
  const member = useMemo(() => {
    if (!state) return undefined;
    return buildMemberView(state, buildBalanceView(state, memberId), memberId, otherId);
  }, [state, memberId, otherId]);
  const m = t.member;

  if (!state || member === undefined) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.balances} backTo="/group" backLabel={t.common.backToBalances} />
      </section>
    );
  }
  if (member === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.balances} backTo="/group" backLabel={t.common.backToBalances} />
        <p>{m.notFound}</p>
      </section>
    );
  }
  const currency = state.group?.data.base_currency ?? 'GBP';
  const canPay = (state.members[member.memberId]?.data.payment_handles.length ?? 0) > 0;
  return (
    <MemberBody
      member={member}
      currency={currency}
      today={todayOf(state)}
      canPay={canPay}
      tone={memberTones(state).get(member.memberId) ?? 0}
      meId={memberId}
      nameOf={(id) => state.members[id]?.data.name ?? id}
    />
  );
}

/** Where the member stands, in words: "You are owed", "Sam owes", "Settled up", ... */
function stateText(member: MemberView): string {
  const m = t.member;
  if (member.direction === 'owed') return member.isMe ? m.youAreOwed : m.isOwed;
  if (member.direction === 'owes') return member.isMe ? m.youOwe : m.owes;
  return member.isMe ? m.youAreSettled : m.settled;
}

interface MemberBodyProps {
  member: MemberView;
  currency: string;
  today: string;
  canPay: boolean;
  /** Avatar tone: the member's place in join order. */
  tone: number;
  /** The viewer's member id. */
  meId: string;
  nameOf: (id: string) => string;
}

function MemberBody({ member, currency, today, canPay, tone, meId, nameOf }: MemberBodyProps) {
  const m = t.member;
  const state = stateText(member);
  return (
    <section aria-labelledby="screen-title" className="balances member-balance">
      <PageHeader title={member.name} backTo="/group" backLabel={t.common.backToBalances} />
      <div className="member-balance__head" data-direction={member.direction}>
        <MemberAvatar name={member.name} index={tone} className="member-balance__avatar" />
        <p className="member-balance__meta">
          {member.since === null ? null : `${m.since(formatShortDate(member.since, today))} · `}
          {state}
        </p>
        <p className="member-balance__amount">
          {member.direction === 'settled'
            ? formatAmount(0, currency)
            : formatSigned(member.amount, currency)}
        </p>
      </div>

      {member.isMe ? (
        <section aria-labelledby="member-transfers" className="balances__section">
          <h2 id="member-transfers">{m.transfersTitle}</h2>
          {member.transfers.length === 0 ? (
            <p className="field__hint">{m.noTransfers}</p>
          ) : (
            <TransferList transfers={member.transfers} currency={currency} nameOf={nameOf} />
          )}
        </section>
      ) : member.transfers.length === 0 ? null : (
        <MemberTransfers
          member={member}
          meId={meId}
          currency={currency}
          canPay={canPay}
          nameOf={nameOf}
        />
      )}

      {member.isMe ? null : <SharedSection member={member} currency={currency} today={today} />}
    </section>
  );
}

interface SharedSectionProps {
  member: MemberView;
  currency: string;
  today: string;
}

/** The expenses you share with another member, each with what it moves between you. */
function SharedSection({ member, currency, today }: SharedSectionProps) {
  const m = t.member;
  const location = useLocation();
  return (
    <section aria-labelledby="member-shared" className="balances__section">
      <h2 id="member-shared" className="eyebrow">
        {m.sharedTitle(member.name, member.shared.length)}
      </h2>
      {member.shared.length === 0 ? (
        <p className="field__hint">{m.noShared(member.name)}</p>
      ) : (
        <ul className="shared-list">
          {member.shared.map((x) => (
            <li key={x.id}>
              <Link
                className="shared-row"
                to={`/expenses/${x.id}`}
                state={originState(location)}
                data-direction={x.between > 0 ? 'owed' : 'owes'}
              >
                <span className="shared-row__main">
                  <span className="shared-row__title">{x.title}</span>
                  <span className="shared-row__meta">
                    {m.paidLine(
                      x.payerIsMe ? t.common.you : x.payerName,
                      formatAmount(x.amount, x.currency),
                      formatShortDate(x.date, today),
                    )}
                  </span>
                </span>
                <span className="shared-row__amount">{formatSigned(x.between, currency)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="member-balance__note">{m.note}</p>
    </section>
  );
}
