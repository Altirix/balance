import '../../styles/scan.css';
import { Link } from 'react-router-dom';
import { SCAN_ROUTE } from '../../features/scan/constants';
import { t } from '../../i18n';

/**
 * "Scan receipt" on the add expense screen. It always shows (D33): the default scan reads the
 * photo on this device, so it needs no server and no connection once the reader is downloaded.
 * The scan screen says what is missing, if anything.
 */
export function ScanEntry() {
  return (
    <div className="scan-entry">
      <Link className="button button--secondary scan-entry__button" to={SCAN_ROUTE}>
        {t.scan.entry.button}
      </Link>
      <p className="field__hint scan-entry__hint">{t.scan.entry.hint}</p>
    </div>
  );
}
