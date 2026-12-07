import { useSyncEngineStatus } from '../sync/hooks';
import { t } from '../i18n';
import { requestRetry, useSyncStatus, type SyncStatus } from '../state/sync-status';

function labelFor(status: SyncStatus): string {
  switch (status.kind) {
    case 'synced':
      return t.sync.synced;
    case 'syncing':
      return t.sync.syncing;
    case 'pending':
      return t.sync.pending(status.count);
    case 'offline':
      // Docs 05 flow e: "Offline, 1 change waiting". The count must stay visible offline.
      return status.count > 0
        ? `${t.sync.offline}, ${t.sync.pending(status.count)}`
        : t.sync.offline;
    case 'error':
      return t.sync.error;
  }
}

/** The reason of a failed sync, when the engine knows one. */
function reasonFor(engine: ReturnType<typeof useSyncEngineStatus>): string | null {
  if (engine === null) return null;
  if (engine.linkInvalid) return t.sync.reason.link;
  if (engine.pinRequired) return t.sync.reason.pin;
  return engine.problem === null ? null : t.sync.reason[engine.problem];
}

/**
 * Connection state pill (docs/05 section 5). Shown while changes wait, sync, or fail, and offline.
 * Synced is the normal state: it is announced, not shown. Live region announces changes.
 */
export function SyncPill() {
  const status = useSyncStatus();
  const reason = reasonFor(useSyncEngineStatus());
  const label = labelFor(status);
  const hint =
    status.kind === 'error'
      ? t.sync.errorHint
      : status.kind === 'offline'
        ? t.sync.offlineHint
        : undefined;

  return (
    <div
      role="status"
      aria-label={t.sync.label}
      data-sync-state={status.kind}
      className="sync-pill-wrap"
    >
      {status.kind === 'error' ? (
        <button type="button" className="sync-pill sync-pill--dark" onClick={requestRetry}>
          <span className="sync-pill__body">
            <span className="sync-pill__dot" aria-hidden="true" />
            {label}
          </span>
          <span className="sr-only">{hint}</span>
        </button>
      ) : status.kind === 'synced' ? (
        // The normal state shows nothing: only a change in flight, offline, or an error does.
        // Screen readers still hear that the sync finished.
        <span className="sr-only">{label}</span>
      ) : (
        <span className={`sync-pill sync-pill--${status.kind}`}>
          <span className="sync-pill__dot" aria-hidden="true" />
          {label}
          {hint ? <span className="sr-only">{hint}</span> : null}
        </span>
      )}
      {status.kind === 'error' && reason !== null ? (
        <p className="sync-pill__reason">{reason}</p>
      ) : null}
    </div>
  );
}
