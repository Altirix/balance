import { lazy, Suspense } from 'react';
import type { SplitMethod } from '@balance/schema';
import { memberName } from '../../features/expenses/data';
import { draftFromSplit, splitPanel } from '../../features/expenses/split';
import { livePresets, presetLine } from '../../features/presets';
import { billPeople, type RecurringEvaluation } from '../../features/recurring';
import type { BillForm } from './AmountCard';
import { t } from '../../i18n';
import { SplitPanel } from '../../components/form/SplitPanel';

const PresetMenu = lazy(() => import('../presets/PresetMenu'));

const NO_COUNTS: ReadonlyMap<string, number> = new Map();
const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();
/** Equal, Shares, Exact, as in the expense editor (D50). A receipt does not repeat: no Items. */
const ALL_METHODS: readonly SplitMethod[] = ['equal', 'weight', 'exact'];
/** Exact amounts cannot follow the days of a member, so pro-rata leaves Exact out. */
const PRO_RATA_METHODS: readonly SplitMethod[] = ['equal', 'weight'];

/**
 * The split card of a bill. A preset from Preset ▾ splits each run among the members active on
 * its date; a change to the split makes it the bill's own.
 */
export function BillSplit(props: {
  form: BillForm;
  evaluation: RecurringEvaluation;
  error: string | null;
}) {
  const { evaluation, error } = props;
  const { draft, state, onChange } = props.form;
  const presets = livePresets(state);
  const { members, tones } = billPeople(state);
  const memberIds = members.map((m) => m.id);
  const preset = draft.presetId === null ? undefined : state.presets[draft.presetId];
  const picker = t.presets.picker;

  function choose(presetId: string | null) {
    const chosen = presetId === null ? undefined : state.presets[presetId];
    if (chosen === undefined) onChange({ presetId: null });
    else onChange({ presetId, split: draftFromSplit(chosen.data.split, draft.currency, {}) });
  }

  return (
    <SplitPanel
      {...splitPanel(
        draft.split,
        members,
        { total: evaluation.total, currency: draft.currency },
        (split) => onChange({ split, presetId: null }),
      )}
      evaluation={evaluation.split}
      members={members}
      addable={members.filter((m) => !draft.split.included.includes(m.id))}
      counts={NO_COUNTS}
      tones={tones}
      absent={NO_ABSENT}
      methods={draft.proRata ? PRO_RATA_METHODS : ALL_METHODS}
      presetLabel={picker.trigger(preset?.data.name ?? picker.none)}
      presetMenu={
        presets.length === 0 && draft.presetId === null
          ? undefined
          : (close) => (
              <Suspense fallback={null}>
                <PresetMenu
                  presets={presets}
                  chosenId={draft.presetId}
                  onChoose={(id) => {
                    choose(id);
                    close();
                  }}
                  lineOf={(p) => presetLine(p, (id) => memberName(state, id), memberIds)}
                  onSave={null}
                  canSave={false}
                />
              </Suspense>
            )
      }
      presetNotes={
        preset === undefined ? null : (
          <p className="split-card__note">{t.recurring.form.presetNote(preset.data.name)}</p>
        )
      }
      error={error}
    />
  );
}
