import { FieldProblems, FieldRow, problemsOf } from '../../components/FieldRow';
import { useState, type ComponentType } from 'react';
import type { MemberRecord } from '@balance/core';
import {
  normalizeLabel,
  stripForbiddenChars,
  type MemberLinksResponse,
  type MemberResetInfo,
} from '@balance/schema';
import { ActionRow, Card, NavRow, PlainRows, Row, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import {
  ArchiveIcon,
  CheckIcon,
  CloseIcon,
  KeyIcon,
  LinkIcon,
  LockIcon,
  RestoreIcon,
  UndoIcon,
} from '../../components/icons';
import { LinkPill } from '../../components/LinkPill';
import { PageHeader } from '../../components/PageHeader';
import type { GroupRow } from '../../db/store';
import {
  lockedForMe,
  makeClaimLink,
  memberAccountView,
  memberActionError,
  runMemberAction,
  type MemberAction,
} from '../../features/account/links';
import { signedIn } from '../../features/account/session';
import { formatAmount } from '../../components/money';
import type { GroupView } from '../../features/settlements/group-view';
import { useAccountsAvailable } from '../../features/instance';
import { useTask } from '../../components/useTask';
import { notSaved } from '../../components/useSubmit';
import {
  archiveMember,
  checkMemberName,
  joinDateOf,
  lastDayOf,
  memberBalance,
  planPeriods,
  renameMember,
  restoreMember,
  rosterMessage,
  statusText,
  type PeriodChange,
  type PeriodPicks,
} from '../../features/roster';
import { formatDateTime, shortDatesFor } from '../../group/format';
import { t } from '../../i18n';
import { DateRow } from '../../components/form/DetailsCard';
import { Notice } from '../../components/Notice';
import { Toast, useToast } from '../../components/Toast';
import '../../styles/details-card.css';
import '../../styles/form-actions.css';
import '../../styles/account.css';
import { PaymentHandles } from './PaymentHandles';

interface MemberDetailProps {
  ctx: GroupView;
  member: MemberRecord;
  group: GroupRow;
  links: MemberLinksResponse;
  /** A date change picked earlier, kept when coming back from its review. */
  change?: PeriodChange;
  onBack: () => void;
  /** Save with a date change goes on to its review step, which saves it. */
  onReview: (change: PeriodChange) => void;
  /** Archived or restored: back to the list with this message. */
  onDone: (message: string) => void;
}

const d = t.members.detail;
const a = t.members.archive;

/**
 * One member (board MemberDetail): a Details card (name typed in place, status, join date, last day),
 * the account, payment details, then archive or restore.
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
      <PageHeader title={member.data.name} onBack={props.onBack} backWithin backLabel={d.back} />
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

type DetailsProps = MemberDetailProps & {
  locked: boolean;
  named: NameDraft;
  /** The date change waiting for Save. */
  picked: PeriodChange | null;
  onPick: (change: PeriodChange) => void;
};

function DetailsCard({ ctx, member, locked, named, picked, onPick }: DetailsProps) {
  const today = ctx.today;
  const { periods } = member.data;
  const joined = joinDateOf(periods);
  const lastDay = lastDayOf(periods);
  const leaving = periods.some((p) => p.leave_date === null);
  const periodDay = shortDatesFor(
    periods.flatMap((p) => (p.leave_date === null ? [p.join_date] : [p.join_date, p.leave_date])),
    today,
  );
  const [errors, setErrors] = useState<Partial<Record<keyof PeriodPicks, string>>>({});
  const { join, leave, rejoin } = picked?.picks ?? {};

  // A join date waits together with a last day or a rejoin; those two replace each other.
  function pick(row: keyof PeriodPicks, picks: PeriodPicks) {
    try {
      onPick(planPeriods(member, { join, ...picks }));
      setErrors({});
    } catch (caught) {
      setErrors({ [row]: rosterMessage(caught) });
    }
  }

  const dateRow = { today, state: ctx.state, emptyText: d.notSet, later: true };
  return (
    <>
      <Card id="details-title" title={d.heading}>
        <Rows>
          {locked ? (
            <Row label={t.common.name} sub={t.account.member.other}>
              <span className="details-card__value member-detail__value">{member.data.name}</span>
            </Row>
          ) : (
            <>
              <FieldRow
                key={named.pointed}
                id="rename-field"
                label={t.common.name}
                value={named.name}
                autoComplete="off"
                placeholder=""
                error={named.error}
                autoFocus={named.pointed > 0}
                onChange={(e) => named.setName(stripForbiddenChars(e.target.value, false))}
              />
              {named.check.lookAlike === null ? null : (
                <li role="status" className="details-card__notice notice notice--warning">
                  {t.members.add.lookAlike(named.check.lookAlike)}
                </li>
              )}
            </>
          )}
          <Row label={t.common.status}>
            <span className="details-card__value member-detail__value">
              {statusText(member, today)}
            </span>
          </Row>
          {/* The date rows below say it all for one period. */}
          {member.archived || periods.length > 1 ? (
            <Row label={d.periodsHeading} className="split-line--wrap">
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
          ) : null}
          {member.archived ? null : (
            <DateRow
              {...dateRow}
              id="join-date"
              label={t.common.joinDate}
              date={join ?? joined ?? ''}
              error={errors.join ?? null}
              onDate={(day) => pick('join', { leave, rejoin, join: day })}
            />
          )}
          {member.archived || (lastDay === null && !leaving) ? null : (
            <DateRow
              {...dateRow}
              id="leave-date"
              label={d.leaveLabel}
              sub={d.leaveSub}
              date={(leave === undefined ? lastDay : leave) ?? ''}
              error={errors.leave ?? null}
              none={
                lastDay === null || leave === null
                  ? undefined
                  : { label: d.removeLeave, onUse: () => pick('leave', { leave: null }) }
              }
              onDate={(day) => pick('leave', { leave: day })}
            />
          )}
          {member.archived || leaving ? null : (
            <DateRow
              {...dateRow}
              id="rejoin-date"
              label={d.rejoinLabel}
              sub={d.rejoinSub}
              date={rejoin ?? ''}
              error={errors.rejoin ?? null}
              onDate={(day) => pick('rejoin', { rejoin: day })}
            />
          )}
        </Rows>
      </Card>
      <FieldProblems
        problems={problemsOf([
          { id: 'rename-field', value: named.name, error: locked ? null : named.error },
          { id: 'join-date', error: errors.join },
          { id: 'leave-date', error: errors.leave },
          { id: 'rejoin-date', error: errors.rejoin },
        ])}
      />
    </>
  );
}

/** The typed name and its check, shared by its row, the problem line and Save. */
function useNameDraft(ctx: GroupView, member: MemberRecord) {
  // How many times Save pointed at the name: each time the field mounts again, focused.
  const [draft, setDraft] = useState({ name: member.data.name, pointed: 0 });
  const others = Object.values(ctx.state.members)
    .filter((x) => x.id !== member.id)
    .map((x) => x.data.name);
  const check = checkMemberName(draft.name, others);
  const changed = normalizeLabel(draft.name) !== member.data.name;
  return {
    ...draft,
    setName: (name: string) => setDraft((x) => ({ ...x, name })),
    point: () => setDraft((x) => ({ ...x, pointed: x.pointed + 1 })),
    check,
    changed,
    error: changed ? check.error : null,
  };
}

type NameDraft = ReturnType<typeof useNameDraft>;

/**
 * The sticky form footer, once the name or a date changed: Save stores the name, then a date
 * change goes on to its review step. A failed save is the red line above it; a saved name a toast.
 */
function SaveChanges(props: {
  ctx: GroupView;
  member: MemberRecord;
  draft: NameDraft;
  change: PeriodChange | null;
  onReview: (change: PeriodChange) => void;
  onSaved: (message: string) => void;
}) {
  const { draft, change } = props;
  const saving = useTask(notSaved);

  function save() {
    saving.reset();
    if (draft.changed && draft.check.error !== null) return draft.point();
    saving.run(async () => {
      if (draft.changed) {
        const clean = normalizeLabel(draft.name);
        await renameMember(props.ctx, props.member, clean);
        draft.setName(clean);
        if (change === null) props.onSaved(d.renamed(clean));
      }
      if (change !== null) props.onReview(change);
    });
  }

  if (!draft.changed && change === null) return null;
  return (
    <div className="form-actions">
      {saving.problem ? (
        <p role="alert" className="text-meta form-actions__problem">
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
  ctx: GroupView;
  member: MemberRecord;
  onDone: (message: string) => void;
}

function RestoreCard({ ctx, member, onDone }: StepProps) {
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
      <p className="notice notice--info">{d.archivedNote}</p>
      <PlainRows>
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
      </PlainRows>
      <Notice tone="error" role="alert">
        {restoring.problem && a.restoreFailed}
      </Notice>
    </>
  );
}

/**
 * Archive (D30): the member keeps their balance and history and is hidden from new expenses. The
 * confirm sheet says so, and warns when the balance is not 0.
 */
function ArchiveRow({ ctx, member, self, onDone }: StepProps & { self: boolean }) {
  const [asking, setAsking] = useState(false);
  const name = member.data.name;
  const balance = memberBalance(ctx.counted, member.id);
  const amount = formatAmount(Math.abs(balance), ctx.currency);
  return (
    <PlainRows>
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
    </PlainRows>
  );
}

const ac = t.account;
const am = ac.member;
const ar = ac.reset;

/** Reset actions sit in the Reset part. */
const ACTIONS: Record<
  MemberAction,
  { label: string; Icon: ComponentType<{ className?: string }>; confirm?: string }
> = {
  link: { label: am.link, Icon: LockIcon },
  'claim-link': { label: am.claimLink, Icon: LinkIcon },
  admin: { label: am.makeAdmin, Icon: KeyIcon },
  'admin/leave': { label: am.leaveAdmin, Icon: KeyIcon },
  unlink: { label: am.unlink, Icon: LockIcon, confirm: am.unlinkConfirm },
  reset: { label: ar.start, Icon: UndoIcon, confirm: ar.startConfirm },
  'reset/vote': { label: ar.vote, Icon: CheckIcon },
  'reset/cancel': { label: ar.cancel, Icon: CloseIcon },
};

const RESET_ACTIONS: readonly MemberAction[] = ['reset', 'reset/vote', 'reset/cancel'];

/** What a running reset says: the votes or the wait, and when it ends. */
function resetLines(reset: MemberResetInfo, me: string | null): string[] {
  const due = reset.due_at;
  const dueText = due === null ? undefined : formatDateTime(due);
  const progress =
    reset.kind === 'timed'
      ? ar.timed
      : `${ar.votes(reset.voters.length, reset.needed)} ${due === null ? ar.voteWait : ''}`.trim();
  return [
    progress,
    ...(dueText === undefined ? [] : [ar.due(dueText)]),
    ...(me !== null && reset.voters.some((id) => id === me) ? [ar.voted] : []),
  ];
}

/**
 * Account card of one member (D52): its link, admin actions, claim links, and the reset. The
 * server checks every action; this card only offers the likely ones. `self`: this device's member.
 */
function AccountSection(props: {
  group: GroupRow;
  member: MemberRecord;
  links: MemberLinksResponse;
  self: boolean;
}) {
  const { group, member, links, self } = props;
  const view = memberAccountView(links, member.id, self, signedIn.use());
  const step = useTask<string>(memberActionError);
  const { busy, problem: error } = step;
  const [claimLink, setClaimLink] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<MemberAction | null>(null);

  const work = (action: MemberAction) => async () => {
    if (action === 'claim-link') setClaimLink(await makeClaimLink(group, member.id));
    else await runMemberAction(group, member.id, action);
  };

  const rows = (actions: MemberAction[]) =>
    actions.map((action) => (
      <li key={action} className="split-line">
        <ActionRow
          Icon={ACTIONS[action].Icon}
          label={ACTIONS[action].label}
          disabled={busy}
          onClick={() =>
            ACTIONS[action].confirm === undefined ? step.run(work(action)) : setConfirming(action)
          }
        />
      </li>
    ));
  const reset = view.link?.reset ?? null;
  const resetActions = view.actions.filter((x) => RESET_ACTIONS.includes(x));
  const [statusLabel, statusSub] = am.status[view.status];

  return (
    <>
      <Card
        id="account-title"
        title={
          <>
            {am.heading}
            {view.isAdmin ? <span className="member-badge">{am.admin}</span> : null}
          </>
        }
      >
        <Rows>
          <li className="split-line account-status">
            <LockIcon className="icon more__row-icon" />
            <span className="split-line__who">
              <span className="split-line__name">{statusLabel}</span>
              <span className="split-line__sub">{statusSub}</span>
            </span>
          </li>
          {view.signIn ? (
            <li className="split-line">
              <NavRow to="/account" Icon={KeyIcon} label={am.linkSignIn} />
            </li>
          ) : null}
          {rows(view.actions.filter((x) => !RESET_ACTIONS.includes(x)))}
        </Rows>
        {error === null ? null : (
          <Notice tone="error" role="alert">
            {error}
          </Notice>
        )}
        {claimLink === null ? null : (
          <LinkPill
            link={claimLink}
            label={am.claimLink}
            copyLabel={am.claimCopy}
            copied={t.common.linkCopied}
            copyFailed={ac.copyFailed}
            hint={am.claimHint}
          />
        )}
        {reset === null && resetActions.length === 0 ? null : (
          <div className="stack" role={view.mine && reset !== null ? 'alert' : undefined}>
            <h3>{ar.heading}</h3>
            {reset === null ? <p className="field__hint">{ar.intro}</p> : null}
            {view.mine && reset !== null ? <Notice tone="warning">{ar.mineWarning}</Notice> : null}
            {reset === null
              ? null
              : resetLines(reset, links.acting_member_id).map((line) => <p key={line}>{line}</p>)}
            <Rows>{rows(resetActions)}</Rows>
          </div>
        )}
        {confirming === null ? null : (
          <ConfirmSheet
            title={ACTIONS[confirming].label}
            closeLabel={t.common.keepIt}
            name={member.data.name}
            yes={ACTIONS[confirming].label}
            failed={ac.errors.failed}
            onYes={() => step.runAsync(work(confirming)).then(() => setConfirming(null))}
            onClose={() => setConfirming(null)}
          >
            <p>{ACTIONS[confirming].confirm}</p>
          </ConfirmSheet>
        )}
      </Card>
      {view.needClaim ? <p className="field__hint">{am.needClaim}</p> : null}
    </>
  );
}
