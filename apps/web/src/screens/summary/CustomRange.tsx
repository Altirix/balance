import { formatDayShort, type SummaryView } from '../../features/summary';
import { t } from '../../i18n';

type Custom = Extract<SummaryView, { kind: 'custom' }>;

/**
 * From and To under the period control (board SummaryCustom). Each box shows its day and opens
 * the device's date picker. The range stays in order: a From after To moves To, and back.
 */
export function CustomRange({
  view,
  onChange,
}: {
  view: Custom;
  onChange: (next: Custom) => void;
}) {
  const set = (end: 'from' | 'to', value: string) => {
    if (value === '') return;
    const next = { ...view, [end]: value };
    if (next.from > next.to) {
      if (end === 'from') next.to = value;
      else next.from = value;
    }
    onChange(next);
  };
  return (
    <div className="summary-custom">
      <DateBox
        id="summary-from"
        label={t.common.from}
        value={view.from}
        onPick={(v) => set('from', v)}
      />
      <DateBox id="summary-to" label={t.common.to} value={view.to} onPick={(v) => set('to', v)} />
    </div>
  );
}

function DateBox({
  id,
  label,
  value,
  onPick,
}: {
  id: string;
  label: string;
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <div className="summary-custom__box">
      <label className="summary-custom__label" htmlFor={id}>
        {label}
      </label>
      <span className="summary-custom__value" aria-hidden="true">
        {formatDayShort(value)}
      </span>
      {/* The native input sits over the box, unseen. Desktop browsers only focus it on a click,
          so the click asks for the picker; one without showPicker keeps its own behaviour. */}
      <input
        id={id}
        className="summary-custom__input"
        type="date"
        value={value}
        onClick={(e) => openPicker(e.currentTarget)}
        onChange={(e) => onPick(e.target.value)}
      />
    </div>
  );
}

function openPicker(input: HTMLInputElement) {
  try {
    input.showPicker?.();
  } catch {
    // Refused here (such as in a cross-origin frame): the input still takes typing.
  }
}
