import { lazy, Suspense, useMemo } from 'react';
import type { ProjectionState } from '@balance/core';
import type { SplitMethod } from '@balance/schema';
import { memberName, type MemberOption } from '../../features/expenses/members';
import { draftFromSplit } from '../../features/expenses/split-draft';
import { livePresets, presetLine } from '../../features/presets';
import type { RecurringDraft, RecurringEvaluation } from '../../features/recurring';
import { t } from '../../i18n';
import { SplitPanel } from '../expenses/SplitPanel';

/** The Preset ▾ menu loads on first open, with its styles. */
const PresetMenu = lazy(() => import('../presets/PresetMenu'));

const NO_COUNTS: ReadonlyMap<string, number> = new Map();
const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();
/** Equal, Shares, Exact, as in the expense editor (D50). A receipt does not repeat: no Items. */
const ALL_METHODS: readonly SplitMethod[] = ['equal', 'weight', 'exact'];
/** Exact amounts cannot follow the days of a member, so pro-rata leaves Exact out. */
const PRO_RATA_METHODS: readonly SplitMethod[] = ['equal', 'weight'];

interface BillSplitProps {
  draft: RecurringDraft;
  evaluation: RecurringEvaluation;
  state: ProjectionState;
  members: readonly MemberOption[];
  tones: ReadonlyMap<string, number>;
  error: string | null;
  onChange: (change: Partial<RecurringDraft>) => void;
}

/**
 * The split card of a recurring bill. Preset ▾ fills the split from a preset, which then splits
 * each run among the members active on its date; a change to the split makes it the bill's own.
 */
export function BillSplit({
  draft,
  evaluation,
  state,
  members,
  tones,
  error,
  onChange,
}: BillSplitProps) {
  const presets = useMemo(() => livePresets(state), [state]);
  const memberIds = useMemo(() => members.map((m) => m.id), [members]);
  const preset = draft.presetId === null ? undefined : state.presets[draft.presetId];
  const picker = t.presets.picker;

  function choose(presetId: string | null) {
    const chosen = presetId === null ? undefined : state.presets[presetId];
    if (chosen === undefined) onChange({ presetId: null });
    else onChange({ presetId, split: draftFromSplit(chosen.data.split, draft.currency, {}) });
  }

  return (
    <SplitPanel
      split={draft.split}
      evaluation={evaluation.split}
      total={evaluation.total}
      currency={draft.currency}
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
      onChange={(split) => onChange({ split, presetId: null })}
    />
  );
}
