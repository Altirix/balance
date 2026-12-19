import { useNavigate } from '../../app/router';
import { openDemo } from '../../features/demo';
import { useTask } from '../../features/layout/task';
import { notSaved } from '../../features/layout/submit';
import { formatSigned } from '../../features/currency/format';
import { ChildLink } from '../../components/ChildLink';
import { InfoIcon, PlusIcon } from '../../components/icons';
import { t } from '../../i18n';

const s = t.screens.landing;

const number = (i: number) => String(i + 1).padStart(2, '0');

interface FirstVisitProps {
  /** Only the server operator creates groups (D36). */
  closed: boolean;
  /** The server offers the public demo group. */
  demo: boolean;
  wide: boolean;
}

/**
 * The first visit: boards Landing (phone), LandingDesktop and, on a server where only the operator
 * makes groups, LandingClosed (the invite card in place of the actions). No logo tile: the
 * header pill carries the mark. The demo stays
 * on a closed server too (D36), under the card.
 */
export function FirstVisit({ closed, demo, wide }: FirstVisitProps) {
  if (wide) {
    return (
      <div className="landing-first landing-first--wide">
        <div className="landing-first__main">
          <p className="landing__eyebrow">{s.eyebrow}</p>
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
          <span className="landing__number" aria-hidden="true">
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
      <h2 id="landing-how-title" className="landing-how__title">
        {s.howTitle}
      </h2>
      <ol className="landing-how__steps">
        {steps.map((step, i) => (
          <li key={step.title} className="landing-how__step">
            <span className="landing__number" aria-hidden="true">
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
          <span className="landing-example__tag">{s.exampleTag}</span>
        </p>
        <ul className="landing-example__rows">
          {s.example.map((m) => (
            <li key={m.name} className="landing-example__row">
              <span className="landing-example__member">{m.name}</span>
              <span
                className="landing-example__amount"
                data-direction={m.amount < 0 ? 'owes' : 'owed'}
              >
                {formatSigned(m.amount, s.exampleCurrency)}
              </span>
            </li>
          ))}
        </ul>
        <p className="landing-example__foot">{s.exampleFoot}</p>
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
