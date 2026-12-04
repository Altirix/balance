import { t } from '../i18n';
import { applyPendingUpdate, dismissUpdate, pwaState } from '../state/pwa';

/** Prompt-style update. Nothing reloads until the member taps "Update now". */
export function UpdateBanner() {
  const { updateReady, offlineReady } = pwaState.use();
  if (!updateReady && !offlineReady) return null;

  return (
    <div className="update-banner" role="status">
      <p className="update-banner__text">{updateReady ? t.update.ready : t.update.offlineReady}</p>
      {updateReady ? (
        <>
          <button type="button" className="button" onClick={applyPendingUpdate}>
            {t.update.apply}
          </button>
          <button type="button" className="button button--secondary" onClick={dismissUpdate}>
            {t.update.later}
          </button>
        </>
      ) : (
        <button type="button" className="button button--secondary" onClick={dismissUpdate}>
          {t.update.dismiss}
        </button>
      )}
    </div>
  );
}
