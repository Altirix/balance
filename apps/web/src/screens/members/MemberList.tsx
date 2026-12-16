import { useState, type FormEvent } from 'react';
import type { MemberRecord } from '@balance/core';
import {
  IsoDate,
  MAX_MEMBERS_PER_GROUP,
  MAX_MEMBER_NAME_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  normalizeLabel,
} from '@balance/schema';
import type { GroupRow } from '../../db/schema';
import { initialOf } from '../../features/expenses/members';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { addMember, lookAlikeMember, memberStatus, restoreMember } from '../../features/roster';
import { dateInZone } from '../../group/events';
import { nameProblem } from '../../group/name-check';
import { shareGroupLink } from '../../group/share';
import { ChevronRightIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { Avatar } from '../expenses/fields';
import { filterByName, FILTER_FROM } from './filter';
import { statusText } from './messages';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

interface MemberListProps {
  ctx: ExpenseScreenContext;
  group: GroupRow;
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
  members,
  archived,
  notice,
  onNotice,
  onManage,
}: MemberListProps) {
  const m = t.members;
  const today = dateInZone(ctx.timeZone);
  const [name, setName] = useState('');
  const [moveIn, setMoveIn] = useState(today);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');

  const everyone = [...members, ...archived];
  const alone = everyone.length === 1;
  const atLimit = everyone.length >= MAX_MEMBERS_PER_GROUP;

  const problem = nameProblem(name, MAX_MEMBER_NAME_LENGTH);
  const wanted = normalizeLabel(name).toLocaleLowerCase();
  const duplicate =
    problem === null && everyone.some((x) => x.data.name.toLocaleLowerCase() === wanted);
  const lookAlike =
    problem === null && !duplicate
      ? lookAlikeMember(
          name,
          everyone.map((x) => x.data.name),
        )
      : null;
  const nameError =
    !attempted && name === ''
      ? null
      : problem === 'chars'
        ? m.add.errorChars
        : problem !== null
          ? m.add.errorName(MAX_MEMBER_NAME_LENGTH)
          : duplicate
            ? m.add.errorDuplicate
            : null;
  const dateError = IsoDate.safeParse(moveIn).success ? null : m.add.errorDate;

  async function share() {
    const result = await shareGroupLink(
      group.group_id,
      group.token,
      group.name,
      t.balances.shareMessage(group.name),
    );
    onNotice(result === 'copied' ? m.shareCopied : result === 'failed' ? m.shareFailed : null);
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(false);
    onNotice(null);
    if (problem !== null || duplicate || dateError !== null || atLimit) {
      document
        .getElementById(problem !== null || duplicate ? 'member-name' : 'member-move-in')
        ?.focus();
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
      setAdding(false);
      setName('');
      setMoveIn(today);
      setAttempted(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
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
        title={m.title}
        backTo="/more"
        action={
          adding ? undefined : (
            <button
              type="button"
              className="button button--secondary page-header__button"
              onClick={() => setAdding(true)}
            >
              {m.add.open}
            </button>
          )
        }
      />

      {notice !== null ? (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      ) : null}

      {adding ? (
        <form
          className="stack card members__form"
          onSubmit={(e) => void submit(e)}
          noValidate
          aria-labelledby="add-member-title"
        >
          <h2 id="add-member-title">{m.add.heading}</h2>
          <div className="field">
            <label className="field__label" htmlFor="member-name">
              {m.add.name}
            </label>
            <input
              id="member-name"
              className="input"
              value={name}
              autoComplete="off"
              autoFocus
              onChange={(e) => setName(e.target.value)}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={`member-name-hint${nameError ? ' member-name-error' : ''}${lookAlike !== null ? ' member-name-lookalike' : ''}`}
            />
            <p id="member-name-hint" className="field__hint">
              {m.add.nameHint}
            </p>
            {nameError ? (
              <p id="member-name-error" className="field__error">
                {nameError}
              </p>
            ) : null}
            {lookAlike !== null ? (
              <p id="member-name-lookalike" role="status" className="notice notice--warning">
                {m.add.lookAlike(lookAlike)}
              </p>
            ) : null}
          </div>
          <div className="field">
            <label className="field__label" htmlFor="member-move-in">
              {m.add.moveIn}
            </label>
            <input
              id="member-move-in"
              className="input"
              type="date"
              min={MIN_DATE}
              max={MAX_DATE}
              value={moveIn}
              onChange={(e) => setMoveIn(e.target.value)}
              aria-invalid={dateError ? true : undefined}
              aria-describedby={`member-move-in-hint${dateError ? ' member-move-in-error' : ''}`}
            />
            <p id="member-move-in-hint" className="field__hint">
              {m.add.moveInHint}
            </p>
            {dateError ? (
              <p id="member-move-in-error" className="field__error">
                {dateError}
              </p>
            ) : null}
          </div>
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
              {busy ? m.add.saving : m.add.submit}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                setAdding(false);
                setAttempted(false);
                setFailed(false);
              }}
            >
              {m.add.cancel}
            </button>
          </div>
        </form>
      ) : null}

      {alone ? (
        <div className="empty-state">
          <p className="empty-state__title">{m.alone}</p>
          <button type="button" className="button" onClick={() => void share()}>
            {m.shareLink}
          </button>
        </div>
      ) : null}

      {filtering ? (
        <div className="field">
          <label className="field__label" htmlFor="member-filter">
            {m.filterLabel}
          </label>
          <input
            id="member-filter"
            className="input"
            type="search"
            value={query}
            autoComplete="off"
            placeholder={m.filterPlaceholder}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      ) : null}

      <ul className="member-list" aria-label={m.listLabel}>
        {shownMembers.map((member) => {
          const status = statusText(memberStatus(member, today), today);
          return (
            <li key={member.id} className="member-item">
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
                    {member.id === ctx.memberId ? (
                      <span className="badge">{m.youBadge}</span>
                    ) : null}
                  </span>
                  <span className="member-row__status">{status}</span>
                </span>
                <ChevronRightIcon className="member-row__chevron" />
              </button>
            </li>
          );
        })}
      </ul>
      {nothingFound ? (
        <p role="status" className="field__hint">
          {m.filterNone}
        </p>
      ) : null}

      {shownArchived.length > 0 ? (
        <section aria-labelledby="archived-title" className="stack">
          <h2 id="archived-title">{m.archive.listHeading}</h2>
          <ul className="member-list" aria-label={m.archive.listLabel}>
            {shownArchived.map((member) => (
              <li key={member.id} className="member-item">
                <button
                  type="button"
                  className="member-row member-row--open"
                  aria-label={m.manage(member.data.name)}
                  onClick={() => onManage(member.id)}
                >
                  <Avatar letter={initialOf(member.data.name)} />
                  <span className="member-row__main">
                    <span className="member-row__name">{member.data.name}</span>
                    <span className="member-row__status">{m.status.archived}</span>
                  </span>
                  <ChevronRightIcon className="member-row__chevron" />
                </button>
                <button
                  type="button"
                  className="button"
                  aria-label={m.archive.restoreShort(member.data.name)}
                  disabled={restoreBusy !== null}
                  onClick={() => void restore(member)}
                >
                  {m.archive.restore}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
