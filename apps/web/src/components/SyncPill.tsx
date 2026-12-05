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

/** Connection state pill (docs/05 section 5). Always has text. Live region announces changes. */
export function SyncPill() {
  const status = useSyncStatus();
  const label = labelFor(status);
  const hint =
    status.kind === 'error'
      ? t.sync.errorHint
      : status.kind === 'offline'
        ? t.sync.offlineHint
        : undefined;

  return (
    <div role="status" aria-label={t.sync.label} data-sync-state={status.kind}>
      {status.kind === 'error' ? (
        <button type="button" className="sync-pill sync-pill--dark" onClick={requestRetry}>
          <span className="sync-pill__body">
            <span className="sync-pill__dot" aria-hidden="true" />
            {label}
          </span>
          <span className="sr-only">{hint}</span>
        </button>
      ) : (
        <span className={`sync-pill sync-pill--${status.kind}`}>
          <span className="sync-pill__dot" aria-hidden="true" />
          {label}
          {hint ? <span className="sr-only">{hint}</span> : null}
        </span>
      )}
    </div>
  );
}
