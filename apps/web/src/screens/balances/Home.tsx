import { shareGroup } from '../../features/security';
import { Suspense, useRef, useState, type ComponentProps } from 'react';
import { EXACT_MEMBER_LIMIT } from '@balance/core';
import { partOnUse } from '../../app/lazy';
import { Link, useNavigate, useSearchParams } from '../../app/router';
import { AmountHero, Money } from '../../components/AmountHero';
import { BalanceRow } from '../../components/BalanceRow';
import { List, Rows } from '../../components/Card';
import { GreetingHero } from '../../components/GreetingHero';
import { HeaderButton } from '../../components/HeaderButton';
import { ScreenBar, Side } from '../../components/HeaderSlot';
import { CopyPill, IconCard } from '../../components/IconCard';
import { LinkIcon, PlusIcon, TickIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { MainActions } from '../../components/MainActions';
import { ChildLink } from '../../components/ChildLink';
import { TabBack } from '../../components/TabBack';
import { GroupName } from '../../components/GroupName';
import { OtherTransfer, TransferCard, TransferRow } from '../../components/TransferCard';
import { formatAmount, formatSigned } from '../../components/money';
import { useIsDemoGroup } from '../../features/demo';
import { useWide } from '../../features/layout/wide';
import { assignPath } from '../../features/receipt-assign/constants';
import { openReceiptIds } from '../../features/receipt-assign/model';
import { inviteLinkOf, useGroupView, type GroupView } from '../../features/settlements/group-view';
import { formatShortDate } from '../../group/format';
import { loadLazyCopy, t } from '../../i18n';
import { createStore, useOwned } from '../../state/store';
import { PaymentDetail } from './Payments';
import { myTransfer, settlePath, transferPath } from './shared';
import '../../styles/balances.css';

const s = t.balances;
/** Groups of this many members or fewer show every balance row; bigger ones show this many. */
const SHOWN_ROWS = 5;

// The side column of a wide window and the Recently and Payments lists, fetched with this screen so a move to
// Balances draws them, not a gap where they come later. A failed fetch is tried again on draw.
const desk = () => loadLazyCopy().then(() => import('./Desktop'));
const DeskSide = partOnUse(async () => ({ default: (await desk()).DeskSide }));
const Recently = partOnUse<{ g: GroupView }>(() =>
  loadLazyCopy()
    .then(() => import('./Recently'))
    .then((part) => ({ default: part.Recently })),
);
// The Group link sheet draws a QR code: its encoder loads after the start page, not with it.
const GroupLinkSheet = partOnUse<ComponentProps<typeof import('../security').GroupLinkSheet>>(() =>
  import('../security/GroupLinkSheet').then((part) => ({ default: part.GroupLinkSheet })),
);
DeskSide.preload().catch(() => undefined);
GroupLinkSheet.preload().catch(() => undefined);
Recently.preload().catch(() => undefined);

/**
 * Group home (Balances tab, boards Main, BalancesOwed, BalancesSquare, Settled, NewGroup): where
 * I stand, everyone's balance, my transfers, then the latest expenses and payments. One payment
 * (`?payment=<id>`) opens from the query; all payments open in Expenses (`is:payment`).
 */
export function GroupHome() {
  const g = useGroupView();
  const [params] = useSearchParams();
  if (g === null) return <LoadingScreen title={t.common.balances} text={s.loading} />;
  const paymentId = params.get('payment');
  if (paymentId !== null) return <PaymentDetail g={g} id={paymentId} />;
  return <HomeBody g={g} />;
}

function HomeBody({ g }: { g: GroupView }) {
  const { view, group } = g;
  const [shareNote, setShareNote] = useState<string | null>(null);
  const open = openReceiptIds(g.state);
  const fresh = view.expenses.length === 0 && view.payments.length === 0;
  const wide = useWide();
  const demo = useIsDemoGroup();
  const navigate = useNavigate();
  const linkOpen = useOwned(() => createStore(false));
  const opener = useRef<HTMLElement | null>(null);
  // The QR code and the link to copy: the Group link sheet, beside More on a wide window. The
  // demo group has no Group link page (D36), so its button shares or copies at once.
  const share = () => {
    if (!demo) {
      if (wide) return void navigate('/more/link').catch(reportError);
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement ? active : null;
      return linkOpen.set(true);
    }
    shareGroup(group, s.shareMessage(group.name)).then(
      (result) =>
        setShareNote(
          result === 'copied' ? t.common.linkCopied : result === 'failed' ? s.shareFailed : null,
        ),
      () => setShareNote(s.shareFailed),
    );
  };
  // What to pay comes before everyone's balances; an invite or "all settled" comes after them.
  const first = !wide && view.transfers.length > 0;
  const transfers = (
    <>
      {fresh ? (
        <InviteCard link={inviteLinkOf(group)} />
      ) : view.transfers.length === 0 ? (
        <SettledCard g={g} />
      ) : (
        <YourTransfers g={g} />
      )}
      {view.method === 'greedy' && view.transfers.length > 0 ? (
        <p className="field__hint">{s.greedyNote(EXACT_MEMBER_LIMIT)}</p>
      ) : null}
    </>
  );
  return (
    <section aria-labelledby="screen-title" className="balances">
      <ScreenBar>
        <TabBack />
        <GroupName name={group.name} />
        {wide ? <p className="page-header__title">{t.common.balances}</p> : null}
        <HeaderButton label={s.shareGroupLink} Icon={LinkIcon} onClick={share} />
      </ScreenBar>
      {linkOpen.use() ? (
        <Suspense fallback={null}>
          <GroupLinkSheet
            groupId={group.group_id}
            returnRef={opener}
            onClose={() => linkOpen.set(false)}
          />
        </Suspense>
      ) : null}
      <Hero g={g} fresh={fresh} />
      <p role="status" className="sr-only">
        {shareNote}
      </p>
      <MainActions grow={!wide}>
        <ChildLink className="button" to="/group/add">
          <PlusIcon />
          {t.common.addExpense}
        </ChildLink>
        {wide ? (
          <ChildLink className="button button--secondary" to="/group/scan">
            {t.common.scanReceipt}
          </ChildLink>
        ) : null}
      </MainActions>
      {open.length > 0 ? (
        <Link
          className="notice notice--error notice--link"
          to={open.length === 1 ? assignPath(open[0] ?? '') : '/expenses'}
        >
          {t.receipt.homeNotice(open.length)}
        </Link>
      ) : null}
      {first ? transfers : null}
      <BalanceList g={g} fresh={fresh} />
      {wide ? (
        <Side>
          <Suspense fallback={null}>
            <DeskSide g={g}>{transfers}</DeskSide>
          </Suspense>
        </Side>
      ) : (
        !first && transfers
      )}
      <Suspense fallback={null}>
        <Recently g={g} />
      </Suspense>
    </section>
  );
}

/** People, currency and age of the group; "Hi, <name>"; where I stand and my balance. */
function Hero({ g: { view, today }, fresh }: { g: GroupView; fresh: boolean }) {
  const me = view.me;
  const since = view.since !== null && view.since < today ? view.since : today;
  const sameYear = since.slice(0, 4) === today.slice(0, 4);
  const sinceText =
    since === today
      ? t.common.todayText
      : s.metaSince(sameYear ? formatShortDate(since, today) : since.slice(0, 4));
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
    <GreetingHero
      meta={s.meta(view.rows.length, view.currency, sinceText)}
      title={
        <>
          {s.greeting}
          <em>{me?.name ?? ''}</em>
        </>
      }
    >
      <AmountHero label={line} tone={me?.direction ?? 'settled'}>
        {fresh ? undefined : <Money text={formatSigned(me?.amount ?? 0, view.currency)} />}
      </AmountHero>
    </GreetingHero>
  );
}

/**
 * Everyone's balance: avatar, name, state in words, signed amount and a chevron; the row opens
 * the member (D46, D47). A big group shows the largest five and the rest behind "Show all".
 */
function BalanceList({ g: { view, tones }, fresh }: { g: GroupView; fresh: boolean }) {
  const [all, setAll] = useState(false);
  const { rows } = view;
  const big = rows.length > SHOWN_ROWS;
  const ordered = big ? [...rows].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)) : rows;
  const state = { owed: s.isOwed, owes: s.owes, settled: s.settled };
  return (
    <>
      <List id="balances-title" title={t.common.balances}>
        <Rows>
          {(big && !all ? ordered.slice(0, SHOWN_ROWS) : ordered).map((row) => (
            <BalanceRow
              key={row.memberId}
              memberId={row.memberId}
              name={row.name}
              tone={tones.get(row.memberId) ?? 0}
              label={row.isMe ? `${row.name} (${t.common.you})` : row.name}
              state={fresh ? undefined : state[row.direction]}
              amount={formatSigned(row.amount, view.currency)}
              direction={row.direction}
            />
          ))}
        </Rows>
      </List>
      {big ? (
        <button
          type="button"
          className="button button--secondary button--block"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? s.showFewer : s.showAll(rows.length)}
        </button>
      ) : null}
    </>
  );
}

/**
 * My transfers (boards Main, BalancesOwed, BalancesSquare): "You pay" or "You get" with a round
 * button each, or "Nothing for you to pay", and Settle up in the head; then one line for the
 * transfers between others. A transfer opens Pay or Settle up with it filled in.
 */
function YourTransfers({ g }: { g: GroupView }) {
  const { view, who } = g;
  const meId = who.memberId;
  const paying = view.transfers.filter((x) => x.from === meId);
  const getting = view.transfers.filter((x) => x.to === meId);
  const others = view.transfers.filter((x) => x.from !== meId && x.to !== meId);
  const only = others.length === 1 ? others[0] : undefined;
  const mine = paying.length > 0 ? paying : getting;
  const head =
    paying.length > 0
      ? s.youPay(paying.length)
      : getting.length > 0
        ? s.youGet(getting.length)
        : s.nothingForYou;
  const money = (minor: number) => formatAmount(minor, view.currency);
  return (
    <TransferCard
      label={s.yourTransfers}
      title={head}
      total={mine.length > 1 ? money(mine.reduce((sum, x) => sum + x.amount, 0)) : undefined}
      action={{ to: '/group/settle', text: t.common.settleUp }}
    >
      {mine.map((x) => (
        <TransferRow
          key={`${x.from}:${x.to}`}
          {...myTransfer(x, view, meId)}
          to={transferPath(g, x)}
        />
      ))}
      {only !== undefined ? (
        <OtherTransfer
          to={settlePath(only)}
          text={s.others(view.nameOf(only.from), view.nameOf(only.to), money(only.amount))}
        />
      ) : others.length > 1 ? (
        <OtherTransfer to="/group/settle" text={s.othersMore(others.length, mine.length > 0)} />
      ) : null}
    </TransferCard>
  );
}

/** A new group (board NewGroup): the group link as one pill that copies it. */
function InviteCard({ link }: { link: string }) {
  const shown = link.replace(/^https?:\/\//, '');
  const [note, setNote] = useState<string>('');
  const copy = () => {
    navigator.clipboard.writeText(link).then(
      () => setNote(t.common.linkCopied),
      () => setNote(s.shareFailed),
    );
  };
  return (
    <IconCard
      id="invite-title"
      Icon={LinkIcon}
      title={s.inviteTitle}
      text={s.inviteBody}
      note={note}
    >
      <CopyPill text={shown} label={s.copyLinkLabel(shown)} onClick={copy} />
    </IconCard>
  );
}

/** Everyone is square (board Settled), with the last payment if there is one. */
function SettledCard({ g: { view, today } }: { g: GroupView }) {
  const last = view.payments[0];
  return (
    <IconCard
      id="settled-title"
      Icon={TickIcon}
      title={s.nothingToSettle}
      status
      text={
        last === undefined
          ? s.everyoneEven
          : `${s.everyoneEven} ${s.lastPayment(
              last.fromName,
              last.toName,
              formatAmount(last.record.data.base_amount, view.currency),
              formatShortDate(last.record.data.settled_date, today),
            )}`
      }
    />
  );
}
