import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { AmountHero, Money } from '../../components/AmountHero';
import { Card } from '../../components/Card';
import { EXACT_MEMBER_LIMIT } from '@balance/core';
import { Link, useSearchParams } from '../../app/router';
import { ChildLink } from '../../components/ChildLink';
import { ScreenBar, Side } from '../../components/HeaderSlot';
import { CopyIcon, LinkIcon, PlusIcon, TickIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { formatAmount, formatSigned } from '../../features/currency/format';
import { assignPath } from '../../features/receipt-assign/constants';
import { openReceiptIds } from '../../features/receipt-assign/model';
import type { BalanceRow, BalanceView } from '../../features/settlements/model';
import { listExpenseRows } from '../../features/expenses/view';
import { useWide } from '../../features/layout/wide';
import { formatShortDate } from '../../group/format';
import { buildGroupLink } from '../../group/link';
import { shareGroupLink } from '../../group/share';
import { loadLazyCopy, t } from '../../i18n';
import { ExpenseListRow } from '../expenses/ExpenseListRow';
import { PaymentDetail, PaymentList, PaymentsAll } from './Payments';
import { MyTransfer, OtherLine, settlePath, useGroupView, type GroupView } from './shared';
import { ChevronRightIcon } from '../../components/icons';
import '../../styles/balances.css';

/** Groups of this many members or fewer show every balance row; bigger ones show this many. */
const SHOWN_ROWS = 5;
/** Transfers between others on the card before "and N more" (board BalancesSquare). */
const OTHERS_SHOWN = 2;
/** Latest expenses in the Recently card of a wide window (board Desktop). */
const RECENT_SHOWN = 3;

// The side column of a wide window, loaded only there (board Desktop).
const desktop = () => Promise.all([import('./Desktop'), loadLazyCopy()]).then(([m]) => m);
const GroupCard = lazy(() => desktop().then((m) => ({ default: m.GroupCard })));
const ByDay = lazy(() => desktop().then((m) => ({ default: m.ByDay })));

/**
 * Group home (Balances tab, boards Main, BalancesOwed, BalancesSquare, Settled, NewGroup): where
 * I stand, everyone's balance, my transfers, the latest expense and the payments. One payment
 * (`?payment=<id>`) and all payments (`?payments=all`) open from the query.
 */
export function GroupHome() {
  const g = useGroupView();
  const [params] = useSearchParams();
  if (g === null) {
    return <LoadingScreen title={t.common.balances} text={t.balances.loading} />;
  }
  const paymentId = params.get('payment');
  if (paymentId !== null) return <PaymentDetail g={g} id={paymentId} />;
  if (params.get('payments') === 'all') return <PaymentsAll g={g} />;
  return <HomeBody g={g} />;
}

function HomeBody({ g }: { g: GroupView }) {
  const s = t.balances;
  const { view, group } = g;
  const [shareNote, setShareNote] = useState<string | null>(null);
  const open = openReceiptIds(g.state);
  const fresh = view.expenses.length === 0 && view.payments.length === 0;
  const latest = view.expenses[0]?.data;
  const wide = useWide();

  async function share() {
    const { group_id: id, token, name } = group;
    const result = await shareGroupLink(id, token, name, s.shareMessage(name));
    setShareNote(
      result === 'copied' ? t.common.linkCopied : result === 'failed' ? s.shareFailed : null,
    );
  }

  return (
    <section aria-labelledby="screen-title" className="balances">
      <ScreenBar>
        <p className="app-brand">
          <span className="group-dot" aria-hidden="true" />
          <span className="app-brand__name">{group.name}</span>
        </p>
        {wide ? <p className="page-header__title">{t.common.balances}</p> : null}
        <button
          type="button"
          className="icon-button icon-button--framed share-button"
          aria-label={s.shareGroupLink}
          onClick={() => void share()}
        >
          <LinkIcon />
        </button>
      </ScreenBar>
      <Hero g={g} fresh={fresh} />
      <p role="status" className="sr-only">
        {shareNote}
      </p>
      <div className="home-actions">
        <ChildLink className="button home-actions__add" to="/group/add">
          <PlusIcon className="home-actions__icon" />
          {t.common.addExpense}
        </ChildLink>
        {wide ? (
          <ChildLink className="button button--secondary" to="/group/scan">
            {t.common.scanReceipt}
          </ChildLink>
        ) : null}
      </div>
      {open.length > 0 ? (
        <Link
          className="receipt-home-notice"
          to={open.length === 1 ? assignPath(open[0] ?? '') : '/expenses'}
        >
          {t.receipt.homeNotice(open.length)}
        </Link>
      ) : null}
      <BalanceList rows={view.rows} currency={view.currency} fresh={fresh} />
      {wide ? (
        <Side>
          <Suspense fallback={null}>
            <GroupCard g={g} />
            <Transfers g={g} fresh={fresh} />
            <ByDay g={g} />
          </Suspense>
        </Side>
      ) : (
        <Transfers g={g} fresh={fresh} />
      )}
      {wide ? <Recently g={g} /> : null}
      {latest && !wide ? (
        <p className="balances__latest">
          {s.latest(
            latest.title,
            formatAmount(latest.base_amount, view.currency),
            latest.payers.length > 1
              ? s.latestPayer(
                  view.nameOf(latest.payers[0]?.member_id ?? ''),
                  latest.payers.length - 1,
                )
              : view.nameOf(latest.payers[0]?.member_id ?? ''),
          )}
        </p>
      ) : null}
      <PaymentList g={g} />
    </section>
  );
}

/** Where the member's money goes: an invite, everyone square, or the transfers card. */
function Transfers({ g, fresh }: { g: GroupView; fresh: boolean }) {
  const { view, group } = g;
  return (
    <>
      {fresh ? (
        <InviteCard groupId={group.group_id} token={group.token} />
      ) : view.transfers.length === 0 ? (
        <SettledCard g={g} />
      ) : (
        <YourTransfers view={view} meId={g.who.memberId} />
      )}
      {view.method === 'greedy' && view.transfers.length > 0 ? (
        <p className="field__hint">{t.balances.greedyNote(EXACT_MEMBER_LIMIT)}</p>
      ) : null}
    </>
  );
}

/** The latest expenses as rows of the Expenses list (board Desktop, "Recently"). */
function Recently({ g }: { g: GroupView }) {
  const rows = useMemo(
    () => listExpenseRows(g.state, g.who.memberId).slice(0, RECENT_SHOWN),
    [g.state, g.who.memberId],
  );
  if (rows.length === 0) return null;
  return (
    <Card id="balances-recent" title={t.balances.recently}>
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

/** People, currency and age of the group; "Hi, <name>"; where I stand and my balance. */
function Hero({ g, fresh }: { g: GroupView; fresh: boolean }) {
  const s = t.balances;
  const { view, today } = g;
  const me = view.me;
  const since = view.since !== null && view.since < today ? view.since : today;
  const sinceText =
    since === today
      ? t.common.todayText
      : s.metaSince(
          since.slice(0, 4) === today.slice(0, 4)
            ? formatShortDate(since, today)
            : since.slice(0, 4),
        );
  const line = fresh
    ? s.heroEmpty
    : me?.direction === 'owes'
      ? s.heroOwes
      : me?.direction === 'owed'
        ? s.heroOwed
        : view.transfers.length === 0
          ? s.heroAllSquare
          : s.heroSquare;
  return (
    <div className="home-hero">
      <p className="home-hero__meta">{s.meta(view.rows.length, view.currency, sinceText)}</p>
      <h1 id="screen-title" className="home-hero__title">
        {s.greeting}
        <em>{me?.name ?? ''}</em>
      </h1>
      <AmountHero label={line} tone={me?.direction ?? 'settled'}>
        {fresh ? undefined : <Money text={formatSigned(me?.amount ?? 0, view.currency)} />}
      </AmountHero>
    </div>
  );
}

/**
 * Everyone's balance: number, name, state in words, signed amount and a chevron; the row opens
 * the member (D46, D47). A big group shows the largest five and the rest behind "Show all".
 */
function BalanceList(props: { rows: readonly BalanceRow[]; currency: string; fresh: boolean }) {
  const s = t.balances;
  const [all, setAll] = useState(false);
  const big = props.rows.length > SHOWN_ROWS;
  const ordered = big
    ? [...props.rows].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    : props.rows;
  const state = { owed: s.isOwed, owes: s.owes, settled: s.settled };
  return (
    <>
      <Card id="balances-title" title={t.common.balances}>
        <ul className="balance-list">
          {(big && !all ? ordered.slice(0, SHOWN_ROWS) : ordered).map((row) => (
            <li key={row.memberId} className="balance-item">
              <ChildLink
                to={`/group/member/${row.memberId}`}
                className="balance-row"
                direction={row.direction}
              >
                <span className="balance-row__name">
                  {row.name}
                  {row.isMe ? ` (${t.common.you})` : ''}
                </span>
                {props.fresh ? null : (
                  <span className="balance-row__state">{state[row.direction]}</span>
                )}
                <span className="balance-row__amount">
                  {formatSigned(row.amount, props.currency)}
                </span>
                <ChevronRightIcon className="icon row-chevron" />
              </ChildLink>
            </li>
          ))}
        </ul>
      </Card>
      {big ? (
        <button
          type="button"
          className="button button--secondary button--block"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? s.showFewer : s.showAll(props.rows.length)}
        </button>
      ) : null}
    </>
  );
}

/**
 * My transfers (boards Main, BalancesOwed, BalancesSquare): "You pay" or "You get" with a round
 * button each, or "Nothing for you to pay", and Settle up in the head; then up to two transfers
 * between others and "and N more". Every line opens Settle up with it filled in.
 */
function YourTransfers({ view, meId }: { view: BalanceView; meId: string }) {
  const s = t.balances;
  const paying = view.transfers.filter((x) => x.from === meId);
  const getting = view.transfers.filter((x) => x.to === meId);
  const others = view.transfers.filter((x) => x.from !== meId && x.to !== meId);
  const mine = paying.length > 0 ? paying : getting;
  const head =
    paying.length > 0
      ? s.youPay(paying.length)
      : getting.length > 0
        ? s.youGet(getting.length)
        : s.nothingForYou;
  const total = mine.reduce((sum, x) => sum + x.amount, 0);
  return (
    <section aria-label={s.yourTransfers} className="your-transfers">
      <p className="your-transfers__head">
        <span className="your-transfers__title">{head}</span>
        {mine.length > 0 ? (
          <span className="your-transfers__total">{formatAmount(total, view.currency)}</span>
        ) : null}
        <Link className="your-transfers__settle" to="/group/settle">
          {t.common.settleUp}
          <span aria-hidden="true">›</span>
        </Link>
      </p>
      {mine.map((x) => (
        <MyTransfer key={`${x.from}:${x.to}`} x={x} view={view} meId={meId} to={settlePath(x)} />
      ))}
      {others.slice(0, OTHERS_SHOWN).map((x) => (
        <OtherLine
          key={`${x.from}:${x.to}`}
          to={settlePath(x)}
          text={s.others(
            view.nameOf(x.from),
            view.nameOf(x.to),
            formatAmount(x.amount, view.currency),
          )}
        />
      ))}
      {others.length > OTHERS_SHOWN ? (
        <OtherLine to="/group/settle" text={s.othersMore(others.length - OTHERS_SHOWN)} />
      ) : null}
    </section>
  );
}

/** A card with a round icon (boards Settled, NewGroup). */
function HomeCard(props: {
  id: string;
  icon: ReactNode;
  title: string;
  children: ReactNode;
  status?: boolean;
}) {
  return (
    <section
      className="home-card"
      aria-labelledby={props.id}
      role={props.status ? 'status' : undefined}
    >
      <span className="home-card__icon" aria-hidden="true">
        {props.icon}
      </span>
      <div className="home-card__body">
        <p id={props.id} className="home-card__title">
          {props.title}
        </p>
        {props.children}
      </div>
    </section>
  );
}

/** A new group (board NewGroup): the group link as one pill that copies it. */
function InviteCard({ groupId, token }: { groupId: string; token: string }) {
  const s = t.balances;
  const link = buildGroupLink(groupId, token);
  const shown = link.replace(/^https?:\/\//, '');
  const [note, setNote] = useState<string>(s.copyHint);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setNote(t.common.linkCopied);
    } catch {
      setNote(s.shareFailed);
    }
  }
  return (
    <HomeCard id="invite-title" icon={<LinkIcon />} title={s.inviteTitle}>
      <p className="home-card__text">{s.inviteBody}</p>
      <button
        type="button"
        className="home-card__link"
        aria-label={s.copyLinkLabel(shown)}
        onClick={() => void copy()}
      >
        <span className="home-card__link-text">{shown}</span>
        <span className="home-card__link-icon" aria-hidden="true">
          <CopyIcon />
        </span>
      </button>
      <p role="status" className="home-card__note">
        {note}
      </p>
    </HomeCard>
  );
}

/** Everyone is square (board Settled), with the last payment if there is one. */
function SettledCard({ g }: { g: GroupView }) {
  const s = t.balances;
  const last = g.view.payments[0];
  return (
    <HomeCard id="settled-title" icon={<TickIcon />} title={s.nothingToSettle} status>
      <p className="home-card__text">
        {s.everyoneEven}
        {last === undefined
          ? null
          : ` ${s.lastPayment(
              last.fromName,
              last.toName,
              formatAmount(last.record.data.base_amount, g.view.currency),
              formatShortDate(last.record.data.settled_date, g.today),
            )}`}
      </p>
    </HomeCard>
  );
}
