import { t } from '../i18n';
import { applyPendingUpdate, dismissUpdate, pwaState } from '../state/pwa';

/** Prompt-style update. Nothing reloads until the member taps "Update now". */
export function UpdateBanner() {
  const { updateReady } = pwaState.use();
  if (!updateReady) return null;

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
