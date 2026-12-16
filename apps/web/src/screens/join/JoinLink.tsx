import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { joinFromPendingLink } from '../../group/join';
import { readSession } from '../../group/session';
import { t } from '../../i18n';

type View = 'loading' | 'invalid' | 'unreachable';

/**
 * A group link lands on `/g`. The token is already in IndexedDB (app/link-token.ts).
 * This screen checks the link, pulls the log, then goes to "Who are you" or the group.
 * Errors show plain text only: no status code, no server text.
 */
export function JoinLink() {
  const navigate = useNavigate();
  const { key } = useLocation();
  const [view, setView] = useState<View>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setView('loading');
    void (async () => {
      const result = await joinFromPendingLink();
      if (cancelled) return;
      switch (result.kind) {
        case 'joined':
          void navigate(result.needsMember ? '/who' : '/group', { replace: true });
          return;
        case 'no-link': {
          const session = await readSession();
          if (cancelled) return;
          if (session.status === 'ready') void navigate('/group', { replace: true });
          else if (session.status === 'no-member') void navigate('/who', { replace: true });
          else setView('invalid');
          return;
        }
        default:
          setView(result.kind);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key, attempt, navigate]);

  const s = t.screens.join;
  if (view === 'loading') {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{t.app.name}</h1>
        <p role="status">{s.loading}</p>
      </section>
    );
  }
  const unreachable = view === 'unreachable';
  return (
    <section aria-labelledby="screen-title" className="stack">
      <div>
        <h1 id="screen-title">{unreachable ? s.unreachableTitle : s.invalidTitle}</h1>
        <p role="alert">{unreachable ? s.unreachableBody : s.invalidBody}</p>
      </div>
      <div className="button-row">
        {unreachable ? (
          <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
            {s.retry}
          </button>
        ) : null}
        <Link className={`button${unreachable ? ' button--secondary' : ''}`} to="/">
          {s.home}
        </Link>
      </div>
    </section>
  );
}
