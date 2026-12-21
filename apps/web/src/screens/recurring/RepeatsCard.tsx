import { FieldProblems, problemsOf } from '../../components/FieldRow';
import type { Frequency } from '@balance/schema';
import { Card, Row, Rows, Tabs } from '../../components/Card';
import { Dropdown } from '../../components/Dropdown';
import { t } from '../../i18n';
import { DateRow } from '../../components/form/DetailsCard';
import { SwitchRow } from '../../components/form/fields';
import type { BillForm } from './AmountCard';

const FREQUENCIES: readonly Frequency[] = ['daily', 'weekly', 'monthly', 'yearly'];
/** The anchor's own day (''), then 1 to 31. */
const DAY_OPTIONS = ['', ...Array.from({ length: 31 }, (_, i) => String(i + 1))];

export const REPEATS_IDS = {
  anchor: 'recurring-anchor',
  day: 'recurring-day',
  end: 'recurring-end',
  proRata: 'recurring-pro-rata',
} as const;

/** "Repeats every" (sheet 01): Day / Week / Month / Year, the first date, day of month, end, Pro-rata. */
export function RepeatsCard(props: {
  form: BillForm;
  endError: string | null;
  /** A reason from core against the schedule or the split. */
  ruleError: string | null;
}) {
  const { endError, ruleError } = props;
  const { draft, today, state, onChange } = props.form;
  const f = t.recurring.form;
  return (
    <>
      <Card id="recurring-repeats-title" title={f.repeats}>
        <Tabs
          label={f.repeats}
          options={FREQUENCIES}
          value={draft.frequency}
          name={(q) => f.frequencies[q]}
          tabId={(q) => `recurring-every-${q}`}
          controls="recurring-repeats-rows"
          // One day has nothing to share by days lived there.
          onChange={(frequency) =>
            onChange(frequency === 'daily' ? { frequency, proRata: false } : { frequency })
          }
        />
        <div
          id="recurring-repeats-rows"
          role="tabpanel"
          aria-labelledby={`recurring-every-${draft.frequency}`}
        >
          <Rows>
            <DateRow
              id={REPEATS_IDS.anchor}
              label={f.anchor}
              date={draft.anchor}
              error={null}
              today={today}
              state={state}
              later
              onDate={(anchor) => onChange({ anchor })}
            />
            {draft.frequency === 'daily' || draft.frequency === 'weekly' ? null : (
              <Row
                label={<label htmlFor={REPEATS_IDS.day}>{f.dayOfMonth}</label>}
                sub={f.dayOfMonthHint}
                className="pick-row"
              >
                <Dropdown
                  id={REPEATS_IDS.day}
                  className="details-card__select"
                  value={draft.dayOfMonth}
                  options={DAY_OPTIONS}
                  name={(day) => (day === '' ? f.sameDay : day)}
                  onChange={(dayOfMonth) => onChange({ dayOfMonth })}
                />
                <span className="details-card__caret" aria-hidden="true">
                  ▾
                </span>
              </Row>
            )}
            <DateRow
              id={REPEATS_IDS.end}
              label={f.endDate}
              date={draft.endDate}
              error={endError}
              emptyText={f.never}
              today={today}
              state={state}
              later
              none={{ label: f.never, onUse: () => onChange({ endDate: '' }) }}
              onDate={(endDate) => onChange({ endDate })}
            />
            {draft.frequency === 'daily' ? null : (
              <SwitchRow
                id={REPEATS_IDS.proRata}
                label={f.proRata}
                sub={f.proRataHint}
                checked={draft.proRata}
                onChange={(proRata) => onChange({ proRata })}
              />
            )}
          </Rows>
        </div>
      </Card>
      <FieldProblems
        problems={problemsOf([
          { id: REPEATS_IDS.end, error: endError },
          { id: 'recurring-rule', error: ruleError },
        ])}
      />
    </>
  );
}
