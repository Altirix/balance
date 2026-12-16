import {
  PRESET_PROBE_TOTAL,
  activeMemberIds,
  applyPreset,
  type PresetIssue,
  type PresetRecord,
  type PresetWarning,
  type ProjectionState,
} from '@balance/core';
import { draftFromSplit, type SplitDraft } from '../expenses/split-draft';

/** A preset applied to an expense date and amount. */
export type PresetApplication =
  | {
      ok: true;
      /** The split as the form edits it. The person can still change it. */
      split: SplitDraft;
      warnings: PresetWarning[];
    }
  | { ok: false; error: PresetIssue };

/**
 * Apply a preset to the members active on `date` (core `applyPreset`, F07). Core drops inactive
 * members, rescales percents, or falls back to an equal split, and says so in `warnings`.
 * While the amount is not valid, a probe amount checks the split, so notes show at once.
 * The preset is never changed.
 */
export function applyPresetToExpense(
  preset: PresetRecord,
  input: { state: ProjectionState; date: string; total: number | null; currency: string },
): PresetApplication {
  const active = activeMemberIds(input.state, input.date);
  const result = applyPreset(
    preset.data,
    input.total ?? PRESET_PROBE_TOTAL,
    input.currency,
    active,
  );
  if (!result.ok) return { ok: false, error: result.error };
  return {
    ok: true,
    split: equalWhenEven(draftFromSplit(result.split, input.currency, {})),
    warnings: result.warnings,
  };
}

/**
 * One share each is an Equal split, and opens on the Equal tab (board AddExpenseMore: "Everyone
 * equally · Equal · all members").
 */
function equalWhenEven(split: SplitDraft): SplitDraft {
  if (split.method !== 'weight') return split;
  const values = split.included.map((id) => split.weight[id]);
  return values.every((v) => v === values[0]) ? { ...split, method: 'equal' } : split;
}
