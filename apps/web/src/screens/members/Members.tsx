import { useRef, useState } from 'react';
import { useNavigate } from '../../app/router';
import type { WhoAreYouState } from '../who-are-you';
import { useWide } from '../../features/layout/wide';
import {
  periodChangeImpact,
  type MemberRecord,
  type PeriodChangeImpact,
  type RosterFlag,
} from '@balance/core';
import {
  IsoDate,
  MAX_MEMBERS_PER_GROUP,
  MAX_YEAR,
  MIN_YEAR,
  normalizeLabel,
  stripForbiddenChars,
  type MemberLinksResponse,
} from '@balance/schema';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PersonRow } from '../../components/PersonRow';
import { AddRow } from '../../components/Card';
import { FormFooter } from '../../components/FormFooter';
import { FieldBlock } from '../../components/FieldBlock';
import { SheetActions } from '../../components/SheetActions';
import { SwapIcon, UsersIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { PageHeader } from '../../components/PageHeader';
import {
  linkOf,
  readSecurityLog,
  useMemberLinks,
  type SecurityLogEntry,
} from '../../features/account/links';
import { formatAmount } from '../../components/money';
import { focusOnMount } from '../../features/layout/focus';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { useAccountsAvailable } from '../../features/instance';
import { useTask } from '../../components/useTask';
import { notSaved, useSubmit } from '../../components/useSubmit';
import {
  addMember,
  changePeriods,
  checkMemberName,
  chooseMember,
  FILTER_FROM,
  joinDateOf,
  filterByName,
  memberTones,
  restoreMember,
  rosterMessage,
  rosterOf,
  statusText,
  type PeriodChange,
} from '../../features/roster';
import { shareGroup } from '../../features/security';
import type { GroupRow } from '../../db/store';
import { formatShortDate, joinNames } from '../../group/format';
import { t } from '../../i18n';
import { ClaimBanner } from '../account/ClaimBanner';
import { MemberDetail } from './MemberDetail';
import { EmptyState } from '../../components/EmptyState';
import { FieldError, Notice } from '../../components/Notice';
import { Toast, useToast } from '../../components/Toast';
import { Panel } from '../../components/Panel';
import '../../styles/badge.css';
import '../../styles/card.css';

type View =
  | { kind: 'list' }
  | { kind: 'member'; id: string; change?: PeriodChange }
  | { kind: 'confirm'; id: string; change: PeriodChange };

const m = t.members;

/** Members screen (F06, board Members): the roster, add, and each member's own screen. */
export function Members() {
  const ctx = useGroupView();
  const [view, setView] = useState<View>({ kind: 'list' });
  const toast = useToast();
  const [problem, setProblem] = useState<string | null>(null);
  const say = (message: string | null) => {
    setProblem(null);
    if (message === null) toast.clear();
    else toast.show(message);
  };
  const links = useMemberLinks(ctx?.group ?? null);
  const accounts = useAccountsAvailable();

  if (ctx === null) {
    return <LoadingScreen title={t.common.members} text={m.loading} />;
  }
  const { group } = ctx;
  const member = view.kind === 'list' ? undefined : ctx.state.members[view.id];
  const toList = (message: string) => {
    say(message);
    setView({ kind: 'list' });
  };
  if (view.kind === 'confirm' && member !== undefined) {
    const back = () => setView({ kind: 'member', id: member.id, change: view.change });
    return (
      <ImpactStep ctx={ctx} member={member} change={view.change} onBack={back} onSaved={toList} />
    );
  }
  if (view.kind === 'member' && member !== undefined) {
    return (
      <MemberDetail
        ctx={ctx}
        member={member}
        group={group}
        links={links}
        change={view.change}
        onBack={() => setView({ kind: 'list' })}
        onReview={(change) => setView({ kind: 'confirm', id: member.id, change })}
        onDone={toList}
      />
    );
  }
  // A member who is gone from the state (after a sync, say) leaves the list showing.
  const everyone = Object.values(ctx.state.members);
  const names = Object.fromEntries(everyone.map((x) => [x.id, x.data.name]));

  const share = () => {
    shareGroup(group, t.balances.shareMessage(group.name))
      .then((result) => {
        say(result === 'copied' ? t.common.linkCopied : null);
        if (result === 'failed') setProblem(m.shareFailed);
      })
      .catch(reportError);
  };

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={t.common.members} backTo="/more" />
      <Notice tone="error" role="alert">
        {problem}
      </Notice>
      <ClaimBanner
        group={group}
        names={names}
        onClaimed={(id) => {
          chooseMember(group.group_id, id).catch(reportError);
          say(t.account.claim.done(names[id] ?? ''));
        }}
      />
      {everyone.length === 1 ? (
        <EmptyState
          icon={<UsersIcon className="icon" />}
          title={m.alone}
          action={
            <button type="button" className="button button--secondary" onClick={share}>
              {t.common.shareLink}
            </button>
          }
        />
      ) : null}
      <MemberLists
        ctx={ctx}
        links={links}
        onOpen={(id) => {
          say(null);
          setView({ kind: 'member', id });
        }}
        onNotice={say}
        onProblem={setProblem}
      />
      {accounts ? <SecurityLog group={group} names={names} /> : null}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

interface MemberListsProps {
  ctx: GroupView;
  links: MemberLinksResponse;
  onOpen: (memberId: string) => void;
  onNotice: (message: string | null) => void;
  /** A failure, shown in the page (red) rather than as a toast. */
  onProblem: (message: string) => void;
}

/** The members, the add row (or the add form in its place), then the archived members. */
function MemberLists({ ctx, links, onOpen, onNotice, onProblem }: MemberListsProps) {
  const today = ctx.today;
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  // What was typed stays when the form is closed and opened again; a member added clears it.
  const [draft, setDraft] = useState({ name: '', moveIn: today });
  const restoring = useTask(notSaved);
  const { active, archived } = rosterOf(ctx.state);
  const tones = memberTones(ctx.state);
  const filtering = active.length + archived.length > FILTER_FROM;
  const filtered = (list: MemberRecord[]) =>
    filtering ? filterByName(list, search, (x) => x.data.name) : list;
  const shown = filtered(active);
  const shownArchived = filtered(archived);

  const restore = (member: MemberRecord) => {
    onNotice(null);
    restoring.run(async () => {
      try {
        await restoreMember(ctx, member);
        onNotice(m.archive.restored(member.data.name));
      } catch {
        onProblem(m.archive.restoreFailed);
      }
    });
  };

  // One row of the roster (board Members): avatar, name and badges, status; it opens the member.
  const row = (member: MemberRecord, status: string) => (
    <PersonRow
      lead={<MemberAvatar name={member.data.name} index={tones.get(member.id) ?? 0} />}
      name={
        <>
          {member.data.name}
          {linkOf(links, member.id) === undefined ? null : (
            <span className="badge">{m.linkedBadge}</span>
          )}
        </>
      }
      sub={status}
      tag={member.id === ctx.memberId ? t.common.thisDevice : undefined}
      chevron
      label={m.manage(member.data.name)}
      onClick={() => onOpen(member.id)}
    />
  );

  return (
    <>
      {filtering ? (
        <FieldBlock id="member-filter" label={t.common.findAMember}>
          {(aria) => (
            <input
              id="member-filter"
              className="input"
              type="search"
              value={search}
              autoComplete="off"
              placeholder={m.filterPlaceholder}
              onChange={(e) => setSearch(e.target.value)}
              {...aria}
            />
          )}
        </FieldBlock>
      ) : null}
      <div className="plain-list">
        <ul aria-label={m.listLabel}>
          {shown.map((member) => (
            <li key={member.id}>{row(member, statusText(member, today))}</li>
          ))}
        </ul>
        {adding ? null : <AddRow label={t.common.addAMember} onClick={() => setAdding(true)} />}
        <ChangeWhoRow />
      </div>
      {filtering && search.trim() !== '' && shown.length + shownArchived.length === 0 ? (
        <p role="status" className="field__hint">
          {t.common.noMatch}
        </p>
      ) : null}
      {adding ? (
        <AddMemberForm
          ctx={ctx}
          names={[...active, ...archived].map((x) => x.data.name)}
          draft={draft}
          onDraft={setDraft}
          onNotice={onNotice}
          onAdded={() => setDraft({ name: '', moveIn: today })}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {shownArchived.length === 0 ? null : (
        <section aria-labelledby="archived-title" className="stack">
          <h2 id="archived-title">{t.common.archived}</h2>
          <ul className="plain-list" aria-label={m.archive.listLabel}>
            {shownArchived.map((member) => (
              <li key={member.id} className="person-row-with-action">
                {row(member, t.common.archived)}
                <button
                  type="button"
                  className="button button--secondary"
                  aria-label={m.archive.restoreShort(member.data.name)}
                  disabled={restoring.busy}
                  onClick={() => restore(member)}
                >
                  {m.archive.restore}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const CHANGE_STATE: WhoAreYouState = { change: true };

/**
 * "Change who you are": this device picks another member ("Who are you?"). On a phone the full
 * screen; on a wide window its page beside the More list.
 */
function ChangeWhoRow() {
  const navigate = useNavigate();
  const wide = useWide();
  return (
    <AddRow
      Icon={SwapIcon}
      label={t.screens.whoAreYou.changeEyebrow}
      onClick={() => {
        const to = wide ? navigate('/more/who') : navigate('/who', { state: CHANGE_STATE });
        Promise.resolve(to).catch(reportError);
      }}
    />
  );
}

interface Draft {
  name: string;
  moveIn: string;
}

interface AddMemberFormProps {
  ctx: GroupView;
  /** Every member's, archived ones too. */
  names: readonly string[];
  draft: Draft;
  onDraft: (draft: Draft) => void;
  onNotice: (message: string | null) => void;
  onAdded: () => void;
  onClose: () => void;
}

/** A name and the day they move in. It opens in place of the add row. */
function AddMemberForm({
  ctx,
  names,
  draft,
  onDraft,
  onNotice,
  onAdded,
  onClose,
}: AddMemberFormProps) {
  const { name, moveIn } = draft;
  const nameRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const atLimit = names.length >= MAX_MEMBERS_PER_GROUP;
  const check = checkMemberName(name, names);
  const dateError = IsoDate.safeParse(moveIn).success ? null : m.add.errorDate;

  const adding = useSubmit(notSaved, () => {
    onNotice(null);
    if (check.error !== null) return nameRef;
    if (dateError !== null || atLimit) return dateRef;
    return async () => {
      const clean = normalizeLabel(name);
      await addMember(ctx, clean, moveIn);
      onNotice(m.add.added(clean));
      onAdded();
      onClose();
    };
  });
  const nameError = !adding.attempted && name === '' ? null : check.error;

  return (
    <form
      className="stack panel members__form"
      onSubmit={adding.onSubmit}
      noValidate
      aria-labelledby="add-member-title"
    >
      <h2 id="add-member-title">{t.common.addAMember}</h2>
      <FieldBlock
        id="member-name"
        label={t.common.name}
        hint={m.add.nameHint}
        error={nameError}
        ask={{ value: name, text: t.common.ask.name }}
        notice={
          check.lookAlike === null
            ? null
            : { id: 'member-name-lookalike', text: m.add.lookAlike(check.lookAlike) }
        }
      >
        {(aria) => (
          <input
            ref={nameRef}
            id="member-name"
            className="input"
            value={name}
            autoComplete="off"
            autoFocus
            onChange={(e) =>
              onDraft({ ...draft, name: stripForbiddenChars(e.target.value, false) })
            }
            {...aria}
          />
        )}
      </FieldBlock>
      <FieldBlock id="member-move-in" label={t.common.joinDate} error={dateError}>
        {(aria) => (
          <input
            ref={dateRef}
            id="member-move-in"
            className="input"
            type="date"
            min={`${MIN_YEAR}-01-01`}
            max={`${MAX_YEAR}-12-31`}
            value={moveIn}
            onChange={(e) => onDraft({ ...draft, moveIn: e.target.value })}
            {...aria}
          />
        )}
      </FieldBlock>
      <FieldError>{atLimit && m.add.errorLimit(MAX_MEMBERS_PER_GROUP)}</FieldError>
      <Notice tone="error" role="alert">
        {adding.problem && m.add.errorFailed}
      </Notice>
      <SheetActions
        primary={{
          label: adding.busy ? t.common.saving : m.add.submit,
          disabled: adding.busy || atLimit,
        }}
        secondary={{ label: t.common.cancel, onClick: onClose }}
      />
    </form>
  );
}

interface ImpactStepProps {
  ctx: GroupView;
  member: MemberRecord;
  change: PeriodChange;
  onBack: () => void;
  onSaved: (message: string) => void;
}

function impactOf(ctx: GroupView, memberId: string, change: PeriodChange) {
  try {
    return periodChangeImpact(ctx.state, memberId, change.periods, ctx.today);
  } catch (error) {
    return error instanceof Error ? error : new Error('impact');
  }
}

/**
 * Confirm step of a period change (F06, 04 Algorithms 6.5): the balance that stays and the
 * expenses that name the member outside the new dates. The log is never rewritten.
 */
function ImpactStep({ ctx, member, change, onBack, onSaved }: ImpactStepProps) {
  const i = t.members.impact;
  const today = ctx.today;
  const saving = useTask<string>(() => t.common.changeNotSaved);
  const busy = saving.busy || saving.state.kind === 'done';
  const name = member.data.name;
  const impact: PeriodChangeImpact | Error = impactOf(ctx, member.id, change);

  const save = () =>
    saving.run(async () => {
      await changePeriods(ctx, member, change.periods);
      onSaved(i.saved(name));
    });

  const { join, leave, rejoin } = change.picks;
  const day = (date: string) => formatShortDate(date, today);
  const summary = [
    join === undefined ? null : i.joins(name, day(join)),
    join !== undefined && join < (joinDateOf(member.data.periods) ?? '')
      ? i.joinsEarlier(name)
      : null,
    leave === undefined ? null : leave === null ? i.leaveRemoved(name) : i.leaves(name, day(leave)),
    rejoin === undefined ? null : i.rejoins(name, day(rejoin)),
  ].filter((line) => line !== null);

  if (impact instanceof Error) {
    return (
      <section aria-labelledby="screen-title" className="stack members">
        <PageHeader title={i.title} titleRef={focusOnMount} onBack={onBack} backWithin />
        <Notice tone="error" role="alert">
          {rosterMessage(impact)}
        </Notice>
        <button type="button" className="button button--secondary" onClick={onBack}>
          {t.common.goBack}
        </button>
      </section>
    );
  }

  const newly = impact.flagged.filter((f) => f.wasActive);
  const earlier = impact.flagged.filter((f) => !f.wasActive);
  const owes = impact.balance < 0;
  const amount = formatAmount(Math.abs(impact.balance), ctx.currency);

  const rows = (flags: readonly RosterFlag[]) => (
    <Panel as="ul" className="card__rows">
      {flags.map((f) => {
        const title = ctx.state.expenses[f.expenseId]?.data.title ?? '?';
        const roles = joinNames(
          f.roles.map((r) => (r === 'payer' ? i.rolePayer : i.roleParticipant)),
        );
        return (
          <li key={f.expenseId} className="card__row">
            {i.flagged(title, formatShortDate(f.expenseDate, today), roles)}
          </li>
        );
      })}
    </Panel>
  );

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={i.title} titleRef={focusOnMount} onBack={onBack} backWithin />
      {summary.map((line) => (
        <p key={line}>{line}</p>
      ))}

      {impact.leavesWithBalance ? (
        <Notice tone="warning" role="status">
          {owes ? i.owes(name, amount) : i.owed(name, amount)}
        </Notice>
      ) : null}

      {impact.flagged.length === 0 ? (
        <p>{i.none}</p>
      ) : (
        <>
          {newly.length > 0 ? (
            <section aria-labelledby="impact-new" className="stack">
              <h2 id="impact-new">{i.newlyOutside(name)}</h2>
              {rows(newly)}
            </section>
          ) : null}
          {earlier.length > 0 ? (
            <section aria-labelledby="impact-earlier" className="stack">
              <h2 id="impact-earlier">{i.alreadyOutside(name)}</h2>
              {rows(earlier)}
            </section>
          ) : null}
          <p className="field__hint">{i.historyNote}</p>
        </>
      )}

      <FormFooter problem={saving.problem}>
        <div className="button-row button-row--fill">
          <button
            type="button"
            className="button button--secondary"
            disabled={busy}
            onClick={onBack}
          >
            {t.common.goBack}
          </button>
          <button type="button" className="button" disabled={busy} onClick={save}>
            {busy ? t.common.saving : i.confirm}
          </button>
        </div>
      </FormFooter>
    </section>
  );
}

/**
 * Account activity of the group (D52), newest first. Every link holder sees it, so no admin action
 * is hidden. Loaded on request only.
 */
function SecurityLog(props: { group: GroupRow; names: Readonly<Record<string, string>> }) {
  const { group, names } = props;
  const l = t.account.log;
  const [entries, setEntries] = useState<SecurityLogEntry[] | null>(null);
  const loading = useTask(notSaved);

  const load = () =>
    loading.run(async () => {
      setEntries(await readSecurityLog(group));
    });

  const nameOf = (id: string | null, fallback: string) =>
    id === null ? fallback : (names[id] ?? t.common.someone);

  return (
    <section aria-labelledby="security-log-title" className="stack">
      <h2 id="security-log-title">{l.heading}</h2>
      <Notice tone="error" role="alert">
        {loading.problem && l.failed}
      </Notice>
      {entries === null ? (
        <button
          type="button"
          className="button button--secondary"
          disabled={loading.busy}
          onClick={load}
        >
          {l.show}
        </button>
      ) : entries.length === 0 ? (
        <p className="field__hint">{l.empty}</p>
      ) : (
        <ul className="card__rows">
          {entries.map((e) => (
            <li key={e.id} className="card__row">
              <span className="field__hint">{e.on}</span>{' '}
              {l.kinds[e.kind](
                nameOf(
                  e.actor_member_id,
                  e.kind === 'reset_done' ? t.common.balance : t.common.someone,
                ),
                nameOf(e.member_id, t.common.someone),
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
