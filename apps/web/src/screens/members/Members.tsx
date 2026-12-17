import { useState, type FormEvent, type ReactNode } from 'react';
import type { MemberRecord } from '@balance/core';
import { IsoDate, MAX_MEMBERS_PER_GROUP, normalizeLabel } from '@balance/schema';
import { ActionRow, AddRow, Rows } from '../../components/Card';
import { MemberAvatar } from '../../components/MemberAvatar';
import { Field } from '../../components/Field';
import { UsersIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { PageHeader } from '../../components/PageHeader';
import { setSelectedMember } from '../../db/identity';
import { linkOf, useMemberLinks } from '../../features/account/links';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { useAccountsAvailable } from '../../features/instance';
import {
  FILTER_FROM,
  filterByName,
  memberStatus,
  rosterOf,
  type PeriodChange,
} from '../../features/roster';
import { dateInZone } from '../../group/events';
import { memberTones } from '../../group/local';
import { addMember, saveMember } from '../../group/queue';
import { useGroupSession } from '../../group/session';
import { shareGroupLink } from '../../group/share';
import { t } from '../../i18n';
import { ClaimBanner } from '../account/ClaimBanner';
import { ImpactStep } from './ImpactStep';
import { MemberDetail } from './MemberDetail';
import { checkMemberName, DateField, NameField, statusText } from './parts';
import { SecurityLog } from './SecurityLog';
import { EmptyState } from '../../components/EmptyState';
import { FieldError, Notice } from '../../components/Notice';
import { Toast, useToast } from '../../components/Toast';

type View =
  | { kind: 'list' }
  | { kind: 'member'; id: string; change?: PeriodChange }
  | { kind: 'confirm'; id: string; change: PeriodChange };

/** Members screen (F06, board Members): the roster, add, and each member's own screen. */
export function Members() {
  const ctx = useExpenseScreenContext();
  const session = useGroupSession();
  const [view, setView] = useState<View>({ kind: 'list' });
  const toast = useToast();
  const [problem, setProblem] = useState<string | null>(null);
  const say = (message: string | null) => {
    setProblem(null);
    if (message === null) toast.clear();
    else toast.show(message);
  };
  const links = useMemberLinks(session.status === 'ready' ? session.group : null);
  const accounts = useAccountsAvailable();

  if (ctx === null || session.status !== 'ready') {
    return <LoadingScreen title={t.common.members} text={t.members.loading} />;
  }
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
        group={session.group}
        links={links}
        change={view.change}
        onBack={() => setView({ kind: 'list' })}
        onReview={(change) => setView({ kind: 'confirm', id: member.id, change })}
        onDone={toList}
      />
    );
  }
  // A member who is gone from the state (after a sync, say) leaves the list showing.
  const { active, archived } = rosterOf(ctx.state);
  const everyone = [...active, ...archived];
  const names = Object.fromEntries(everyone.map((x) => [x.id, x.data.name]));
  const tones = memberTones(ctx.state);
  const today = dateInZone(ctx.timeZone);
  const open = (id: string) => {
    say(null);
    setView({ kind: 'member', id });
  };
  const row = (m: MemberRecord, status: string) => (
    <MemberRow
      member={m}
      tone={tones.get(m.id) ?? 0}
      you={m.id === ctx.memberId}
      linked={linkOf(links, m.id) !== undefined}
      status={status}
      onOpen={open}
    />
  );

  async function share() {
    const g = session.status === 'ready' ? session.group : null;
    if (g === null) return;
    const result = await shareGroupLink(
      g.group_id,
      g.token,
      g.name,
      t.balances.shareMessage(g.name),
    );
    say(result === 'copied' ? t.common.linkCopied : null);
    if (result === 'failed') setProblem(t.members.shareFailed);
  }

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={t.common.members} backTo="/more" />
      <Notice tone="error" role="alert">
        {problem}
      </Notice>
      <ClaimBanner
        group={session.group}
        names={names}
        onClaimed={(id) => {
          void setSelectedMember(session.group.group_id, id);
          say(t.account.claim.done(names[id] ?? ''));
        }}
      />
      {everyone.length === 1 ? (
        <EmptyState
          icon={<UsersIcon className="icon" />}
          title={t.members.alone}
          action={
            <button type="button" className="button button--secondary" onClick={() => void share()}>
              {t.common.shareLink}
            </button>
          }
        />
      ) : null}
      <MemberLists
        everyone={everyone.length}
        active={active}
        archived={archived}
        today={today}
        row={row}
        ctx={ctx}
        names={everyone.map((x) => x.data.name)}
        onNotice={say}
        onProblem={setProblem}
      />
      {accounts ? <SecurityLog group={session.group} names={names} /> : null}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

interface MemberListsProps {
  everyone: number;
  active: MemberRecord[];
  archived: MemberRecord[];
  today: string;
  row: (member: MemberRecord, status: string) => ReactNode;
  ctx: ExpenseScreenContext;
  names: readonly string[];
  onNotice: (message: string | null) => void;
  /** A failure, shown in the page (red) rather than as a toast. */
  onProblem: (message: string) => void;
}

/** The members, the add row (or the add form in its place), then the archived members. */
function MemberLists({
  everyone,
  active,
  archived,
  today,
  row,
  ctx,
  names,
  onNotice,
  onProblem,
}: MemberListsProps) {
  const m = t.members;
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  // What was typed stays when the form is closed and opened again; a member added clears it.
  const [draft, setDraft] = useState<Draft>({ name: '', moveIn: today });
  const [busy, setBusy] = useState<string | null>(null);
  const filtering = everyone > FILTER_FROM;
  const [shown, shownArchived] = [active, archived].map((list) =>
    filtering ? filterByName(list, search, (x) => x.data.name) : list,
  ) as [MemberRecord[], MemberRecord[]];

  async function restore(member: MemberRecord) {
    setBusy(member.id);
    onNotice(null);
    try {
      await saveMember(ctx, member, { type: 'member.restored', payload: {} });
      onNotice(m.archive.restored(member.data.name));
    } catch {
      onProblem(m.archive.restoreFailed);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {filtering ? (
        <Field id="member-filter" label={t.common.findAMember}>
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
        </Field>
      ) : null}
      <div className="split-card">
        <Rows label={m.listLabel}>
          {shown.map((member) => (
            <li key={member.id} className="split-line">
              {row(member, statusText(memberStatus(member, today), today))}
            </li>
          ))}
        </Rows>
        {adding ? null : <AddRow label={t.common.addAMember} onClick={() => setAdding(true)} />}
      </div>
      {filtering && search.trim() !== '' && shown.length + shownArchived.length === 0 ? (
        <p role="status" className="field__hint">
          {t.common.noMatch}
        </p>
      ) : null}
      {adding ? (
        <AddMemberForm
          ctx={ctx}
          names={names}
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
          <div className="split-card">
            <Rows label={m.archive.listLabel}>
              {shownArchived.map((member) => (
                <li key={member.id} className="split-line">
                  {row(member, t.common.archived)}
                  <button
                    type="button"
                    className="button button--secondary"
                    aria-label={m.archive.restoreShort(member.data.name)}
                    disabled={busy !== null}
                    onClick={() => void restore(member)}
                  >
                    {m.archive.restore}
                  </button>
                </li>
              ))}
            </Rows>
          </div>
        </section>
      )}
    </>
  );
}

interface MemberRowProps {
  member: MemberRecord;
  /** Avatar tone: place in join order. */
  tone: number;
  you: boolean;
  /** Linked to an account (D52). */
  linked: boolean;
  status: string;
  onOpen: (memberId: string) => void;
}

/** One row of the roster (board Members): avatar, name and badges, status; the row opens the member. */
function MemberRow({ member, tone, you, linked, status, onOpen }: MemberRowProps) {
  const name = member.data.name;
  return (
    <ActionRow
      lead={<MemberAvatar name={name} index={tone} size="row" />}
      label={
        <>
          {name}
          {you ? <span className="badge">{t.common.you}</span> : null}
          {linked ? <span className="badge">{t.members.linkedBadge}</span> : null}
        </>
      }
      sub={status}
      name={t.members.manage(name)}
      onClick={() => onOpen(member.id)}
    />
  );
}

interface Draft {
  name: string;
  moveIn: string;
}

interface AddMemberFormProps {
  ctx: ExpenseScreenContext;
  /** The names of every member, archived ones too. */
  names: readonly string[];
  draft: Draft;
  onDraft: (draft: Draft) => void;
  onNotice: (message: string | null) => void;
  onAdded: () => void;
  onClose: () => void;
}

/** Add a member: a name and the day they move in. It opens in place of the add row. */
function AddMemberForm({
  ctx,
  names,
  draft,
  onDraft,
  onNotice,
  onAdded,
  onClose,
}: AddMemberFormProps) {
  const m = t.members;
  const { name, moveIn } = draft;
  const setName = (next: string) => onDraft({ ...draft, name: next });
  const setMoveIn = (next: string) => onDraft({ ...draft, moveIn: next });
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const atLimit = names.length >= MAX_MEMBERS_PER_GROUP;
  const check = checkMemberName(name, names);
  const dateError = IsoDate.safeParse(moveIn).success ? null : m.add.errorDate;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(false);
    onNotice(null);
    if (check.error !== null || dateError !== null || atLimit) {
      document.getElementById(check.error !== null ? 'member-name' : 'member-move-in')?.focus();
      return;
    }
    setBusy(true);
    try {
      const clean = normalizeLabel(name);
      await addMember(ctx, clean, moveIn);
      onNotice(m.add.added(clean));
      onAdded();
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="stack card members__form"
      onSubmit={(e) => void submit(e)}
      noValidate
      aria-labelledby="add-member-title"
    >
      <h2 id="add-member-title">{t.common.addAMember}</h2>
      <NameField
        id="member-name"
        name={name}
        hint={m.add.nameHint}
        error={!attempted && name === '' ? null : check.error}
        lookAlike={check.lookAlike}
        autoFocus
        onChange={setName}
      />
      <DateField
        id="member-move-in"
        label={t.common.moveInDate}
        error={dateError}
        value={moveIn}
        onChange={setMoveIn}
      />
      <FieldError>{atLimit && m.add.errorLimit(MAX_MEMBERS_PER_GROUP)}</FieldError>
      <Notice tone="error" role="alert">
        {failed && m.add.errorFailed}
      </Notice>
      <div className="button-row">
        <button type="submit" className="button" disabled={busy || atLimit}>
          {busy ? t.common.saving : m.add.submit}
        </button>
        <button type="button" className="button button--secondary" onClick={onClose}>
          {t.common.cancel}
        </button>
      </div>
    </form>
  );
}
