import { t } from '../i18n';
import { CloseIcon, InfoIcon } from './icons';
import { applyPendingUpdate, dismissUpdate, pwaState } from '../state/pwa';

/** Prompt-style update. Nothing reloads until the member taps "Update now". */
export function UpdateBanner() {
  const { updateReady, offlineReady } = pwaState.use();
  if (!updateReady && !offlineReady) return null;

  if (!updateReady) {
    // One line: icon, text, close button.
    return (
      <div className="update-banner update-banner--line" role="status">
        <InfoIcon className="icon" />
        <p className="update-banner__text">{t.update.offlineReady}</p>
        <button
          type="button"
          className="icon-button"
          aria-label={t.update.dismiss}
          onClick={dismissUpdate}
        >
          <CloseIcon />
        </button>
      </div>
    );
  }

  return (
    <div className="update-banner" role="status">
      <p className="update-banner__text">{t.update.ready}</p>
      <button type="button" className="button" onClick={applyPendingUpdate}>
        {t.update.apply}
      </button>
      <button type="button" className="button button--secondary" onClick={dismissUpdate}>
        {t.update.later}
      </button>
    </div>
  );
}
