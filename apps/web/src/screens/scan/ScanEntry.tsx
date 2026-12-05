import { Link } from 'react-router-dom';
import { SCAN_ROUTE } from '../../features/scan/constants';
import { useScanLimits } from '../../features/scan/status';
import { t } from '../../i18n';

/**
 * "Scan receipt" on the add expense screen. It shows only when the server says the scan is on
 * and this device is online. Off, offline, or no answer yet: nothing shows and there is no error.
 */
export function ScanEntry() {
  const limits = useScanLimits();
  if (limits === null) return null;
  return (
    <div className="scan-entry">
      <Link className="button button--secondary scan-entry__button" to={SCAN_ROUTE}>
        {t.scan.entry.button}
      </Link>
      <p className="field__hint scan-entry__hint">{t.scan.entry.hint}</p>
    </div>
  );
}
