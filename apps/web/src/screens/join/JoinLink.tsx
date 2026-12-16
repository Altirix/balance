import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from '../../app/router';
import { joinFromPendingLink, unlockPendingLink } from '../../group/join';
import { readSession } from '../../group/session';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { PinEntry } from '../security/PinEntry';

type View = 'loading' | 'invalid' | 'unreachable' | 'pin';

/**
 * A group link lands on `/g`. The token is already in IndexedDB (app/link-token.ts).
 * This screen checks the link, pulls the log, then goes to "Who are you" or the group. When the
 * group has a PIN (D03) it asks for the PIN first, then tries again with the grant it got.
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
        case 'deleted':
          void navigate('/deleted', { replace: true });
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
  if (view === 'pin') {
    return (
      <PinEntry
        body={t.security.unlock.body}
        submit={(pin) => unlockPendingLink(pin)}
        onUnlocked={() => setAttempt((n) => n + 1)}
      />
    );
  }
  if (view === 'loading') {
    return (
      <section aria-labelledby="screen-title" aria-busy="true">
        {/* The app bar names the app, so the heading says what is happening. */}
        <PageHeader title={s.loadingTitle} />
        <p role="status" className="screen__lead">
          {s.loading}
        </p>
      </section>
    );
  }
  const unreachable = view === 'unreachable';
  return (
    <section aria-labelledby="screen-title" className="stack">
      <div>
        <PageHeader title={unreachable ? s.unreachableTitle : s.invalidTitle} />
        <p role="alert">{unreachable ? s.unreachableBody : s.invalidBody}</p>
      </div>
      <div className="button-row">
        {unreachable ? (
          <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
            {t.common.tryAgain}
          </button>
        ) : null}
        <Link className={`button${unreachable ? ' button--secondary' : ''}`} to="/">
          {t.common.goToStart}
        </Link>
      </div>
    </section>
  );
}
