import type { EngineStatus } from '../sync/engine';
import { t } from '../i18n';
import { useUpdateToSync } from '../state/pwa';
import {
  requestRetry,
  useSyncEngineStatus,
  useSyncStatus,
  type SyncStatus,
} from '../state/sync-status';

function labelFor(status: SyncStatus): string {
  switch (status.kind) {
    case 'synced':
      return t.sync.synced;
    case 'syncing':
      return t.sync.syncing;
    case 'pending':
      return t.sync.pending(status.count);
    case 'offline':
      // A full device cannot keep new changes offline: that matters more than the count.
      if (status.storageFull) return `${t.sync.offline}, ${t.sync.storageFull}`;
      // Docs 05 flow e: "Offline, 1 change waiting". The count must stay visible offline.
      return status.count > 0
        ? `${t.sync.offline}, ${t.sync.pending(status.count)}`
        : t.sync.offline;
    case 'error':
      return t.sync.error;
  }
}

/** Reason lines by engine problem. A problem with no line shows only "Cannot sync. Retry". */
const REASONS: Partial<Record<NonNullable<EngineStatus['problem']>, string>> = t.sync.reason;

/** The reason of a failed sync, when the engine knows one. */
function reasonFor(engine: EngineStatus | null): string | null {
  if (engine === null) return null;
  if (engine.linkInvalid) return t.sync.reason.link;
  if (engine.pinRequired) return t.sync.reason.pin;
  return engine.problem === null ? null : (REASONS[engine.problem] ?? null);
}

/**
 * Connection state pill (docs/05 section 5, D49). The pill shows only when the group is not
 * synced: offline, syncing, changes waiting, or an error, always with its text. When synced the
 * live region stays, with "Synced" for screen readers only, so the change is still announced.
 */
export function SyncPill() {
  const status = useSyncStatus();
  const reason = reasonFor(useSyncEngineStatus());
  const updateToSync = useUpdateToSync();
  const label = labelFor(status);
  const hint =
    status.kind === 'error'
      ? t.sync.errorHint
      : status.kind === 'offline'
        ? status.storageFull
          ? t.sync.storageFullHint
          : t.sync.offlineHint
        : undefined;

  // The update card says it, with the button that helps.
  if (updateToSync) return null;

  return (
    <div
      role="status"
      aria-label={t.sync.label}
      data-sync-state={status.kind}
      className="sync-pill-wrap"
    >
      {status.kind === 'error' ? (
        <button
          type="button"
          className="text-meta sync-pill sync-pill--dark"
          onClick={requestRetry}
        >
          <span className="text-meta sync-pill__body">
            <span className="sync-pill__dot" aria-hidden="true" />
            {label}
          </span>
          <span className="sr-only">{hint}</span>
        </button>
      ) : status.kind === 'synced' ? (
        <span className="sr-only">{label}</span>
      ) : (
        <span className={`text-meta sync-pill sync-pill--${status.kind}`}>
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
