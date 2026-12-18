import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from '../../app/router';
import { useLiveQuery } from '../../db/live';
import { MAX_MEMBER_NAME_LENGTH, stripForbiddenChars } from '@balance/schema';
import { setSelectedMember } from '../../db/identity';
import type { GroupRow } from '../../db/schema';
import { dateInZone, deviceTimeZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { activeMembers, addMeToGroup, loadState, type MemberChoice } from '../../group/local';
import { nameKey, nameProblem } from '../../group/name-check';
import { useGroupSession } from '../../group/session';
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon, SearchIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { InPanel, ScreenBar } from '../../components/HeaderSlot';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { filterByName, FILTER_FROM } from '../../features/roster';
import { lockedForMe, useMemberLinks } from '../../features/account/links';
import { ClaimBanner } from '../account/ClaimBanner';
import { signedIn } from '../../features/account/session';
import { FieldError } from '../../components/Notice';
import './who-are-you.css';

/** Route state that More sets so a device with a chosen member can pick again. */
export interface WhoAreYouState {
  change?: boolean;
}

interface MemberList {
  today: string;
  members: MemberChoice[];
}

const s = t.screens.whoAreYou;
const MORE_PATH = '/more';
/** The screen as a page of More, beside the More list on a wide window (app/routes.tsx). */
const MORE_WHO_PATH = '/more/who';

async function readMembers(groupId: string): Promise<MemberList> {
  const state = await loadState(groupId);
  const today = dateInZone(state.group?.data.time_zone ?? deviceTimeZone());
  return { today, members: activeMembers(state, today) };
}

/** "Ines" from "ines": the typed search, as a name to add. */
function asName(query: string): string {
  const text = query.trim();
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/** "an Ines", "a Marta": the name with its article, for the taken-name message. */
function withArticle(name: string): string {
  return /^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`;
}

/**
 * "Who are you?" (D02; boards Join, JoinAddMe, JoinAddMeError, JoinNoMatch, JoinFromSettings).
 * Tap a member to store the choice for this device, or add yourself. A device that already has a
 * choice skips this screen, except when More sends it here to switch.
 */
export function WhoAreYou() {
  const session = useGroupSession();
  const { state, pathname } = useLocation() as {
    state: WhoAreYouState | null;
    pathname: string;
  };
  // More opens it to switch: with `change`, or as its own page beside the More list (wide window).
  const changing = state?.change === true || pathname === MORE_WHO_PATH;

  if (session.status === 'loading') return null;
  if (session.status === 'none') return <Navigate to="/" replace />;
  if (session.status === 'ready' && !changing) return <Navigate to="/group" replace />;
  return (
    <MemberPicker
      group={session.group}
      changing={changing}
      current={session.status === 'ready' ? session.memberId : null}
    />
  );
}

interface PickerProps {
  group: GroupRow;
  changing: boolean;
  /** The member this device is now, when More opened the screen. */
  current: string | null;
}

function MemberPicker({ group, changing, current }: PickerProps) {
  const navigate = useNavigate();
  const list = useLiveQuery(() => readMembers(group.group_id), [group.group_id]);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  // A member linked to another account is not for this device (D52): it could not write as it.
  const links = useMemberLinks(group);
  const done = () => void navigate(changing ? MORE_PATH : '/group', { replace: true });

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

  const members = list?.members ?? [];
  const searching = members.length > FILTER_FROM;
  const shown = searching ? filterByName(members, query, (m) => m.name) : members;
  const noMatch = searching && query.trim() !== '' && shown.length === 0;
  const me = members.find((m) => m.id === current);

  return (
    <section aria-labelledby="screen-title" className="who">
      <WhoHead
        changing={changing}
        groupName={group.name}
        me={me?.name ?? null}
        count={searching ? members.length : null}
      />

      <AccountPrompts
        group={group}
        members={members}
        anyLinked={links.member_links.length > 0}
        onClaimed={(id) => void choose(id)}
      />

      {searching ? (
        <label className="who__search">
          <SearchIcon className="who__search-icon" />
          <input
            className="who__search-input"
            type="search"
            aria-label={s.filterLabel}
            placeholder={s.filterLabel}
            value={query}
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      ) : null}

      {list ? (
        <>
          {noMatch ? (
            <p role="status" className="who__none">
              {s.filterNone(query.trim())}
            </p>
          ) : null}
          <ul className="who__list" aria-label={t.common.members}>
            {shown.map((m) => (
              <li key={m.id}>
                <MemberRow
                  member={m}
                  since={formatShortDate(m.since, list.today)}
                  current={m.id === current}
                  locked={lockedForMe(links, m.id)}
                  disabled={busy}
                  onChoose={() => void choose(m.id)}
                />
              </li>
            ))}
          </ul>
          {adding !== null ? (
            <AddMe
              key="add"
              groupId={group.group_id}
              members={members}
              initial={adding}
              onCancel={() => setAdding(null)}
              onAdded={done}
            />
          ) : (
            <NotListedRow
              typed={noMatch ? asName(query) : null}
              onOpen={(name) => setAdding(name)}
            />
          )}
          <FieldError>{error}</FieldError>
        </>
      ) : null}

      <p className="who__foot">{changing ? s.footChange : s.foot}</p>
    </section>
  );
}

interface WhoHeadProps {
  changing: boolean;
  groupName: string;
  /** This device's member, when More opened the screen. */
  me: string | null;
  /** Member count, said when the list is long enough for search. */
  count: number | null;
}

/** Eyebrow, "Who are you?" and the hint; from More also "‹ More" in the header. */
function WhoHead({ changing, groupName, me, count }: WhoHeadProps) {
  const hint = [
    changing && me !== null ? s.youAreNow(me) : null,
    count === null ? null : s.people(count),
  ]
    .filter((part) => part !== null)
    .join(' ');
  // Beside the More list (wide window): the panel's bar says what this is, and × closes it.
  const inPanel = useContext(InPanel);
  return (
    <>
      {inPanel ? (
        <PageHeader title={s.changeEyebrow} plainTitle backTo={MORE_PATH} />
      ) : changing ? (
        <ScreenBar>
          <Link className="screen-bar__text-back" to={MORE_PATH} replace>
            <ChevronLeftIcon className="screen-bar__text-back-icon" />
            {t.common.moreText}
          </Link>
        </ScreenBar>
      ) : null}
      <div className="who__head">
        {inPanel ? null : (
          <p className="who__eyebrow">{changing ? s.changeEyebrow : s.opened(groupName)}</p>
        )}
        <h1 id="screen-title" className="who__title">
          {s.titleStart}
          <em>{t.common.you}</em>
          {s.titleEnd}
        </h1>
        {hint === '' ? null : <p className="who__hint">{hint}</p>}
      </div>
    </>
  );
}

interface MemberRowProps {
  member: MemberChoice;
  /** Short join date. */
  since: string;
  /** The member this device is now (opened from More). */
  current: boolean;
  /** Linked to another account (D52): this device cannot write as it. */
  locked: boolean;
  disabled: boolean;
  onChoose: () => void;
}

function MemberRow({ member, since, current, locked, disabled, onChoose }: MemberRowProps) {
  return (
    <button
      type="button"
      className="who-row"
      disabled={disabled || locked}
      aria-label={locked ? s.memberLocked(member.name) : s.memberLabel(member.name, since)}
      onClick={onChoose}
    >
      <MemberAvatar name={member.name} index={member.tone} />
      <span className="who-row__text">
        <span className="who-row__name">{member.name}</span>
        <span className="who-row__sub">{locked ? s.lockedHint : s.memberSince(since)}</span>
      </span>
      {current ? (
        <span className="who-row__tag">{t.common.thisDevice}</span>
      ) : (
        <ChevronRightIcon className="who-row__chevron" />
      )}
    </button>
  );
}

/** "I'm not listed", or with a search that found no one, "Add "Rui" to the group". */
function NotListedRow({ typed, onOpen }: { typed: string | null; onOpen: (name: string) => void }) {
  return (
    <button
      type="button"
      className="who-row who-row--add"
      aria-label={typed === null ? s.notListedLabel : s.addNamedLabel(typed)}
      onClick={() => onOpen(typed ?? '')}
    >
      <span className="who-row__add-tile" aria-hidden="true">
        <PlusIcon className="who-row__add-icon" />
      </span>
      <span className="who-row__text">
        <span className="who-row__name">{typed === null ? s.notListed : s.addNamed(typed)}</span>
        <span className="who-row__sub">{typed === null ? s.notListedSub : s.addNamedSub}</span>
      </span>
      <ChevronRightIcon className="who-row__chevron" />
    </button>
  );
}

interface AddMeProps {
  groupId: string;
  members: MemberChoice[];
  initial: string;
  onCancel: () => void;
  onAdded: () => void;
}

/** The add-me card (boards JoinAddMe, JoinAddMeError): opens in place under the list. */
function AddMe({ groupId, members, initial, onCancel, onAdded }: AddMeProps) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);

  const key = nameKey(name);
  const taken = key === '' ? undefined : members.find((m) => nameKey(m.name) === key);
  const problem = taken ? s.nameTaken(taken.name, withArticle(taken.name)) : error;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (key === '' || taken) return;
    setBusy(true);
    setError(null);
    try {
      await addMeToGroup(groupId, name);
      onAdded();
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
    <form className="add-me" onSubmit={(e) => void submit(e)} noValidate>
      <div className="add-me__head">
        <span className="add-me__avatar" aria-hidden="true">
          {Array.from(name.trim())[0]?.toUpperCase()}
        </span>
        <span className="add-me__title">{s.addTitle}</span>
      </div>
      <label className="add-me__label" htmlFor="add-me-name">
        {t.common.yourName}
      </label>
      <input
        id="add-me-name"
        className="input add-me__input"
        value={name}
        onChange={(e) => {
          setName(stripForbiddenChars(e.target.value, false));
          setError(null);
        }}
        maxLength={MAX_MEMBER_NAME_LENGTH}
        autoComplete="given-name"
        autoCapitalize="words"
        ref={ref}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? 'add-me-note' : undefined}
      />
      {problem ? (
        <p id="add-me-note" role="alert" className="add-me__error">
          {problem}
        </p>
      ) : null}
      <div className="add-me__actions">
        <button
          type="button"
          className="button button--secondary add-me__cancel"
          onClick={onCancel}
        >
          {t.common.cancel}
        </button>
        <button
          type="submit"
          className="button add-me__submit"
          disabled={busy || key === '' || taken !== undefined}
        >
          {s.add}
        </button>
      </div>
    </form>
  );
}

interface AccountPromptsProps {
  group: GroupRow;
  members: MemberChoice[];
  /** Some member of the group is linked to an account. */
  anyLinked: boolean;
  onClaimed: (memberId: string) => void;
}

/**
 * A claim link opened on this device, and a way to sign in to pick a linked member (D52). No board
 * draws these yet: they keep the look they had on main.
 */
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
