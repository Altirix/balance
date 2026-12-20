import '../styles/badge.css';
import '../styles/currency.css';
import { t } from '../i18n';

/** Small clock drawing. Decorative: the word "Provisional" always sits beside it. */
function ClockIcon() {
  return (
    <svg className="clock-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** Clock icon and the word "Provisional" (D13, docs/05 flow d). Never colour alone. */
export function ProvisionalMark() {
  return (
    <span className="badge">
      <ClockIcon /> {t.currency.rate.provisionalBadge}
    </span>
  );
}
