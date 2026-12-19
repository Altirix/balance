import { FieldProblems, problemsOf } from '../../components/FieldRow';
import type { ProjectionState } from '@balance/core';
import type { Frequency } from '@balance/schema';
import { Card, Row, Rows, Tabs } from '../../components/Card';
import { Dropdown } from '../../components/Dropdown';
import type { RecurringDraft } from '../../features/recurring';
import { t } from '../../i18n';
import { DateRow } from '../../components/form/DetailsCard';
import { SwitchRow } from '../../components/form/fields';

const FREQUENCIES: readonly Frequency[] = ['weekly', 'monthly', 'yearly'];
/** The anchor's own day (''), then 1 to 31. */
const DAY_OPTIONS = ['', ...Array.from({ length: 31 }, (_, i) => String(i + 1))];

export const REPEATS_IDS = {
  anchor: 'recurring-anchor',
  day: 'recurring-day',
  end: 'recurring-end',
  proRata: 'recurring-pro-rata',
} as const;

interface RepeatsCardProps {
  draft: RecurringDraft;
  today: string;
  state: ProjectionState;
  /** The end date is before the first date, or null. */
  endError: string | null;
  /** A reason from core against the schedule or the split, or null. */
  ruleError: string | null;
  onChange: (change: Partial<RecurringDraft>) => void;
}

/**
 * "Repeats every" of a recurring bill (sheet 01): Week / Month / Year, the first date, the day of
 * the month, the end, and Pro-rata. The dates open the app's date sheet.
 */
export function RepeatsCard({
  draft,
  today,
  state,
  endError,
  ruleError,
  onChange,
}: RepeatsCardProps) {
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
          onChange={(frequency) => onChange({ frequency })}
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
            {draft.frequency === 'weekly' ? null : (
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
            <SwitchRow
              id={REPEATS_IDS.proRata}
              label={f.proRata}
              sub={f.proRataHint}
              checked={draft.proRata}
              onChange={(proRata) => onChange({ proRata })}
            />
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
