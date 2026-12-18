import { lazy, Suspense, useMemo, type ReactNode } from 'react';
import type { PresetRecord, ProjectionState } from '@balance/core';
import type { PresetSplit } from '@balance/schema';
import type { ExpenseDraft, ExpenseEvaluation } from '../../features/expenses/expense-draft';
import { memberName, membersForSplit } from '../../features/expenses/members';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { addableMembers, splitCounts } from '../../features/expenses/split-people';
import { presetLine, presetSplitOf, type PresetApplication } from '../../features/presets';
import { formatShortDate } from '../../group/format';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { PresetNotes } from '../presets/PresetNotes';
import { absentOn } from './absent';
import { SplitPanel } from './SplitPanel';

/** The Preset ▾ menu loads on first open, with its styles. */
const PresetMenu = lazy(() => import('../presets/PresetMenu'));

/** The Items tab loads when first chosen, with its styles. */
const ItemsCard = lazy(() => import('./ItemsCard'));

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
  /** "+ Add item" and "Open items": the Assign items view. */
  onOpenItems: () => void;
  /** "Scan the receipt" on the Items tab of a new expense; null once saved. */
  scan: ReactNode;
  /** A scan's form on a wide window: the items to give out, in place of the summary card. */
  itemsInline?: ReactNode;
}

/**
 * The split card on the expense form with what it needs from the group: who can be added, most
 * often split with first; who is not in the group on the date; the preset menu and its notes; the
 * Items tab with who had what.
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
  const addable = useMemo(
    () => addableMembers(members, split.included, counts),
    [members, split.included, counts],
  );
  // Everyone on a line of the receipt, also those who left since.
  const itemMembers = useMemo(
    () =>
      membersForSplit(state, draft.date, [
        ...split.included,
        ...split.items.lines.flatMap((l) => l.assignees),
      ]),
    [state, draft.date, split.included, split.items.lines],
  );
  const activeIds = useMemo(
    () => membersForSplit(state, draft.date, []).map((m) => m.id),
    [state, draft.date],
  );
  const absent = useMemo(
    () => absentOn(state, draft.date, split.included, today),
    [state, draft.date, split.included, today],
  );

  const shares = presetSplitOf(evaluation.split.split);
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
      items={
        <Suspense fallback={null}>
          {props.itemsInline ?? (
            <ItemsCard
              split={split}
              evaluation={evaluation.split}
              currency={currency}
              members={itemMembers}
              onOpen={props.onOpenItems}
              scan={props.scan}
            />
          )}
        </Suspense>
      }
      error={props.error}
      onChange={props.onChange}
    />
  );
}
