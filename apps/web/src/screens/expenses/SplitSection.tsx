import { useMemo } from 'react';
import type { PresetRecord, ProjectionState } from '@balance/core';
import type { PresetSplit } from '@balance/schema';
import type { ExpenseDraft, ExpenseEvaluation } from '../../features/expenses/expense-draft';
import { inactiveOnDate, memberName, membersForSplit } from '../../features/expenses/members';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { byOftenSplit, leftBefore, splitCounts } from '../../features/expenses/split-people';
import type { PresetApplication } from '../../features/presets';
import { formatShortDate } from '../../group/format';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { PresetMenu, PresetNotes } from '../presets/PresetMenu';
import { SplitCard } from './ExpenseFormParts';
import { splitNote } from './expense-form-model';
import { SplitPanel } from './SplitPanel';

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
  const saved = evaluation.split.split;
  const shares = saved?.method === 'percent' || saved?.method === 'weight' ? saved : null;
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
        <PresetMenu
          presets={props.presets}
          chosenId={livePreset?.id ?? null}
          onChoose={(id) => {
            props.onChoosePreset(id);
            close();
          }}
          onSave={
            split.method === 'weight' || split.method === 'percent'
              ? (name) =>
                  shares === null
                    ? Promise.resolve(t.presets.saveAs.unavailable)
                    : props.onSavePreset(name, shares)
              : null
          }
          canSave={shares !== null && evaluation.split.valid}
        />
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
