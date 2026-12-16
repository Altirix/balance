import { compareMemberIds, type PresetRecord, type ProjectionState } from '@balance/core';
import { MAX_PRESET_NAME_LENGTH, normalizeLabel } from '@balance/schema';
import { nameProblem, type NameProblem } from '../../group/name-check';
import { formatScaled } from '../expenses/money-input';

/** Presets that are not deleted, by name (then ID, so the order is stable). */
export function livePresets(state: ProjectionState): PresetRecord[] {
  return Object.values(state.presets)
    .filter((p) => !p.deleted)
    .sort((a, b) => a.data.name.localeCompare(b.data.name) || compareMemberIds(a.id, b.id));
}

/** One row of the list summary: a member and the shown value (percent or weight). */
export interface PresetRow {
  memberId: string;
  /** "40" or "2.5". Percent has no sign. */
  value: string;
}

/** Rows of a preset in the order stored. */
export function presetRows(preset: PresetRecord): PresetRow[] {
  const { split } = preset.data;
  return split.method === 'percent'
    ? split.inputs.participants.map((p) => ({
        memberId: p.member_id,
        value: formatScaled(p.basis_points, 2),
      }))
    : split.inputs.participants.map((p) => ({
        memberId: p.member_id,
        value: formatScaled(p.thousandths, 3),
      }));
}

/** Why a preset name is refused: the schema reasons, or a name that another live preset has. */
export function presetNameProblem(
  raw: string,
  state: ProjectionState,
  ownId: string | null,
): NameProblem | 'duplicate' | null {
  const problem = nameProblem(raw, MAX_PRESET_NAME_LENGTH);
  if (problem !== null) return problem;
  const wanted = normalizeLabel(raw).toLocaleLowerCase();
  const clash = livePresets(state).some(
    (p) => p.id !== ownId && p.data.name.toLocaleLowerCase() === wanted,
  );
  return clash ? 'duplicate' : null;
}
