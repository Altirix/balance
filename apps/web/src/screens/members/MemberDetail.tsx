import { useState, type FormEvent } from 'react';
import type { MemberRecord } from '@balance/core';
import {
  IsoDate,
  MAX_YEAR,
  MIN_YEAR,
  normalizeLabel,
  type MemberLinksResponse,
} from '@balance/schema';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import {
  hasLastDay,
  hasOpenPeriod,
  lastDayOf,
  planLeaveEdit,
  memberStatus,
  planPeriodChange,
  renameMember,
  restoreMember,
  type PeriodChange,
} from '../../features/roster';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { HintedField } from '../../components/HintedField';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import type { GroupRow } from '../../db/schema';
import { lockedForMe } from '../../features/account/links';
import { useAccountsAvailable } from '../../features/instance';
import { AccountSection } from './AccountSection';
import { PaymentHandles } from './PaymentHandles';
import { checkMemberName, rosterMessage, statusText } from './messages';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

interface MemberDetailProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  /** The stored group, for account actions (D51). */
  group: GroupRow;
  /** Linked members of the group (D51). */
  links: MemberLinksResponse;
  onBack: () => void;
  onReview: (change: PeriodChange) => void;
  onArchive: () => void;
  onRestored: (message: string) => void;
}

/** One member: rename, active periods, and the last day or move back in. */
export function MemberDetail({
  ctx,
  member,
  group,
  links,
  onBack,
  onReview,
  onArchive,
  onRestored,
}: MemberDetailProps) {
  const d = t.members.detail;
  const today = dateInZone(ctx.timeZone);
  // Rename and restore share one busy state: one write at a time.
  const [busy, setBusy] = useState(false);
  const archived = member.archived;
  const accounts = useAccountsAvailable();
  // Linked to another person's account: only that person can change the name and details (D51).
  const locked = lockedForMe(links, member.id);

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={member.data.name} onBack={onBack} backLabel={d.back} />
      <p className="member-row__status">{statusText(memberStatus(member, today), today)}</p>

      <RenameForm ctx={ctx} member={member} busy={busy} onBusy={setBusy} locked={locked} />

      {accounts && !archived ? (
        <AccountSection
          group={group}
          member={member}
          links={links}
          self={member.id === ctx.memberId}
        />
      ) : null}

      {archived ? null : (
        <PaymentHandles
          groupId={ctx.groupId}
          authorId={ctx.memberId}
          member={member}
          locked={locked}
        />
      )}

      <section aria-labelledby="periods-title" className="member-card">
        <h2 id="periods-title">{d.periodsHeading}</h2>
        <ul className="card__rows member-periods" aria-label={d.periodLabel}>
          {member.data.periods.map((p) => (
            <li key={p.join_date} className="card__row">
              {d.period(
                formatShortDate(p.join_date, today),
                p.leave_date === null ? null : formatShortDate(p.leave_date, today),
              )}
            </li>
          ))}
        </ul>
      </section>

      {archived ? (
        <RestoreSection
          ctx={ctx}
          member={member}
          busy={busy}
          onBusy={setBusy}
          onRestored={onRestored}
        />
      ) : (
        <>
          {hasLastDay(member.data.periods) ? (
            <EditLeaveForm member={member} today={today} onReview={onReview} />
          ) : null}
          <PeriodForm member={member} today={today} onReview={onReview} />
          <ArchiveSection self={member.id === ctx.memberId} onArchive={onArchive} />
        </>
      )}
    </section>
  );
}

interface WriteProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  busy: boolean;
  onBusy: (busy: boolean) => void;
}

function RenameForm({
  ctx,
  member,
  busy,
  onBusy,
  locked,
}: WriteProps & { locked: boolean }) {
  const d = t.members.detail;
  const [name, setName] = useState(member.data.name);
  const [failed, setFailed] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);

  const others = Object.values(ctx.state.members)
    .filter((x) => x.id !== member.id)
    .map((x) => x.data.name);
  const check = checkMemberName(name, others);
  const nameError = !attempted && name === member.data.name ? null : check.error;

  async function rename(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(null);
    setDone(null);
    if (check.error !== null) {
      document.getElementById('rename-field')?.focus();
      return;
    }
    const clean = normalizeLabel(name);
    if (clean === member.data.name) return;
    onBusy(true);
    try {
      await renameMember({ groupId: ctx.groupId, memberId: ctx.memberId }, member, clean);
      setName(clean);
      setDone(d.renamed(clean));
    } catch {
      setFailed(d.errorFailed);
    } finally {
      onBusy(false);
    }
  }

  const describedBy = [
    nameError ? 'rename-error' : null,
    check.lookAlike !== null ? 'rename-lookalike' : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <form
      className="member-card"
      onSubmit={(e) => void rename(e)}
      noValidate
      aria-labelledby="rename-title"
    >
      <h2 id="rename-title">{d.renameHeading}</h2>
      {locked ? <p className="field__hint">{t.account.member.other}</p> : null}
      <div className="field">
        <label className="field__label" htmlFor="rename-field">
          {d.nameLabel}
        </label>
        <input
          id="rename-field"
          className="input"
          value={name}
          autoComplete="off"
          readOnly={locked}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={describedBy || undefined}
        />
        {nameError ? (
          <p id="rename-error" className="field__error">
            {nameError}
          </p>
        ) : null}
        {check.lookAlike !== null ? (
          <p id="rename-lookalike" role="status" className="notice notice--warning">
            {t.members.add.lookAlike(check.lookAlike)}
          </p>
        ) : null}
      </div>
      {failed ? (
        <p role="alert" className="notice notice--error">
          {failed}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="notice notice--success">
          {done}
        </p>
      ) : null}
      {locked ? null : (
        <button type="submit" className="button" disabled={busy}>
          {d.saveName}
        </button>
      )}
    </form>
  );
}

function RestoreSection({
  ctx,
  member,
  busy,
  onBusy,
  onRestored,
}: WriteProps & { onRestored: (message: string) => void }) {
  const a = t.members.archive;
  const [failed, setFailed] = useState(false);

  async function restore() {
    onBusy(true);
    setFailed(false);
    try {
      await restoreMember({ groupId: ctx.groupId, memberId: ctx.memberId }, member);
      onRestored(a.restored(member.data.name));
    } catch {
      setFailed(true);
      onBusy(false);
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
        {busy ? a.restoring : a.restore}
      </button>
    </section>
  );
}

interface ReviewProps {
  member: MemberRecord;
  today: string;
  onReview: (change: PeriodChange) => void;
}

/**
 * Plans a change with core and hands it on for review. A bad date or a refused change shows
 * its message on the field, which takes focus.
 */
function planOrError(
  fieldId: string,
  date: string | null,
  plan: () => PeriodChange,
  onReview: (change: PeriodChange) => void,
): string | null {
  let error: string | null = null;
  if (date !== null && !IsoDate.safeParse(date).success) {
    error = t.members.errors.DATE_INVALID;
  } else {
    try {
      onReview(plan());
    } catch (caught) {
      error = rosterMessage(caught);
    }
  }
  if (error !== null) document.getElementById(fieldId)?.focus();
  return error;
}

/** Change or remove the last day of a member who has one. */
function EditLeaveForm({ member, today, onReview }: ReviewProps) {
  const d = t.members.detail;
  const [date, setDate] = useState(lastDayOf(member.data.periods) ?? today);
  const [error, setError] = useState<string | null>(null);

  const review = (next: string | null) => {
    setError(null);
    setError(planOrError('edit-leave-date', next, () => planLeaveEdit(member, next), onReview));
  };

  return (
    <form
      className="member-card"
      onSubmit={(e) => {
        e.preventDefault();
        review(date);
      }}
      noValidate
      aria-labelledby="edit-leave-title"
    >
      <h2 id="edit-leave-title">{d.editLeaveHeading}</h2>
      <HintedField
        id="edit-leave-date"
        label={d.editLeaveLabel}
        hint={d.editLeaveHint}
        error={error}
      >
        {(aria) => (
          <input
            id="edit-leave-date"
            className="input"
            type="date"
            min={MIN_DATE}
            max={MAX_DATE}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            {...aria}
          />
        )}
      </HintedField>
      <div className="button-row">
        <button type="submit" className="button">
          {d.editLeaveSubmit}
        </button>
        <button type="button" className="button button--secondary" onClick={() => review(null)}>
          {d.removeLeave}
        </button>
      </div>
    </form>
  );
}

/** The last day of a member who is in, or the day a member who left moves back in. */
function PeriodForm({ member, today, onReview }: ReviewProps) {
  const d = t.members.detail;
  const leave = hasOpenPeriod(member.data.periods);
  const kind = leave ? 'leave' : 'rejoin';
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);

  function review(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setError(
      planOrError('period-date', date, () => planPeriodChange(member, kind, date), onReview),
    );
  }

  return (
    <form className="member-card" onSubmit={review} noValidate aria-labelledby="period-title">
      <h2 id="period-title">{leave ? d.leaveHeading : d.rejoinHeading}</h2>
      <HintedField
        id="period-date"
        label={leave ? d.leaveLabel : d.rejoinLabel}
        hint={leave ? d.leaveHint : d.rejoinHint}
        error={error}
      >
        {(aria) => (
          <input
            id="period-date"
            className="input"
            type="date"
            min={MIN_DATE}
            max={MAX_DATE}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            {...aria}
          />
        )}
      </HintedField>
      <button type="submit" className="button">
        {leave ? d.leaveSubmit : d.rejoinSubmit}
      </button>
    </form>
  );
}

function ArchiveSection({ self, onArchive }: { self: boolean; onArchive: () => void }) {
  const a = t.members.archive;
  return (
    <section aria-labelledby="archive-title" className="member-card">
      <h2 id="archive-title">{a.heading}</h2>
      <p className="field__hint">{self ? a.self : a.intro}</p>
      <button type="button" className="button button--danger" disabled={self} onClick={onArchive}>
        {a.button}
      </button>
    </section>
  );
}
