import { PresetStatePayload, type PresetCreatedPayload } from '@balance/schema';
import { computeShares } from '../split/compute';
import { SplitError } from '../split/errors';
import { PRESET_PROBE_TOTAL } from './constants';
import type { PresetIssue } from './errors';

/** Group facts for preset validation. Without `memberIds`, only the preset's own rows are checked. */
export interface PresetValidationContext {
  /** IDs of the members of the group. A preset may name inactive members, never unknown ones. */
  readonly memberIds?: ReadonlySet<string> | readonly string[];
}

/**
 * Checks a preset at create or edit time and returns every problem found (empty when valid).
 * The name uses the schema rule. The split goes through `computeShares()` with a probe amount,
 * so duplicates, ranges, sums and unknown members use the same validators as an expense.
 * Exact, equal and item splits are rejected: only percent and weight fit other totals.
 */
export function validatePreset(
  preset: PresetCreatedPayload,
  context: PresetValidationContext = {},
): PresetIssue[] {
  const issues: PresetIssue[] = [];
  if (!PresetStatePayload.shape.name.safeParse(preset.name).success) {
    issues.push({
      code: 'PRESET_NAME_INVALID',
      message: 'preset name is not valid',
      memberId: null,
    });
  }
  issues.push(...validatePresetSplit(preset.split, context));
  return issues;
}

/** Split part of `validatePreset()`, also run by `applyPreset()` before it changes anything. */
export function validatePresetSplit(
  split: PresetCreatedPayload['split'],
  context: PresetValidationContext = {},
): PresetIssue[] {
  const issues: PresetIssue[] = [];
  const method: unknown = (split as { method?: unknown }).method;
  if (method !== 'percent' && method !== 'weight') {
    issues.push({
      code: 'PRESET_METHOD_UNSUPPORTED',
      message: `a preset cannot use the ${String(method)} method`,
      memberId: null,
    });
    return issues;
  }
  const rows = split.inputs.participants;
  const known = new Set<string>(rows.map((r) => r.member_id));
  if (context.memberIds !== undefined) {
    for (const id of context.memberIds) known.add(id);
  }
  try {
    computeShares(PRESET_PROBE_TOTAL, split, { memberIds: known });
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    issues.push({ code: error.code, message: error.message, memberId: error.memberId });
  }
  return issues;
}
