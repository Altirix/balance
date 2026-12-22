import type { CurrencyAmount } from '@balance/core';
import { useNavigate } from '../../app/router';
import { AmountHero, Money } from '../../components/AmountHero';
import { BrandMark } from '../../components/BrandMark';
import { ChildLink } from '../../components/ChildLink';
import { FootPage } from '../../components/FootPage';
import { GreetingHero } from '../../components/GreetingHero';
import { ScreenBar } from '../../components/HeaderSlot';
import { ChevronRightIcon, InfoIcon, PlusIcon, RestoreIcon } from '../../components/icons';
import { ThemeToggle } from './ThemeToggle';
import { formatAmount, formatSigned } from '../../components/money';
import { formatMonth, formatWeekdayName } from '../../group/format';
import { openDemo } from '../../features/demo';
import { IMPORT_PATH } from '../../features/import/constants';
import { useDemoAvailable, useGroupCreationClosed } from '../../features/instance';
import {
  openGroup,
  useDeviceGroups,
  type DeviceGroup,
  type DeviceGroups,
} from '../../features/instance/device-groups';
import { directionOf, type Direction } from '../../features/settlements/model';
import { notSaved } from '../../components/useSubmit';
import { useTask } from '../../components/useTask';
import { useWide } from '../../features/layout/wide';
import { t } from '../../i18n';
import '../../styles/split-card.css';
import '../../styles/landing.css';

const s = t.screens.landing;

/**
 * Start screen: the first visit, or this device's groups. The header pill holds the brand and the
 * theme toggle; on desktop "Restore a backup" moves into it, and on a phone with groups it is the
 * list's last row. Where only the operator creates groups
 * (D36), restore is hidden (boards LandingClosed, LandingReturningClosed).
 */
export function Landing() {
  const device = useDeviceGroups();
  const wide = useWide();
  const closed = useGroupCreationClosed();
  const demo = useDemoAvailable();
  // Wait for the server's answer too: Create group and Restore must not show, then vanish.
  if (device === undefined || closed === undefined) return null;
  const returning = device.groups.length > 0;
  const restore = closed ? null : (
    <ChildLink className={wide ? 'landing-bar__restore' : 'landing__restore'} to={IMPORT_PATH}>
      {t.common.restoreABackup}
    </ChildLink>
  );
  return (
    <FootPage
      className={wide ? 'landing landing--wide' : 'landing'}
      wide={wide}
      note={s.openLinkHint}
    >
      <ScreenBar>
        <p className="app-brand landing-bar__brand">
          <BrandMark className="app-brand__mark" />
          <span className="app-brand__name">{t.common.balance}</span>
        </p>
        {wide ? restore : null}
        <ThemeToggle />
      </ScreenBar>
      {returning ? (
        <GroupList {...device} closed={closed} wide={wide} />
      ) : (
        <FirstVisit closed={closed} demo={demo} wide={wide} />
      )}
      {wide || returning ? null : restore}
    </FootPage>
  );
}

/** Boards LandingReturning and LandingDesktopReturning. `closed`: no "Create group" or Restore. */
function GroupList(props: DeviceGroups & { closed: boolean; wide: boolean }) {
  const { groups, total, closed, wide } = props;
  return (
    <div className={wide ? 'landing-groups landing-groups--wide' : 'landing-groups'}>
      <GreetingHero meta={s.onThisDevice(groups.length)} title={s.yourGroups}>
        {total === null ? null : <Total {...total} />}
      </GreetingHero>
      <ul className="plain-list landing-groups__list" aria-label={s.groupsLabel}>
        {groups.map((group) => (
          <li key={group.groupId}>
            <GroupRow group={group} />
          </li>
        ))}
        {closed ? null : (
          <li>
            <ChildLink className="add-row" to="/new">
              <PlusIcon className="icon" />
              {t.common.createGroup}
            </ChildLink>
          </li>
        )}
        {closed || wide ? null : (
          <li>
            <ChildLink className="add-row" to={IMPORT_PATH}>
              <RestoreIcon className="icon" />
              {t.common.restoreABackup}
            </ChildLink>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Over all groups: the words and the colour say which way it goes, so the amount has no sign. */
function Total({ amount, currency }: CurrencyAmount) {
  const tone = directionOf(amount);
  return (
    <AmountHero label={stateText(tone)} tone={tone}>
      <Money text={formatAmount(Math.abs(amount), currency)} />
    </AmountHero>
  );
}

const stateText = (direction: Direction | null) =>
  direction === 'owes' ? s.youOwe : direction === 'owed' ? s.youAreOwed : t.common.settled;

function GroupRow({ group }: { group: DeviceGroup }) {
  const navigate = useNavigate();
  const when = group.lastActivity === null ? null : lastActivityText(group.lastActivity);
  const people = s.people(group.people);

  // The guard of the group screens sends a group without a chosen member to "Who are you".
  async function open() {
    await openGroup(group.groupId);
    await navigate('/group');
  }

  return (
    <a
      className="reach-row landing-group"
      href="/group"
      onClick={(event) => {
        event.preventDefault();
        open().catch(reportError);
      }}
    >
      <span className="landing-group__tile" aria-hidden="true">
        {Array.from(group.name)[0]?.toUpperCase()}
      </span>
      <span className="landing-group__text">
        <span className="landing-group__name">{group.name}</span>
        <span className="text-meta landing-group__meta">
          {when === null || when === '' ? people : s.rowMeta(people, when)}
        </span>
      </span>
      {group.amount === null ? (
        // Board LandingReturningNoName: this device has not picked a name in the group yet.
        <span className="landing-group__who">{t.common.whoAreYou}</span>
      ) : (
        <span className="landing-group__balance" data-direction={group.direction ?? 'settled'}>
          <span className="landing-group__amount">
            {group.amount === 0
              ? formatAmount(0, group.currency)
              : formatSigned(group.amount, group.currency)}
          </span>
          <span className="text-meta landing-group__state">{stateText(group.direction)}</span>
        </span>
      )}
      <ChevronRightIcon className="landing-group__chevron" />
    </a>
  );
}

const number = (i: number) => String(i + 1).padStart(2, '0');

/**
 * Boards Landing, LandingDesktop and LandingClosed (the invite card in place of the actions). The
 * demo stays on a closed server too (D36), under the card.
 */
function FirstVisit(props: { closed: boolean; demo: boolean; wide: boolean }) {
  const { closed, demo, wide } = props;
  if (wide) {
    return (
      <div className="landing-first landing-first--wide">
        <div className="landing-first__main">
          <p className="text-meta text-caps landing__eyebrow">{s.eyebrow}</p>
          <Title />
          <p className="landing__lead">{s.valueStatement}</p>
          <div className="landing-first__actions">
            <Create closed={closed} />
          </div>
          <Points />
        </div>
        <aside className="landing-first__aside">
          <HowItWorks />
          {demo ? <Example /> : null}
        </aside>
      </div>
    );
  }
  return (
    <div className={closed ? 'landing-first landing-first--closed' : 'landing-first'}>
      <Title />
      <p className="landing__lead">{s.valueStatement}</p>
      <Points />
      <div className="landing-first__actions">
        <Create closed={closed} />
        {demo ? <TryDemo withHint /> : null}
      </div>
    </div>
  );
}

function Title() {
  return (
    <h1 id="screen-title" className="landing__title">
      {s.title}
      <em>{s.titleEm}</em>
    </h1>
  );
}

function Points() {
  return (
    <ul className="landing__points" aria-label={s.pointsLabel}>
      {s.points.map((point, i) => (
        <li key={point} className="landing__point">
          <span className="text-meta landing__number" aria-hidden="true">
            {number(i)}
          </span>
          <span className="landing__point-text">{point}</span>
          <svg className="landing__check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </li>
      ))}
    </ul>
  );
}

function Create({ closed }: { closed: boolean }) {
  // Board LandingClosed: one card in place of Create group, Try the demo and Restore.
  if (closed)
    return (
      <div className="landing-invite" role="status">
        <span className="landing-invite__icon" aria-hidden="true">
          <InfoIcon className="landing-invite__svg" />
        </span>
        <span className="landing-invite__text">
          <span className="landing-invite__title">{s.closedTitle}</span>
          <span className="landing-invite__body">{s.creationClosed}</span>
        </span>
      </div>
    );
  return (
    <ChildLink className="button landing__create" to="/new">
      <PlusIcon className="landing__create-icon" />
      {t.common.createGroup}
    </ChildLink>
  );
}

/** Desktop: the four steps. Step "Lock your name" waits for member accounts (D52). */
function HowItWorks() {
  const steps = s.steps.filter((step) => !('needsAccounts' in step));
  return (
    <section className="landing-how" aria-labelledby="landing-how-title">
      <h2 id="landing-how-title" className="text-meta landing-how__title">
        {s.howTitle}
      </h2>
      <ol className="landing-how__steps">
        {steps.map((step, i) => (
          <li key={step.title} className="landing-how__step">
            <span className="text-meta landing__number" aria-hidden="true">
              {number(i)}
            </span>
            <div>
              <p className="landing-how__step-title">{step.title}</p>
              <p className="landing-how__step-body">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Desktop: a drawn example group, then "Try the demo". */
function Example() {
  return (
    <section className="landing-example" aria-label={s.exampleLabel}>
      <div className="landing-example__card">
        <p className="landing-example__head">
          <span className="landing-example__name">{s.exampleName}</span>
          <span className="text-meta">{s.exampleTag}</span>
        </p>
        <ul className="landing-example__rows">
          {s.example.map((m) => (
            <li key={m.name} className="landing-example__row">
              <span className="landing-example__member">{m.name}</span>
              <span
                className="text-amount landing-example__amount"
                data-direction={m.amount < 0 ? 'owes' : 'owed'}
              >
                {formatSigned(m.amount, s.exampleCurrency)}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-meta landing-example__foot">{s.exampleFoot}</p>
      </div>
      <div className="landing-example__demo">
        <TryDemo />
      </div>
    </section>
  );
}

/** "Try the demo": stores the demo link as the pending link, then the join screen opens it. */
function TryDemo({ withHint = false }: { withHint?: boolean }) {
  const d = t.demo.landing;
  const navigate = useNavigate();
  // openDemo never throws: false is no link from the server, which says so.
  const opening = useTask(notSaved);
  // Once open, the join screen takes over: the button stays busy until it shows.
  const busy = opening.busy || opening.state.kind === 'done';

  const open = () =>
    opening.run(async () => {
      if (!(await openDemo())) return true;
      await navigate('/g');
    });

  const button = (
    <button
      type="button"
      className="button button--secondary landing__demo"
      disabled={busy}
      onClick={open}
    >
      {busy ? d.opening : d.open}
    </button>
  );
  const error = opening.problem ? (
    <p role="alert" className="field__error">
      {d.failed}
    </p>
  ) : null;
  if (withHint)
    return (
      <>
        {button}
        <p className="landing__demo-hint">{d.hint}</p>
        {error}
      </>
    );
  return (
    <>
      <p className="landing-example__hint">{d.hint}</p>
      {button}
      {error}
    </>
  );
}

const DAY = 86_400_000;

function localDay(at: Date): number {
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());
}

/** "today", "Thursday" within six days, "1 week ago" up to four weeks, then "Mar 2026". */
function lastActivityText(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const days = Math.round((localDay(now) - localDay(at)) / DAY);
  // The day of `at` on this device, as a calendar date.
  const day = new Date(localDay(at)).toISOString().slice(0, 10);
  if (days <= 0) return t.common.todayText;
  if (days < 7) return formatWeekdayName(day);
  if (days < 28) return s.weeksAgo(Math.floor(days / 7));
  return formatMonth(day);
}
