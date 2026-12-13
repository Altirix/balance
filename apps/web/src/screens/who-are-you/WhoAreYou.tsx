import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { MAX_MEMBER_NAME_LENGTH } from '@balance/schema';
import { setSelectedMember } from '../../db/identity';
import type { GroupRow } from '../../db/schema';
import { dateInZone, deviceTimeZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { activeMembers, addMeToGroup, loadState, type MemberChoice } from '../../group/local';
import { nameProblem } from '../../group/name-check';
import { useGroupSession } from '../../group/session';
import { ChevronRightIcon } from '../../components/icons';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { filterByName, FILTER_FROM } from '../members/filter';
import { lockedForMe, useMemberLinks } from '../../features/account/links';
import { ClaimBanner } from '../account/ClaimBanner';
import { signedIn } from '../../features/account/session';
import './who-are-you.css';

/** Route state that Settings sets so a device with a chosen member can pick again. */
export interface WhoAreYouState {
  change?: boolean;
}

interface MemberList {
  today: string;
  members: MemberChoice[];
}

async function readMembers(groupId: string): Promise<MemberList> {
  const state = await loadState(groupId);
  const today = dateInZone(state.group?.data.time_zone ?? deviceTimeZone());
  return { today, members: activeMembers(state, today) };
}

/**
 * "Who are you?" (D02). Tap a member to store the choice for this device, or add yourself.
 * A device that already has a choice skips this screen, except when Settings sends it here.
 */
export function WhoAreYou() {
  const session = useGroupSession();
  const { state } = useLocation() as { state: WhoAreYouState | null };
  const changing = state?.change === true;

  if (session.status === 'loading') return null;
  if (session.status === 'none') return <Navigate to="/" replace />;
  if (session.status === 'ready' && !changing) return <Navigate to="/group" replace />;
  return <MemberPicker group={session.group} changing={changing} />;
}

function MemberPicker({ group, changing }: { group: GroupRow; changing: boolean }) {
  const navigate = useNavigate();
  const list = useLiveQuery(() => readMembers(group.group_id), [group.group_id]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const s = t.screens.whoAreYou;
  // A member linked to another account is not for this device (D52): it could not write as it.
  const links = useMemberLinks(group);
  useEffect(() => {
    if (adding) nameRef.current?.focus();
  }, [adding]);
  const done = () => void navigate(changing ? '/more/settings' : '/group', { replace: true });

  async function choose(memberId: string) {
    setBusy(true);
    try {
      await setSelectedMember(group.group_id, memberId);
      done();
    } catch {
      setError(s.errorFailed);
      setBusy(false);
    }
  }

  async function addMe(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await addMeToGroup(group.group_id, name);
      done();
    } catch (e) {
      if (e instanceof Error && e.message === 'Invalid member name') {
        setError(
          nameProblem(name, MAX_MEMBER_NAME_LENGTH) === 'chars'
            ? s.errorNameChars
            : s.errorName(MAX_MEMBER_NAME_LENGTH),
        );
      } else {
        setError(s.errorFailed);
      }
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title">
      <p className="eyebrow">{s.opened(group.name)}</p>
      <PageHeader title={s.title} />
      <p className="who__hint">{s.hint}</p>

      <AccountPrompts
        group={group}
        members={list?.members ?? []}
        anyLinked={links.member_links.length > 0}
        onClaimed={(id) => void choose(id)}
      />

      {list && list.members.length > FILTER_FROM ? (
        <div className="field who__filter">
          <label className="field__label" htmlFor="who-filter">
            {s.filterLabel}
          </label>
          <input
            id="who-filter"
            className="input"
            type="search"
            value={query}
            autoComplete="off"
            placeholder={s.filterPlaceholder}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      ) : null}

      {list ? (
        <ul className="who__list" aria-label={s.listLabel}>
          {(list.members.length > FILTER_FROM
            ? filterByName(list.members, query, (x) => x.name)
            : list.members
          ).map((m) => (
            <MemberChoiceButton
              key={m.id}
              member={m}
              today={list.today}
              locked={lockedForMe(links, m.id)}
              busy={busy}
              onChoose={() => void choose(m.id)}
            />
          ))}
        </ul>
      ) : null}
      {list &&
      list.members.length > FILTER_FROM &&
      filterByName(list.members, query, (x) => x.name).length === 0 ? (
        <p role="status" className="field__hint">
          {s.filterNone}
        </p>
      ) : null}

      {adding ? (
        <form className="stack" onSubmit={(e) => void addMe(e)} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="add-me-name">
              {s.nameLabel}
            </label>
            <input
              id="add-me-name"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={MAX_MEMBER_NAME_LENGTH}
              autoComplete="given-name"
              autoCapitalize="words"
              ref={nameRef}
              aria-invalid={error ? true : undefined}
              aria-describedby="add-me-hint"
            />
            <p id="add-me-hint" className="field__hint">
              {s.nameHint}
            </p>
          </div>
          {error ? (
            <p role="alert" className="field__error">
              {error}
            </p>
          ) : null}
          <div className="button-row">
            <button type="submit" className="button" disabled={busy}>
              {s.add}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                setAdding(false);
                setError(null);
              }}
            >
              {s.cancel}
            </button>
          </div>
        </form>
      ) : (
        <>
          <button type="button" className="add-me-button" onClick={() => setAdding(true)}>
            <span className="add-me-button__plus" aria-hidden="true" />
            {s.notListed}
          </button>
          {error ? (
            <p role="alert" className="field__error">
              {error}
            </p>
          ) : null}
        </>
      )}

      <div className="privacy-note">
        <p>{s.onlyDevice}</p>
        <p>{s.changeInSettings}</p>
      </div>
    </section>
  );
}

interface MemberChoiceButtonProps {
  member: MemberChoice;
  today: string;
  /** Linked to another account (D52): this device cannot write as it. */
  locked: boolean;
  busy: boolean;
  onChoose: () => void;
}

function MemberChoiceButton({ member, today, locked, busy, onChoose }: MemberChoiceButtonProps) {
  const s = t.screens.whoAreYou;
  const since = formatShortDate(member.since, today);
  return (
    <li>
      <button
        type="button"
        className="member-button"
        disabled={busy || locked}
        aria-label={locked ? s.memberLocked(member.name) : s.memberLabel(member.name, since)}
        onClick={onChoose}
      >
        <span className="member-button__avatar" aria-hidden="true">
          {[...member.name][0]?.toUpperCase()}
        </span>
        <span className="member-button__text" aria-hidden="true">
          <span className="member-button__name">{member.name}</span>
          <span className="member-button__since">
            {locked ? s.lockedHint : s.memberSince(since)}
          </span>
        </span>
        <ChevronRightIcon className="member-button__chevron" />
      </button>
    </li>
  );
}

interface AccountPromptsProps {
  group: GroupRow;
  members: MemberChoice[];
  /** Some member of the group is linked to an account. */
  anyLinked: boolean;
  onClaimed: (memberId: string) => void;
}

/** A claim link opened on this device, and a way to sign in to pick a linked member (D52). */
function AccountPrompts({ group, members, anyLinked, onClaimed }: AccountPromptsProps) {
  const isSignedIn = signedIn.use();
  return (
    <>
      <ClaimBanner
        group={group}
        names={Object.fromEntries(members.map((x) => [x.id, x.name]))}
        onClaimed={onClaimed}
      />
      {!isSignedIn && anyLinked ? (
        <Link className="button button--secondary" to="/account">
          {t.account.member.linkSignIn}
        </Link>
      ) : null}
    </>
  );
}
