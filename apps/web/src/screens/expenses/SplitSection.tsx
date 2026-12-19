import { lazy, Suspense } from 'react';
import type { PresetSplit } from '@balance/schema';
import { memberName, memberTones, membersForSplit } from '../../features/expenses/members';
import { addableMembers, splitCounts } from '../../features/expenses/split-people';
import {
  createPreset,
  presetIssueMessage,
  PresetInvalidError,
  presetLine,
  presetNameProblem,
  presetSplitOf,
} from '../../features/presets';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { FormPageProps } from './ExpenseFormPage';
import { presetNameMessage } from './expense-form-model';
import { ScanEntry } from './ScanEntry';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { PresetNotes } from '../presets/PresetNotes';
import { absentOn } from '../../components/form/absent';
import { SplitPanel } from '../../components/form/SplitPanel';

/** The Preset ▾ menu loads on first open, with its styles. */
const PresetMenu = lazy(() => import('../presets/PresetMenu'));

/** The Items tab loads when first chosen, with its styles. */
const ItemsCard = lazy(() => import('./ItemsCard').then((m) => ({ default: m.ItemsCard })));

/**
 * The split card on the expense form with what it needs from the group: who can be added, most
 * often split with first; who is not in the group on the date; the preset menu and its notes; the
 * Items tab with who had what.
 */
export function SplitSection({ page, error }: { page: FormPageProps; error: string | null }) {
  const { ctx, form, facts, expense, scan } = page;
  const { state } = ctx;
  const { draft, currency } = form;
  const { evaluation, today, livePreset } = facts;
  const split = draft.split;
  const counts = splitCounts(state, ctx.memberId);
  const members = membersForSplit(state, draft.date, split.included);
  // Everyone on a line of the receipt, also those who left since.
  const itemMembers = membersForSplit(state, draft.date, [
    ...split.included,
    ...split.items.lines.flatMap((l) => l.assignees),
  ]);
  const activeIds = membersForSplit(state, draft.date, []).map((m) => m.id);

  const shares = presetSplitOf(evaluation.split.split);
  const p = t.presets.picker;
  return (
    <SplitPanel
      split={split}
      evaluation={evaluation.split}
      total={evaluation.total}
      currency={currency}
      members={members}
      addable={addableMembers(members, split.included, counts)}
      counts={counts}
      tones={memberTones(state)}
      absent={absentOn(state, draft.date, split.included, today)}
      presetLabel={p.trigger(livePreset?.data.name ?? p.none)}
      presetMenu={(close) => (
        <Suspense fallback={null}>
          <PresetMenu
            presets={facts.presets}
            chosenId={livePreset?.id ?? null}
            onChoose={(id) => {
              page.onPreset(id);
              close();
            }}
            lineOf={(preset) => presetLine(preset, (id) => memberName(state, id), activeIds)}
            onSave={
              split.method === 'exact'
                ? null
                : (name) =>
                    shares === null
                      ? Promise.resolve(t.presets.saveAs.unavailable)
                      : savePreset(ctx, name, shares)
            }
            canSave={shares !== null && evaluation.split.valid}
          />
        </Suspense>
      )}
      presetNotes={
        <PresetNotes
          chosen={livePreset}
          edited={draft.presetEdited}
          application={facts.application}
          dateLabel={formatShortDate(draft.date, today)}
          memberName={(id) => memberName(state, id)}
        />
      }
      items={
        <Suspense fallback={null}>
          {page.itemsInline ?? (
            <ItemsCard
              split={split}
              evaluation={evaluation.split}
              currency={currency}
              members={itemMembers}
              onOpen={() => page.onForm((f) => ({ ...f, view: { kind: 'items' } }))}
              scan={
                expense || scan !== undefined ? null : (
                  <ScanEntry groupId={ctx.groupId} form={form} row />
                )
              }
            />
          )}
        </Suspense>
      }
      error={error}
      onChange={page.onSplit}
    />
  );
}

/** "Save as preset" from the preset menu: null when saved, else why not. */
async function savePreset(
  ctx: ExpenseScreenContext,
  name: string,
  split: PresetSplit,
): Promise<string | null> {
  const problem = presetNameProblem(name, ctx.state, null);
  if (problem !== null) return presetNameMessage(problem);
  try {
    await createPreset({ groupId: ctx.groupId, memberId: ctx.memberId }, { name, split });
    return null;
  } catch (error) {
    return error instanceof PresetInvalidError
      ? presetIssueMessage(error.issue)
      : t.common.changeNotSaved;
  }
}
