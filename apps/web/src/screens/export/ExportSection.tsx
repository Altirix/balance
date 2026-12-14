import { Link } from 'react-router-dom';
import { EXPORT_PATH } from '../../features/export/constants';
import { t } from '../../i18n';

/** Settings section "Export" (F13): one link to the export screen. Everything runs on the device. */
export function ExportSection() {
  const s = t.exportData.screen;
  return (
    <section aria-labelledby="export-section-title" className="stack">
      <h2 id="export-section-title">{t.common.exportAndImport}</h2>
      <p className="field__hint">{s.intro}</p>
      <p>
        <Link className="button button--secondary" to={EXPORT_PATH}>
          {t.common.exportAndImport}
        </Link>
      </p>
    </section>
  );
}
