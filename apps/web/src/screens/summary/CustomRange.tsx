import { lazy, Suspense, useId, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { formatDayShort, type SummaryView } from '../../features/summary';
import { t } from '../../i18n';

const FormDateSheet = lazy(() => import('../../components/form/FormDateSheet'));

type Custom = Extract<SummaryView, { kind: 'custom' }>;
type End = 'from' | 'to';

/**
 * From and To under the period control (board SummaryCustom). Each box shows its day and opens
 * the app's date sheet (board AddExpenseDate) titled like the box. The range stays in order: a
 * From after To moves To, and back.
 */
export function CustomRange({
  view,
  today,
  state,
  onChange,
}: {
  view: Custom;
  today: string;
  state: ProjectionState;
  onChange: (next: Custom) => void;
}) {
  const uid = useId();
  const [open, setOpen] = useState<End | null>(null);
  const set = (end: End, value: string) => {
    const next = { ...view, [end]: value };
    if (next.from > next.to) {
      if (end === 'from') next.to = value;
      else next.from = value;
    }
    onChange(next);
  };
  return (
    <div className="summary-custom">
      {(['from', 'to'] as const).map((end) => (
        // Named "From" or "To", like the form's date rows; the day is read as its description.
        <button
          key={end}
          type="button"
          className="summary-custom__box"
          aria-haspopup="dialog"
          aria-labelledby={`${uid}-${end}`}
          aria-describedby={`${uid}-${end}-day`}
          onClick={() => setOpen(end)}
        >
          <span id={`${uid}-${end}`} className="summary-custom__label">
            {t.common[end]}
          </span>
          <span id={`${uid}-${end}-day`} className="summary-custom__value">
            {formatDayShort(view[end])}
          </span>
        </button>
      ))}
      {open === null ? null : (
        <Suspense fallback={null}>
          <FormDateSheet
            value={view[open]}
            today={today}
            state={state}
            title={t.common[open]}
            onUse={(day) => set(open, day)}
            onClose={() => setOpen(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
