import { lazy, Suspense, useMemo } from 'react';
import type { PresetRecord, ProjectionState } from '@balance/core';
import type { PresetSplit, Split } from '@balance/schema';
import type { ExpenseDraft, ExpenseEvaluation } from '../../features/expenses/expense-draft';
import { inactiveOnDate, memberName, membersForSplit } from '../../features/expenses/members';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { byOftenSplit, leftBefore, splitCounts } from '../../features/expenses/split-people';
import { presetLine, type PresetApplication } from '../../features/presets';
import { formatShortDate } from '../../group/format';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { PresetNotes } from '../presets/PresetNotes';
import { SplitCard } from './ExpenseFormParts';
import { splitNote } from './expense-form-model';
import { SplitPanel } from './SplitPanel';

/** The Preset ▾ menu loads on first open, with its styles. */
const PresetMenu = lazy(() => import('../presets/PresetMenu'));

/** One share, in thousandths: how an Equal split is saved as a preset. */
const ONE_SHARE = 1000;

interface SplitSectionProps {
  draft: ExpenseDraft;
  evaluation: ExpenseEvaluation;
  state: ProjectionState;
  meId: string;
  currency: string;
  today: string;
  presets: readonly PresetRecord[];
  livePreset: PresetRecord | undefined;
  application: PresetApplication | null;
  error: string | null;
  onChange: (split: SplitDraft) => void;
  onChoosePreset: (presetId: string | null) => void;
  onSavePreset: (name: string, split: PresetSplit) => Promise<string | null>;
  /** An item split (a receipt): Edit opens the full split editor. */
  onOpenEditor: () => void;
}

/**
 * The split card on the expense form with what it needs from the group: who can be added, most
 * often split with first; who is not in the group on the date; the preset menu and its notes. An
 * item split (a receipt) keeps its summary and Edit.
 */
export function SplitSection(props: SplitSectionProps) {
  const { draft, evaluation, state, currency, today, livePreset } = props;
  const split = draft.split;
  const counts = useMemo(() => splitCounts(state, props.meId), [state, props.meId]);
  const tones = useMemo(() => memberTones(state), [state]);
  const members = useMemo(
    () => membersForSplit(state, draft.date, split.included),
    [state, draft.date, split.included],
  );
  const addable = useMemo(() => {
    const out = members.filter((m) => !split.included.includes(m.id));
    const order = byOftenSplit(
      out.map((m) => m.id),
      counts,
    );
    return order.flatMap((id) => out.filter((m) => m.id === id));
  }, [members, split.included, counts]);
  const activeIds = useMemo(
    () => membersForSplit(state, draft.date, []).map((m) => m.id),
    [state, draft.date],
  );
  const absent = useMemo(() => {
    const ids = inactiveOnDate(state, draft.date, split.included);
    return new Map(
      ids.map((id) => {
        const left = leftBefore(state, id, draft.date);
        return [id, left === null ? null : formatShortDate(left, today)] as const;
      }),
    );
  }, [state, draft.date, split.included, today]);

  if (split.method === 'item') {
    return (
      <SplitCard
        state={state}
        method={split.method}
        shares={evaluation.split.shares}
        needsAmount={false}
        currency={currency}
        note={splitNote(draft, livePreset, today)}
        error={props.error}
        onEdit={props.onOpenEditor}
      />
    );
  }
  const shares = asPresetSplit(evaluation.split.split);
  const p = t.presets.picker;
  return (
    <SplitPanel
      split={split}
      evaluation={evaluation.split}
      total={evaluation.total}
      currency={currency}
      members={members}
      addable={addable}
      counts={counts}
      tones={tones}
      absent={absent}
      presetLabel={p.trigger(livePreset?.data.name ?? p.none)}
      presetMenu={(close) => (
        <Suspense fallback={null}>
          <PresetMenu
            presets={props.presets}
            chosenId={livePreset?.id ?? null}
            onChoose={(id) => {
              props.onChoosePreset(id);
              close();
            }}
            lineOf={(preset) => presetLine(preset, (id) => memberName(state, id), activeIds)}
            onSave={
              split.method === 'exact'
                ? null
                : (name) =>
                    shares === null
                      ? Promise.resolve(t.presets.saveAs.unavailable)
                      : props.onSavePreset(name, shares)
            }
            canSave={shares !== null && evaluation.split.valid}
          />
        </Suspense>
      )}
      presetNotes={
        <PresetNotes
          chosen={livePreset}
          edited={draft.presetEdited}
          application={props.application}
          dateLabel={formatShortDate(draft.date, today)}
          memberName={(id) => memberName(state, id)}
        />
      }
      error={props.error}
      onChange={props.onChange}
    />
  );
}

/**
 * The split as a preset: Shares as they are, Equal as one share each (board AddExpenseMore saves
 * "Everyone equally" from an Equal split). Exact cannot be a preset.
 */
function asPresetSplit(split: Split | null): PresetSplit | null {
  if (split === null) return null;
  if (split.method === 'percent' || split.method === 'weight') return split;
  if (split.method !== 'equal') return null;
  return {
    method: 'weight',
    inputs: {
      participants: split.inputs.participants.map((p) => ({
        member_id: p.member_id,
        thousandths: ONE_SHARE,
      })),
    },
  };
}
