import { useState, type FormEvent } from 'react';
import type { MemberRecord } from '@balance/core';
import {
  IsoDate,
  MAX_MEMBERS_PER_GROUP,
  MAX_YEAR,
  MIN_YEAR,
  normalizeLabel,
  type MemberLinksResponse,
} from '@balance/schema';
import type { GroupRow } from '../../db/schema';
import { initialOf } from '../../features/expenses/members';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { addMember, memberStatus, restoreMember } from '../../features/roster';
import { dateInZone } from '../../group/events';
import { shareGroupLink } from '../../group/share';
import { Field } from '../../components/Field';
import { ChevronRightIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { Avatar } from '../expenses/fields';
import { filterByName, FILTER_FROM } from './filter';
import { checkMemberName, statusText } from './messages';
import { linkOf } from '../../features/account/links';
import { useAccountsAvailable } from '../../features/instance';
import { setSelectedMember } from '../../db/identity';
import { ClaimBanner } from '../account/ClaimBanner';
import { SecurityLog } from './SecurityLog';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

interface MemberListProps {
  ctx: ExpenseScreenContext;
  group: GroupRow;
  /** Linked members of the group (D52). */
  links: MemberLinksResponse;
  members: MemberRecord[];
  archived: MemberRecord[];
  notice: string | null;
  onNotice: (message: string | null) => void;
  onManage: (memberId: string) => void;
}

/** The roster: every member with a status, then the form to add a member. */
export function MemberList({
  ctx,
  group,
  links,
  members,
  archived,
  notice,
  onNotice,
  onManage,
}: MemberListProps) {
  const m = t.members;
  const today = dateInZone(ctx.timeZone);
  const [restoreBusy, setRestoreBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // What was typed stays when the form is closed and opened again; a member added clears it.
  const [draft, setDraft] = useState<MemberDraft>({ name: '', moveIn: today });
  const [query, setQuery] = useState('');

  const everyone = [...members, ...archived];
  const accounts = useAccountsAvailable();
  const names = Object.fromEntries(everyone.map((x) => [x.id, x.data.name]));

  async function share() {
    const result = await shareGroupLink(
      group.group_id,
      group.token,
      group.name,
      t.balances.shareMessage(group.name),
    );
    onNotice(shareNotice(result));
  }

  async function restore(member: MemberRecord) {
    setRestoreBusy(member.id);
    onNotice(null);
    try {
      await restoreMember({ groupId: ctx.groupId, memberId: ctx.memberId }, member);
      onNotice(m.archive.restored(member.data.name));
    } catch {
      onNotice(m.archive.restoreFailed);
    } finally {
      setRestoreBusy(null);
    }
  }

  const filtering = everyone.length > FILTER_FROM;
  const shownMembers = filtering ? filterByName(members, query, (x) => x.data.name) : members;
  const shownArchived = filtering ? filterByName(archived, query, (x) => x.data.name) : archived;
  const nothingFound =
    filtering && query.trim() !== '' && shownMembers.length === 0 && shownArchived.length === 0;

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader
        title={t.common.members}
        backTo="/more"
        action={
          adding ? undefined : (
            <button
              type="button"
              className="button button--secondary page-header__button"
              onClick={() => setAdding(true)}
            >
              {t.common.addAMember}
            </button>
          )
        }
      />

      {notice !== null ? (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      ) : null}

      <ClaimForMember group={group} names={names} onNotice={onNotice} />

      {adding ? (
        <AddMemberForm
          ctx={ctx}
          names={everyone.map((x) => x.data.name)}
          draft={draft}
          onDraft={setDraft}
          onNotice={onNotice}
          onAdded={() => {
            setAdding(false);
            setDraft({ name: '', moveIn: today });
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}

      {everyone.length === 1 ? (
        <div className="empty-state">
          <p className="empty-state__title">{m.alone}</p>
          <button type="button" className="button" onClick={() => void share()}>
            {t.common.shareLink}
          </button>
        </div>
      ) : null}

      {filtering ? <MemberFilter query={query} onQuery={setQuery} /> : null}

      <ul className="member-list" aria-label={m.listLabel}>
        {shownMembers.map((member) => (
          <li key={member.id} className="member-item">
            <MemberButton
              member={member}
              you={member.id === ctx.memberId}
              linked={linkOf(links, member.id) !== undefined}
              status={statusText(memberStatus(member, today), today)}
              onManage={onManage}
            />
          </li>
        ))}
      </ul>
      {nothingFound ? (
        <p role="status" className="field__hint">
          {t.common.noMatch}
        </p>
      ) : null}

      <ArchivedSection
        members={shownArchived}
        restoring={restoreBusy !== null}
        onManage={onManage}
        onRestore={(member) => void restore(member)}
      />

      {accounts ? <SecurityLog group={group} names={names} /> : null}
    </section>
  );
}

/** A claim link this device opened for this group (D52): claim, then act as that member. */
function ClaimForMember({
  group,
  names,
  onNotice,
}: {
  group: GroupRow;
  names: Record<string, string>;
  onNotice: (message: string | null) => void;
}) {
  return (
    <ClaimBanner
      group={group}
      names={names}
      onClaimed={(id) => {
        void setSelectedMember(group.group_id, id);
        onNotice(t.account.claim.done(names[id] ?? ''));
      }}
    />
  );
}

function shareNotice(result: Awaited<ReturnType<typeof shareGroupLink>>): string | null {
  if (result === 'copied') return t.common.linkCopied;
  return result === 'failed' ? t.members.shareFailed : null;
}

function MemberFilter({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  const m = t.members;
  return (
    <Field id="member-filter" label={t.common.findAMember}>
      {(aria) => (
        <input
          id="member-filter"
          className="input"
          type="search"
          value={query}
          autoComplete="off"
          placeholder={m.filterPlaceholder}
          onChange={(e) => onQuery(e.target.value)}
          {...aria}
        />
      )}
    </Field>
  );
}

/** One row of the roster: opens the member. */
function MemberButton({
  member,
  you,
  linked = false,
  status,
  onManage,
}: {
  member: MemberRecord;
  you: boolean;
  /** Linked to an account (D52). */
  linked?: boolean;
  status: string;
  onManage: (memberId: string) => void;
}) {
  const m = t.members;
  return (
    <button
      type="button"
      className="member-row member-row--open"
      aria-label={m.manage(member.data.name)}
      onClick={() => onManage(member.id)}
    >
      <Avatar letter={initialOf(member.data.name)} />
      <span className="member-row__main">
        <span className="member-row__name">
          {member.data.name}
          {you ? <span className="badge">{t.common.you}</span> : null}
          {linked ? <span className="badge">{m.linkedBadge}</span> : null}
        </span>
        <span className="member-row__status">{status}</span>
      </span>
      <ChevronRightIcon className="member-row__chevron" />
    </button>
  );
}

interface AddMemberFormProps {
  ctx: ExpenseScreenContext;
  /** The names of every member, archived ones too. */
  names: readonly string[];
  draft: MemberDraft;
  onDraft: (draft: MemberDraft) => void;
  onNotice: (message: string | null) => void;
  onAdded: () => void;
  onClose: () => void;
}

interface MemberDraft {
  name: string;
  moveIn: string;
}

/** Add a member: a name and the day they move in. */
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
  const nameError = !attempted && name === '' ? null : check.error;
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
      await addMember(
        { groupId: ctx.groupId, memberId: ctx.memberId },
        { name: clean, joinDate: moveIn },
      );
      onNotice(m.add.added(clean));
      onAdded();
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
      <NewNameField name={name} error={nameError} lookAlike={check.lookAlike} onChange={setName} />
      <Field
        id="member-move-in"
        label={t.common.moveInDate}
        hint={m.add.moveInHint}
        error={dateError}
      >
        {(aria) => (
          <input
            id="member-move-in"
            className="input"
            type="date"
            min={MIN_DATE}
            max={MAX_DATE}
            value={moveIn}
            onChange={(e) => setMoveIn(e.target.value)}
            {...aria}
          />
        )}
      </Field>
      {atLimit ? (
        <p role="alert" className="field__error">
          {m.add.errorLimit(MAX_MEMBERS_PER_GROUP)}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {m.add.errorFailed}
        </p>
      ) : null}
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

/** Archived members, each with Restore. */
function ArchivedSection({
  members,
  restoring,
  onManage,
  onRestore,
}: {
  members: readonly MemberRecord[];
  restoring: boolean;
  onManage: (memberId: string) => void;
  onRestore: (member: MemberRecord) => void;
}) {
  const m = t.members;
  if (members.length === 0) return null;
  return (
    <section aria-labelledby="archived-title" className="stack">
      <h2 id="archived-title">{t.common.archived}</h2>
      <ul className="member-list" aria-label={m.archive.listLabel}>
        {members.map((member) => (
          <li key={member.id} className="member-item">
            <MemberButton
              member={member}
              you={false}
              status={t.common.archived}
              onManage={onManage}
            />
            <button
              type="button"
              className="button"
              aria-label={m.archive.restoreShort(member.data.name)}
              disabled={restoring}
              onClick={() => onRestore(member)}
            >
              {m.archive.restore}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The name of a new member, with its error and a warning for a name that looks the same. */
function NewNameField({
  name,
  error,
  lookAlike,
  onChange,
}: {
  name: string;
  error: string | null;
  lookAlike: string | null;
  onChange: (name: string) => void;
}) {
  const a = t.members.add;
  const describedBy = `member-name-hint${error ? ' member-name-error' : ''}${lookAlike !== null ? ' member-name-lookalike' : ''}`;
  return (
    <div className="field">
      <label className="field__label" htmlFor="member-name">
        {t.common.name}
      </label>
      <input
        id="member-name"
        className="input"
        value={name}
        autoComplete="off"
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      <p id="member-name-hint" className="field__hint">
        {a.nameHint}
      </p>
      {error ? (
        <p id="member-name-error" className="field__error">
          {error}
        </p>
      ) : null}
      {lookAlike !== null ? (
        <p id="member-name-lookalike" role="status" className="notice notice--warning">
          {a.lookAlike(lookAlike)}
        </p>
      ) : null}
    </div>
  );
}
