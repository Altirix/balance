import { useState, type FormEvent } from 'react';
import type { MemberRecord } from '@balance/core';
import {
  IsoDate,
  MAX_MEMBER_NAME_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  normalizeLabel,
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
import { nameProblem } from '../../group/name-check';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { PaymentHandles } from './PaymentHandles';
import { lookAlikeMember } from '../../features/roster';
import { rosterMessage, statusText } from './messages';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

interface MemberDetailProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  onBack: () => void;
  onReview: (change: PeriodChange) => void;
  onArchive: () => void;
  onRestored: (message: string) => void;
}

/** One member: rename, active periods, and the last day or move back in. */
export function MemberDetail({
  ctx,
  member,
  onBack,
  onReview,
  onArchive,
  onRestored,
}: MemberDetailProps) {
  const d = t.members.detail;
  const today = dateInZone(ctx.timeZone);
  const open = hasOpenPeriod(member.data.periods);
  const kind = open ? 'leave' : 'rejoin';

  const [name, setName] = useState(member.data.name);
  const [nameFailed, setNameFailed] = useState<string | null>(null);
  const [nameDone, setNameDone] = useState<string | null>(null);
  const [nameAttempted, setNameAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(today);
  const [dateError, setDateError] = useState<string | null>(null);
  const lastDay = lastDayOf(member.data.periods);
  const canEditLeave = hasLastDay(member.data.periods);
  const [editDate, setEditDate] = useState(lastDay ?? today);
  const [editError, setEditError] = useState<string | null>(null);
  const [restoreFailed, setRestoreFailed] = useState(false);

  const problem = nameProblem(name, MAX_MEMBER_NAME_LENGTH);
  const wanted = normalizeLabel(name).toLocaleLowerCase();
  const duplicate =
    problem === null &&
    Object.values(ctx.state.members).some(
      (x) => x.id !== member.id && x.data.name.toLocaleLowerCase() === wanted,
    );
  const lookAlike =
    problem === null && !duplicate
      ? lookAlikeMember(
          name,
          Object.values(ctx.state.members)
            .filter((x) => x.id !== member.id)
            .map((x) => x.data.name),
        )
      : null;
  const nameError =
    !nameAttempted && name === member.data.name
      ? null
      : problem === 'chars'
        ? t.members.add.errorChars
        : problem !== null
          ? t.members.add.errorName(MAX_MEMBER_NAME_LENGTH)
          : duplicate
            ? t.members.add.errorDuplicate
            : null;

  async function rename(event: FormEvent) {
    event.preventDefault();
    setNameAttempted(true);
    setNameFailed(null);
    setNameDone(null);
    if (problem !== null || duplicate) {
      document.getElementById('rename-field')?.focus();
      return;
    }
    const clean = normalizeLabel(name);
    if (clean === member.data.name) return;
    setBusy(true);
    try {
      await renameMember({ groupId: ctx.groupId, memberId: ctx.memberId }, member, clean);
      setName(clean);
      setNameDone(d.renamed(clean));
    } catch {
      setNameFailed(d.errorFailed);
    } finally {
      setBusy(false);
    }
  }

  function review(event: FormEvent) {
    event.preventDefault();
    setDateError(null);
    if (!IsoDate.safeParse(date).success) {
      setDateError(t.members.errors.DATE_INVALID);
      document.getElementById('period-date')?.focus();
      return;
    }
    try {
      onReview(planPeriodChange(member, kind, date));
    } catch (error) {
      setDateError(rosterMessage(error));
      document.getElementById('period-date')?.focus();
    }
  }

  function reviewLeaveEdit(next: string | null) {
    setEditError(null);
    if (next !== null && !IsoDate.safeParse(next).success) {
      setEditError(t.members.errors.DATE_INVALID);
      document.getElementById('edit-leave-date')?.focus();
      return;
    }
    try {
      onReview(planLeaveEdit(member, next));
    } catch (error) {
      setEditError(rosterMessage(error));
      document.getElementById('edit-leave-date')?.focus();
    }
  }

  async function restore() {
    setBusy(true);
    setRestoreFailed(false);
    try {
      await restoreMember({ groupId: ctx.groupId, memberId: ctx.memberId }, member);
      onRestored(t.members.archive.restored(member.data.name));
    } catch {
      setRestoreFailed(true);
      setBusy(false);
    }
  }

  const status = statusText(memberStatus(member, today), today);
  const archived = member.archived;
  const hint = kind === 'leave' ? d.leaveHint : d.rejoinHint;

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={member.data.name} onBack={onBack} backLabel={d.back} />
      <p className="member-row__status">{status}</p>

      <form
        className="member-card"
        onSubmit={(e) => void rename(e)}
        noValidate
        aria-labelledby="rename-title"
      >
        <h2 id="rename-title">{d.renameHeading}</h2>
        <div className="field">
          <label className="field__label" htmlFor="rename-field">
            {d.nameLabel}
          </label>
          <input
            id="rename-field"
            className="input"
            value={name}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={
              [nameError ? 'rename-error' : null, lookAlike !== null ? 'rename-lookalike' : null]
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
          {nameError ? (
            <p id="rename-error" className="field__error">
              {nameError}
            </p>
          ) : null}
          {lookAlike !== null ? (
            <p id="rename-lookalike" role="status" className="notice notice--warning">
              {t.members.add.lookAlike(lookAlike)}
            </p>
          ) : null}
        </div>
        {nameFailed ? (
          <p role="alert" className="notice notice--error">
            {nameFailed}
          </p>
        ) : null}
        {nameDone ? (
          <p role="status" className="notice notice--success">
            {nameDone}
          </p>
        ) : null}
        <button type="submit" className="button" disabled={busy}>
          {d.saveName}
        </button>
      </form>

      {archived ? null : (
        <PaymentHandles groupId={ctx.groupId} authorId={ctx.memberId} member={member} />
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
        <section aria-labelledby="restore-title" className="member-card">
          <h2 id="restore-title">{t.members.archive.restoreHeading}</h2>
          <p className="notice notice--info">{d.archivedNote}</p>
          <p className="field__hint">{t.members.archive.restoreIntro}</p>
          {restoreFailed ? (
            <p role="alert" className="notice notice--error">
              {t.members.archive.restoreFailed}
            </p>
          ) : null}
          <button type="button" className="button" disabled={busy} onClick={() => void restore()}>
            {busy ? t.members.archive.restoring : t.members.archive.restore}
          </button>
        </section>
      ) : null}

      {!archived && canEditLeave ? (
        <form
          className="member-card"
          onSubmit={(e) => {
            e.preventDefault();
            reviewLeaveEdit(editDate);
          }}
          noValidate
          aria-labelledby="edit-leave-title"
        >
          <h2 id="edit-leave-title">{d.editLeaveHeading}</h2>
          <div className="field">
            <label className="field__label" htmlFor="edit-leave-date">
              {d.editLeaveLabel}
            </label>
            <input
              id="edit-leave-date"
              className="input"
              type="date"
              min={MIN_DATE}
              max={MAX_DATE}
              value={editDate}
              onChange={(e) => setEditDate(e.target.value)}
              aria-invalid={editError ? true : undefined}
              aria-describedby={`edit-leave-hint${editError ? ' edit-leave-error' : ''}`}
            />
            <p id="edit-leave-hint" className="field__hint">
              {d.editLeaveHint}
            </p>
            {editError ? (
              <p id="edit-leave-error" className="field__error">
                {editError}
              </p>
            ) : null}
          </div>
          <div className="button-row">
            <button type="submit" className="button">
              {d.editLeaveSubmit}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => reviewLeaveEdit(null)}
            >
              {d.removeLeave}
            </button>
          </div>
        </form>
      ) : null}

      {archived ? null : (
        <form className="member-card" onSubmit={review} noValidate aria-labelledby="period-title">
          <h2 id="period-title">{kind === 'leave' ? d.leaveHeading : d.rejoinHeading}</h2>
          <div className="field">
            <label className="field__label" htmlFor="period-date">
              {kind === 'leave' ? d.leaveLabel : d.rejoinLabel}
            </label>
            <input
              id="period-date"
              className="input"
              type="date"
              min={MIN_DATE}
              max={MAX_DATE}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-invalid={dateError ? true : undefined}
              aria-describedby={`period-date-hint${dateError ? ' period-date-error' : ''}`}
            />
            <p id="period-date-hint" className="field__hint">
              {hint}
            </p>
            {dateError ? (
              <p id="period-date-error" className="field__error">
                {dateError}
              </p>
            ) : null}
          </div>
          <button type="submit" className="button">
            {kind === 'leave' ? d.leaveSubmit : d.rejoinSubmit}
          </button>
        </form>
      )}

      {archived ? null : (
        <section aria-labelledby="archive-title" className="member-card">
          <h2 id="archive-title">{t.members.archive.heading}</h2>
          <p className="field__hint">
            {member.id === ctx.memberId ? t.members.archive.self : t.members.archive.intro}
          </p>
          <button
            type="button"
            className="button button--danger"
            disabled={member.id === ctx.memberId}
            onClick={onArchive}
          >
            {t.members.archive.button}
          </button>
        </section>
      )}
    </section>
  );
}
