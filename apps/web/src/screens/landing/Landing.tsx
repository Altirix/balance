import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useGroupSession } from '../../group/session';
import { IMPORT_PATH } from '../../features/export/constants';
import { openDemo } from '../../features/demo';
import { useDemoAvailable, useGroupCreationClosed } from '../../features/instance';
import { BrandMark } from '../../components/BrandMark';
import { ChildLink } from '../../components/ChildLink';
import { InfoIcon } from '../../components/icons';
import { t } from '../../i18n';
import '../../styles/landing.css';

const s = t.screens.landing;

/**
 * Landing: the brand mark, what the app does (the one h1), the privacy points, then the actions:
 * "Create group" and restore on an open server, the operator note on a closed one, and the note
 * that a group link opens a group. A device that already has a group also gets a link back to it.
 * The app bar already names the app, so the name is not repeated here. When the server offers
 * the public demo group (D36), "Try the demo" opens it through the normal join flow, open or
 * closed server alike.
 */
export function Landing() {
  const session = useGroupSession();
  const closed = useGroupCreationClosed();
  const hasGroup = session.status === 'ready';
  const demo = useDemoAvailable();

  return (
    <section aria-labelledby="screen-title" className="landing">
      <div className="landing__hero">
        <BrandMark tile className="landing__mark" />
        <h1 id="screen-title" className="landing__title">
          {s.title}
        </h1>
        <p className="landing__lead">{s.valueStatement}</p>
        <ul className="landing__points">
          {s.points.map((point) => (
            <li key={point} className="landing__point">
              <svg
                className="landing__check"
                viewBox="0 0 16 16"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
              {point}
            </li>
          ))}
        </ul>
      </div>

      <div className="landing__actions">
        {hasGroup ? (
          <Link className="button button--block" to="/group">
            {s.openGroup(session.group.name)}
          </Link>
        ) : null}
        {closed ? (
          <div className="notice notice--info notice--icon landing__notice">
            <InfoIcon className="notice__icon" />
            <p role="status" className="notice__body">
              {s.creationClosed}
            </p>
          </div>
        ) : (
          <>
            <Link
              className={`button button--block${hasGroup ? ' button--secondary' : ''}`}
              to="/new"
            >
              {s.create}
            </Link>
            <ChildLink className="landing__restore" to={IMPORT_PATH}>
              {t.splitwise.landing.restore}
            </ChildLink>
          </>
        )}
      </div>

      {demo ? <TryDemo /> : null}

      <p className="landing__hint">{s.openLinkHint}</p>
    </section>
  );
}

/** "Try the demo": stores the demo link as the pending link, then the join screen opens it. */
function TryDemo() {
  const d = t.demo.landing;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function open() {
    setBusy(true);
    setFailed(false);
    if (await openDemo()) {
      void navigate('/g');
      return;
    }
    setBusy(false);
    setFailed(true);
  }

  return (
    <div className="landing__demo stack">
      <button
        type="button"
        className="button button--block button--secondary"
        disabled={busy}
        onClick={() => void open()}
      >
        {busy ? d.opening : d.open}
      </button>
      <p className="field__hint">{d.hint}</p>
      {failed ? (
        <p role="alert" className="field__error">
          {d.failed}
        </p>
      ) : null}
    </div>
  );
}
