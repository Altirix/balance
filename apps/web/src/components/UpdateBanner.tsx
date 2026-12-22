import { t } from '../i18n';
import { applyPendingUpdate, dismissUpdate, pwaState, useUpdateToSync } from '../state/pwa';
import { CloseIcon, DownloadIcon, WarningIcon } from './icons';

/** Prompt-style update. Nothing reloads until the member taps "Update". */
export function UpdateBanner() {
  const { updateReady } = pwaState.use();
  const toSync = useUpdateToSync();
  return updateReady ? <UpdateCard toSync={toSync} /> : null;
}

/** `toSync`: this device cannot sync until it updates, so the card stays. */
export function UpdateCard({ toSync }: { toSync: boolean }) {
  const Icon = toSync ? WarningIcon : DownloadIcon;
  return (
    <div className={toSync ? 'update-card update-card--to-sync' : 'update-card'} role="status">
      <Icon className="icon update-card__icon" />
      <p className="update-card__text">{toSync ? t.update.toSync : t.update.ready}</p>
      <button type="button" className="button update-card__apply" onClick={applyPendingUpdate}>
        {t.update.apply}
      </button>
      {toSync ? null : (
        <button
          type="button"
          className="icon-button"
          aria-label={t.update.later}
          onClick={dismissUpdate}
        >
          <CloseIcon className="icon update-card__icon" />
        </button>
      )}
    </div>
  );
}
