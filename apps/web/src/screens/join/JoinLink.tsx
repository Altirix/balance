import { Link, useLocation, useNavigate } from '../../app/router';
import { useAsyncEffect, useTask } from '../../features/layout/task';
import { joinStep, unlockPendingLink, type JoinStep } from '../../features/security';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { PinEntry } from '../security/PinEntry';

/** Why the screen stays: the link is wrong, the server did not answer, or the group has a PIN. */
type Stop = Exclude<JoinStep, { kind: 'go' }>['kind'];

/**
 * A group link lands on `/g`. The token is already in IndexedDB (app/link-token.ts).
 * This screen checks the link, pulls the log, then goes to "Who are you" or the group. When the
 * group has a PIN (D03) it asks for the PIN first, then tries again with the grant it got.
 * Errors show plain text only: no status code, no server text.
 */
export function JoinLink() {
  const navigate = useNavigate();
  const { key } = useLocation();
  // A join that threw has no answer to show: it reads as no answer from the server.
  const join = useTask<Stop>(() => 'unreachable');
  const attempt = (signal?: AbortSignal) =>
    join.run(async () => {
      const next = await joinStep();
      if (signal?.aborted === true) return;
      if (next.kind !== 'go') return next.kind;
      await navigate(next.to, { replace: true });
    });
  useAsyncEffect((signal) => attempt(signal), [key]);

  const s = t.screens.join;
  if (join.problem === 'pin') {
    return (
      <PinEntry
        body={t.security.unlock.body}
        submit={(pin) => unlockPendingLink(pin)}
        onUnlocked={() => attempt()}
      />
    );
  }
  if (join.problem === null) {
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
  const unreachable = join.problem === 'unreachable';
  return (
    <section aria-labelledby="screen-title" className="stack">
      <div>
        <PageHeader title={unreachable ? s.unreachableTitle : s.invalidTitle} />
        <p role="alert">{unreachable ? s.unreachableBody : s.invalidBody}</p>
      </div>
      <div className="button-row">
        {unreachable ? (
          <button type="button" className="button" onClick={() => attempt()}>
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
