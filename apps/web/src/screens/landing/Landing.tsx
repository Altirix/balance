import { Link } from 'react-router-dom';
import { useGroupSession } from '../../group/session';
import { IMPORT_PATH } from '../../features/export/constants';
import { useGroupCreationClosed } from '../../features/instance';
import { t } from '../../i18n';

/**
 * Landing: value statement, privacy promise, "Create group", and the note that a group link
 * opens a group. A device that already has a group also gets a link back to it.
 */
export function Landing() {
  const session = useGroupSession();
  const closed = useGroupCreationClosed();

  return (
    <section aria-labelledby="screen-title" className="stack">
      <div>
        <h1 id="screen-title">{t.screens.landing.title}</h1>
        <p>{t.screens.landing.valueStatement}</p>
        <p className="screen__lead">{t.screens.landing.privacyPromise}</p>
      </div>
      {session.status === 'ready' ? (
        <p>
          <Link className="button button--block" to="/group">
            {t.screens.landing.openGroup(session.group.name)}
          </Link>
        </p>
      ) : null}
      {closed ? (
        <p role="status" className="notice notice--info">
          {t.screens.landing.creationClosed}
        </p>
      ) : (
        <p>
          <Link
            className={`button button--block${session.status === 'ready' ? ' button--secondary' : ''}`}
            to="/new"
          >
            {t.screens.landing.create}
          </Link>
        </p>
      )}
      <p className="screen__lead">{t.screens.landing.openLinkHint}</p>
      {closed ? null : (
        <p>
          <Link to={IMPORT_PATH}>{t.splitwise.landing.restore}</Link>
        </p>
      )}
    </section>
  );
}
