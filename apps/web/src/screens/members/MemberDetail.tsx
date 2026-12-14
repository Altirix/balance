import { useState, type FormEvent } from 'react';
import type { MemberRecord } from '@balance/core';
import { IsoDate, normalizeLabel, type MemberLinksResponse } from '@balance/schema';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { PageHeader } from '../../components/PageHeader';
import type { GroupRow } from '../../db/schema';
import { lockedForMe } from '../../features/account/links';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { useAccountsAvailable } from '../../features/instance';
import {
  lastDayOf,
  memberBalance,
  memberStatus,
  planPeriods,
  type PeriodChange,
} from '../../features/roster';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { saveMember } from '../../group/queue';
import { t } from '../../i18n';
import { AccountSection } from './AccountSection';
import { checkMemberName, DateField, NameField, rosterMessage, statusText } from './parts';
import { PaymentHandles } from './PaymentHandles';

interface MemberDetailProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  /** The stored group, for account actions (D52). */
  group: GroupRow;
  /** Linked members of the group (D52). */
  links: MemberLinksResponse;
  onBack: () => void;
  onReview: (change: PeriodChange) => void;
  /** Archived or restored: back to the list with this message. */
  onDone: (message: string) => void;
}

/** One member: name, account, payment details, active periods, then leave, rejoin or archive. */
export function MemberDetail(props: MemberDetailProps) {
  const { ctx, member, links, onReview, onDone } = props;
  const d = t.members.detail;
  const today = dateInZone(ctx.timeZone);
  const self = member.id === ctx.memberId;
  const accounts = useAccountsAvailable();
  // Linked to another person's account: only that person can change the name and details (D52).
  const locked = lockedForMe(links, member.id);
  const open = !member.archived;
  const { periods } = member.data;
  const leaving = periods.some((p) => p.leave_date === null);

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={member.data.name} onBack={props.onBack} backLabel={d.back} />
      <p className="member-row__status">{statusText(memberStatus(member, today), today)}</p>
      <RenameForm ctx={ctx} member={member} locked={locked} />
      {accounts && open ? (
        <AccountSection group={props.group} member={member} links={links} self={self} />
      ) : null}
      {open ? (
        <PaymentHandles
          groupId={ctx.groupId}
          authorId={ctx.memberId}
          member={member}
          locked={locked}
        />
      ) : null}
      <section aria-labelledby="periods-title" className="member-card">
        <h2 id="periods-title">{d.periodsHeading}</h2>
        <ul className="card__rows member-periods" aria-label={d.periodLabel}>
          {periods.map((p) => (
            <li key={p.join_date} className="card__row">
              {d.period(
                formatShortDate(p.join_date, today),
                p.leave_date === null ? null : formatShortDate(p.leave_date, today),
              )}
            </li>
          ))}
        </ul>
      </section>
      {open ? null : <RestoreSection ctx={ctx} member={member} onDone={onDone} />}
      {open && lastDayOf(periods) !== null ? (
        <PeriodForm
          id="edit-leave"
          heading={d.editLeaveHeading}
          label={d.editLeaveLabel}
          hint={d.editLeaveHint}
          submit={d.editLeaveSubmit}
          start={lastDayOf(periods) ?? today}
          plan={(date) => planPeriods(member, 'editLeave', date)}
          remove={d.removeLeave}
          onReview={onReview}
        />
      ) : null}
      {open ? (
        <PeriodForm
          id="period"
          heading={leaving ? d.leaveHeading : d.rejoinHeading}
          label={leaving ? d.leaveLabel : t.common.moveInDate}
          hint={leaving ? d.leaveHint : d.rejoinHint}
          submit={t.common.reviewChange}
          start={today}
          plan={(date) => planPeriods(member, leaving ? 'leave' : 'rejoin', date)}
          onReview={onReview}
        />
      ) : null}
      {open ? <ArchiveSection ctx={ctx} member={member} self={self} onDone={onDone} /> : null}
    </section>
  );
}

function RenameForm({
  ctx,
  member,
  locked,
}: {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  locked: boolean;
}) {
  const d = t.members.detail;
  const [name, setName] = useState(member.data.name);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const others = Object.values(ctx.state.members)
    .filter((x) => x.id !== member.id)
    .map((x) => x.data.name);
  const check = checkMemberName(name, others);

  async function rename(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setResult(null);
    if (check.error !== null) {
      document.getElementById('rename-field')?.focus();
      return;
    }
    const clean = normalizeLabel(name);
    if (clean === member.data.name) return;
    setBusy(true);
    try {
      const payload = { name: clean, payment_handles: member.data.payment_handles };
      await saveMember(ctx, member, { type: 'member.updated', payload });
      setName(clean);
      setResult({ ok: true, text: d.renamed(clean) });
    } catch {
      setResult({ ok: false, text: t.common.changeNotSaved });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="member-card"
      onSubmit={(e) => void rename(e)}
      noValidate
      aria-labelledby="rename-title"
    >
      <h2 id="rename-title">{d.renameHeading}</h2>
      {locked ? <p className="field__hint">{t.account.member.other}</p> : null}
      <NameField
        id="rename-field"
        name={name}
        error={!attempted && name === member.data.name ? null : check.error}
        lookAlike={check.lookAlike}
        readOnly={locked}
        onChange={setName}
      />
      {result === null ? null : (
        <p
          role={result.ok ? 'status' : 'alert'}
          className={`notice ${result.ok ? 'notice--success' : 'notice--error'}`}
        >
          {result.text}
        </p>
      )}
      {locked ? null : (
        <button type="submit" className="button" disabled={busy}>
          {d.saveName}
        </button>
      )}
    </form>
  );
}

interface PeriodFormProps {
  id: string;
  heading: string;
  label: string;
  hint: string;
  submit: string;
  start: string;
  /** Plans the change with core; throws a `RosterError` the field shows. */
  plan: (date: string | null) => PeriodChange;
  /** A second button that plans with no date: remove the last day. */
  remove?: string;
  onReview: (change: PeriodChange) => void;
}

/** A date to move out, move back in, or change the last day; the change is reviewed next. */
function PeriodForm({
  id,
  heading,
  label,
  hint,
  submit,
  start,
  plan,
  remove,
  onReview,
}: PeriodFormProps) {
  const [date, setDate] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const field = `${id}-date`;

  function review(next: string | null) {
    setError(null);
    let problem: string | null = null;
    if (next !== null && !IsoDate.safeParse(next).success) {
      problem = t.members.errors.DATE_INVALID;
    } else {
      try {
        onReview(plan(next));
      } catch (caught) {
        problem = rosterMessage(caught);
      }
    }
    setError(problem);
    if (problem !== null) document.getElementById(field)?.focus();
  }

  return (
    <form
      className="member-card"
      onSubmit={(e) => {
        e.preventDefault();
        review(date);
      }}
      noValidate
      aria-labelledby={`${id}-title`}
    >
      <h2 id={`${id}-title`}>{heading}</h2>
      <DateField
        id={field}
        label={label}
        hint={hint}
        error={error}
        value={date}
        onChange={setDate}
      />
      <div className="button-row">
        <button type="submit" className="button">
          {submit}
        </button>
        {remove === undefined ? null : (
          <button type="button" className="button button--secondary" onClick={() => review(null)}>
            {remove}
          </button>
        )}
      </div>
    </form>
  );
}

interface StepProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  onDone: (message: string) => void;
}

function RestoreSection({ ctx, member, onDone }: StepProps) {
  const a = t.members.archive;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function restore() {
    setBusy(true);
    setFailed(false);
    try {
      await saveMember(ctx, member, { type: 'member.restored', payload: {} });
      onDone(a.restored(member.data.name));
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="restore-title" className="member-card">
      <h2 id="restore-title">{a.restoreHeading}</h2>
      <p className="notice notice--info">{t.members.detail.archivedNote}</p>
      <p className="field__hint">{a.restoreIntro}</p>
      {failed ? (
        <p role="alert" className="notice notice--error">
          {a.restoreFailed}
        </p>
      ) : null}
      <button type="button" className="button" disabled={busy} onClick={() => void restore()}>
        {busy ? t.common.saving : a.restore}
      </button>
    </section>
  );
}

/**
 * Archive (D30): a member gone for good keeps their balance and history and is hidden from new
 * expenses. The confirm sheet says so, and warns when the balance is not 0.
 */
function ArchiveSection({ ctx, member, self, onDone }: StepProps & { self: boolean }) {
  const a = t.members.archive;
  const [asking, setAsking] = useState(false);
  const name = member.data.name;
  const balance = memberBalance(ctx.state, member.id);
  const amount = formatAmount(Math.abs(balance), ctx.currency);
  return (
    <section aria-labelledby="archive-title" className="member-card">
      <h2 id="archive-title">{a.heading}</h2>
      <p className="field__hint">{self ? a.self : a.intro}</p>
      <button
        type="button"
        className="button button--danger"
        disabled={self}
        onClick={() => setAsking(true)}
      >
        {t.common.archiveMember}
      </button>
      {asking ? (
        <ConfirmSheet
          title={a.title}
          closeLabel={t.common.keepIt}
          name={name}
          amount={balance === 0 ? undefined : amount}
          yes={t.common.archiveMember}
          failed={a.errorFailed}
          onYes={async () => {
            await saveMember(ctx, member, {
              type: 'member.archived',
              payload: { reason: 'manual' },
            });
            onDone(a.saved(name));
          }}
          onClose={() => setAsking(false)}
        >
          <p>{a.summary(name)}</p>
          <p>{a.keepsBalance}</p>
          <p>{a.hidden}</p>
          <p>{a.restoreNote}</p>
          {balance === 0 ? null : (
            <p role="status" className="notice notice--warning">
              {balance < 0 ? a.owes(name, amount) : a.owed(name, amount)}
            </p>
          )}
        </ConfirmSheet>
      ) : null}
    </section>
  );
}
