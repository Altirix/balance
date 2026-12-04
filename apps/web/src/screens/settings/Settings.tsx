import { t } from '../../i18n';
import { ThisDevice } from './ThisDevice';

/** Settings and privacy. Each section is its own component; later units add theirs here. */
export function Settings() {
  return (
    <section aria-labelledby="screen-title" className="stack">
      <h1 id="screen-title">{t.screens.settings.title}</h1>
      <ThisDevice />
    </section>
  );
}
