import { useEffect, useId, useState, type ReactNode } from 'react';
import { t } from '../../i18n';

interface MoreOptionsProps {
  /** Short text for what is on, shown while the row is closed. Empty when nothing is on. */
  summary: string;
  /** True when an option inside is on: the row opens by itself and stays visible. */
  active: boolean;
  children: ReactNode;
}

/**
 * One disclosure row for the options most expenses do not use. Closed by default; open when
 * an option is on (for example when editing such an expense).
 */
export function MoreOptions({ summary, active, children }: MoreOptionsProps) {
  const id = useId();
  const [open, setOpen] = useState(active);
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  return (
    <div className="more-options">
      <button
        type="button"
        className="more-options__toggle"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="more-options__label">{t.expenses.form.moreOptions}</span>
        {!open && summary !== '' ? <span className="more-options__summary">{summary}</span> : null}
        <span className="more-options__chevron" aria-hidden="true" />
      </button>
      <div id={`${id}-panel`} hidden={!open} className="more-options__panel">
        {children}
      </div>
    </div>
  );
}
