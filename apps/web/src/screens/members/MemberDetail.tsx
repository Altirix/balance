import { FieldProblems, FieldRow, problemsOf } from '../../components/FieldRow';
import { useState } from 'react';
import type { MemberRecord } from '@balance/core';
import { normalizeLabel, stripForbiddenChars, type MemberLinksResponse } from '@balance/schema';
import { ActionRow, Card, Row, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ArchiveIcon, RestoreIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import type { GroupRow } from '../../db/schema';
import { lockedForMe } from '../../features/account/links';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { useAccountsAvailable } from '../../features/instance';
import { useTask } from '../../features/layout/task';
import { notSaved } from '../../features/layout/submit';
import {
  archiveMember,
  lastDayOf,
  memberBalance,
  memberStatus,
  planPeriods,
  renameMember,
  restoreMember,
  type PeriodChange,
} from '../../features/roster';
import { dateInZone } from '../../group/events';
import { shortDatesFor } from '../../group/format';
import { t } from '../../i18n';
import { DateRow } from '../../components/form/DetailsCard';
import { Notice } from '../../components/Notice';
import { Toast, useToast } from '../../components/Toast';
import '../../styles/details-card.css';
import '../../styles/form-actions.css';
import { AccountSection } from './AccountSection';
import { checkMemberName, rosterMessage, statusText } from './parts';
import { PaymentHandles } from './PaymentHandles';

interface MemberDetailProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  /** The stored group, for account actions (D52). */
  group: GroupRow;
  /** Linked members of the group (D52). */
  links: MemberLinksResponse;
  /** A date change picked earlier, kept when coming back from its review. */
  change?: PeriodChange;
  onBack: () => void;
  /** Save with a date change: on to its review step, which saves it. */
  onReview: (change: PeriodChange) => void;
  /** Archived or restored: back to the list with this message. */
  onDone: (message: string) => void;
}

/**
 * One member (board MemberDetail): a Details card (name typed in place, status, active periods,
 * last day), the account, payment details, then archive or restore.
 */
export function MemberDetail(props: MemberDetailProps) {
  const { ctx, member, links, onDone } = props;
  const self = member.id === ctx.memberId;
  const accounts = useAccountsAvailable();
  // Linked to another person's account: only that person can change the name and details (D52).
  const locked = lockedForMe(links, member.id);
  const open = !member.archived;
  const toast = useToast();
  const named = useNameDraft(ctx, member);
  // A picked date waits for Save, like the name, so one footer saves the whole card.
  const [change, setChange] = useState<PeriodChange | null>(props.change ?? null);

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader
        title={member.data.name}
        onBack={props.onBack}
        backWithin
        backLabel={t.members.detail.back}
      />
      <DetailsCard {...props} locked={locked} named={named} picked={change} onPick={setChange} />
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
      {open ? (
        <ArchiveRow ctx={ctx} member={member} self={self} onDone={onDone} />
      ) : (
        <RestoreCard ctx={ctx} member={member} onDone={onDone} />
      )}
      {/* Before the footer: the screen ends in it, so it pins to the bottom. */}
      <Toast message={toast.message} onDone={toast.clear} />
      {locked ? null : (
        <SaveChanges
          ctx={ctx}
          member={member}
          draft={named}
          change={change}
          onReview={props.onReview}
          onSaved={toast.show}
        />
      )}
    </section>
  );
}

/** The periods change a date row plans: move out, change or remove the last day, move back in. */
type PeriodKind = PeriodChange['kind'];

function DetailsCard({
  ctx,
  member,
  locked,
  named,
  picked,
  onPick,
}: MemberDetailProps & {
  locked: boolean;
  named: NameDraft;
  /** The date change waiting for Save. */
  picked: PeriodChange | null;
  onPick: (change: PeriodChange) => void;
}) {
  const d = t.members.detail;
  const today = dateInZone(ctx.timeZone);
  const { periods } = member.data;
  const lastDay = lastDayOf(periods);
  const leaving = periods.some((p) => p.leave_date === null);
  const periodDay = shortDatesFor(
    periods.flatMap((p) => (p.leave_date === null ? [p.join_date] : [p.join_date, p.leave_date])),
    today,
  );
  const [errors, setErrors] = useState<Partial<Record<PeriodKind | 'last', string>>>({});

  function review(kind: PeriodKind, date: string | null) {
    // Last day errors show on its row, whether it moves out or changes the day.
    const row = kind === 'rejoin' ? 'rejoin' : 'last';
    try {
      onPick(planPeriods(member, kind, date));
      setErrors({});
    } catch (caught) {
      setErrors({ [row]: rosterMessage(caught) });
    }
  }

  const dateRow = {
    today,
    state: ctx.state,
    emptyText: d.notSet,
    later: true,
  };
  return (
    <>
      <Card id="details-title" title={d.heading}>
        <Rows>
          <NameRow member={member} locked={locked} draft={named} />
          <Row label={t.common.status}>
            <span className="details-card__value member-detail__value">
              {statusText(memberStatus(member, today), today)}
            </span>
          </Row>
          <Row label={d.periodsHeading}>
            <span className="details-card__value member-detail__value member-periods">
              {periods.map((p) => (
                <span key={p.join_date}>
                  {d.period(
                    periodDay(p.join_date),
                    p.leave_date === null ? null : periodDay(p.leave_date),
                  )}
                </span>
              ))}
            </span>
          </Row>
          {member.archived || (lastDay === null && !leaving) ? null : (
            <DateRow
              {...dateRow}
              id="leave-date"
              label={d.leaveLabel}
              sub={d.leaveSub}
              date={
                picked !== null && picked.kind !== 'rejoin' ? (picked.date ?? '') : (lastDay ?? '')
              }
              error={errors.last ?? null}
              none={
                lastDay === null ||
                (picked !== null && picked.kind !== 'rejoin' && picked.date === null)
                  ? undefined
                  : { label: d.removeLeave, onUse: () => review('editLeave', null) }
              }
              onDate={(day) => review(lastDay === null ? 'leave' : 'editLeave', day)}
            />
          )}
          {member.archived || leaving ? null : (
            <DateRow
              {...dateRow}
              id="rejoin-date"
              label={d.rejoinLabel}
              sub={d.rejoinSub}
              date={picked?.kind === 'rejoin' ? (picked.date ?? '') : ''}
              error={errors.rejoin ?? null}
              onDate={(day) => review('rejoin', day)}
            />
          )}
        </Rows>
      </Card>
      <FieldProblems
        problems={problemsOf([
          { id: 'rename-field', value: named.name, error: locked ? null : named.error },
          { id: 'leave-date', error: errors.last },
          { id: 'rejoin-date', error: errors.rejoin },
        ])}
      />
    </>
  );
}

/** The typed name of a member and its check, shared by its row, the problem line and Save. */
function useNameDraft(ctx: ExpenseScreenContext, member: MemberRecord) {
  // What is typed, and how many times Save pointed at it: each time the field mounts again focused.
  const [draft, setDraft] = useState({ name: member.data.name, pointed: 0 });
  const { name, pointed } = draft;
  const setName = (next: string) => setDraft((d) => ({ ...d, name: next }));
  const others = Object.values(ctx.state.members)
    .filter((x) => x.id !== member.id)
    .map((x) => x.data.name);
  const check = checkMemberName(name, others);
  const changed = normalizeLabel(name) !== member.data.name;
  const point = () => setDraft((d) => ({ ...d, pointed: d.pointed + 1 }));
  return { name, setName, pointed, point, check, changed, error: changed ? check.error : null };
}

type NameDraft = ReturnType<typeof useNameDraft>;

/**
 * The name, typed in place; Save is in the form footer once it changed. Someone else's linked
 * member shows the name only (D52).
 */
function NameRow({
  member,
  locked,
  draft,
}: {
  member: MemberRecord;
  locked: boolean;
  draft: NameDraft;
}) {
  const { name, setName, pointed, check } = draft;
  if (locked) {
    return (
      <Row label={t.common.name} sub={t.account.member.other}>
        <span className="details-card__value member-detail__value">{member.data.name}</span>
      </Row>
    );
  }
  return (
    <>
      <FieldRow
        key={pointed}
        id="rename-field"
        label={t.common.name}
        value={name}
        autoComplete="off"
        placeholder=""
        error={draft.error}
        autoFocus={pointed > 0}
        onChange={(e) => setName(stripForbiddenChars(e.target.value, false))}
      />
      {check.lookAlike === null ? null : (
        <li role="status" className="details-card__notice notice notice--warning">
          {t.members.add.lookAlike(check.lookAlike)}
        </li>
      )}
    </>
  );
}

/**
 * The form footer (Shared parts "Sticky form footer"), shown once the name or a date changed:
 * Save stores the name, then a date change goes on to its review step, which saves it. A failed
 * save is the red line above it; a saved name is a toast.
 */
function SaveChanges({
  ctx,
  member,
  draft,
  change,
  onReview,
  onSaved,
}: {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  draft: NameDraft;
  change: PeriodChange | null;
  onReview: (change: PeriodChange) => void;
  onSaved: (message: string) => void;
}) {
  const d = t.members.detail;
  const { name, setName, check, changed } = draft;
  const saving = useTask(notSaved);

  function save() {
    saving.reset();
    if (changed && check.error !== null) {
      draft.point();
      return;
    }
    saving.run(async () => {
      if (changed) {
        const clean = normalizeLabel(name);
        await renameMember(ctx, member, clean);
        setName(clean);
        if (change === null) onSaved(d.renamed(clean));
      }
      if (change !== null) onReview(change);
    });
  }

  if (!changed && change === null) return null;
  return (
    <div className="form-actions">
      {saving.problem ? (
        <p role="alert" className="form-actions__problem">
          {t.common.changeNotSaved}
        </p>
      ) : null}
      <button type="button" className="button button--block" disabled={saving.busy} onClick={save}>
        {t.common.save}
      </button>
    </div>
  );
}

interface StepProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  onDone: (message: string) => void;
}

function RestoreCard({ ctx, member, onDone }: StepProps) {
  const a = t.members.archive;
  const restoring = useTask(notSaved);
  // Once restored, the list shows with the message: the row stays off meanwhile.
  const busy = restoring.busy || restoring.state.kind === 'done';

  const restore = () =>
    restoring.run(async () => {
      await restoreMember(ctx, member);
      onDone(a.restored(member.data.name));
    });

  return (
    <>
      <p className="notice notice--info">{t.members.detail.archivedNote}</p>
      <div className="split-card">
        <Rows>
          <li className="split-line">
            <ActionRow
              Icon={RestoreIcon}
              label={busy ? t.common.saving : a.restore}
              sub={a.restoreIntro}
              name={a.restore}
              disabled={busy}
              End={null}
              onClick={restore}
            />
          </li>
        </Rows>
      </div>
      <Notice tone="error" role="alert">
        {restoring.problem && a.restoreFailed}
      </Notice>
    </>
  );
}

/**
 * Archive (D30): a member gone for good keeps their balance and history and is hidden from new
 * expenses. The confirm sheet says so, and warns when the balance is not 0.
 */
function ArchiveRow({ ctx, member, self, onDone }: StepProps & { self: boolean }) {
  const a = t.members.archive;
  const [asking, setAsking] = useState(false);
  const name = member.data.name;
  const balance = memberBalance(ctx.state, member.id);
  const amount = formatAmount(Math.abs(balance), ctx.currency);
  return (
    <div className="split-card">
      <Rows>
        <li className="split-line">
          <ActionRow
            Icon={ArchiveIcon}
            label={a.heading}
            sub={self ? a.self : a.intro}
            name={t.common.archiveMember}
            danger
            disabled={self}
            onClick={() => setAsking(true)}
          />
        </li>
      </Rows>
      {asking ? (
        <ConfirmSheet
          title={a.title}
          closeLabel={t.common.keepIt}
          name={name}
          amount={balance === 0 ? undefined : amount}
          yes={t.common.archiveMember}
          failed={a.errorFailed}
          onYes={async () => {
            await archiveMember(ctx, member);
            onDone(a.saved(name));
          }}
          onClose={() => setAsking(false)}
        >
          <p>{a.summary(name)}</p>
          <p>{a.keepsBalance}</p>
          <p>{a.hidden}</p>
          <p>{a.restoreNote}</p>
          {balance === 0 ? null : (
            <Notice tone="warning" role="status">
              {balance < 0 ? a.owes(name, amount) : a.owed(name, amount)}
            </Notice>
          )}
        </ConfirmSheet>
      ) : null}
    </div>
  );
}
