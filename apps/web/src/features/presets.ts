import {
  MAX_PRESET_NAME_LENGTH,
  newId,
  normalizeLabel,
  type PresetCreatedPayload,
  type PresetSplit,
  type Split,
} from '@balance/schema';
import {
  activeMemberIds,
  applyPreset,
  compareMemberIds,
  PRESET_PROBE_TOTAL,
  type PresetIssue,
  type PresetRecord,
  type PresetWarning,
  type ProjectionState,
  validatePreset,
} from '@balance/core';
import type { Who } from '../group/queue';
import { queueChange } from './entity-change';
import { draftFromSplit, splitCounts, type SplitDraft } from './expenses/split';
import { selectableMembers, type MemberOption } from './expenses/data';
import { memberTones } from '../group/local';
import { nameProblem, type NameProblem } from '../group/name-check';
import { formatScaled } from '../components/money';
import { t } from '../i18n';

export class PresetInvalidError extends Error {
  constructor(readonly issue: PresetIssue) {
    super(`${issue.code}: ${issue.message}`);
  }
}

type PresetEvent = 'created' | 'updated' | 'deleted';

/** Queues a preset event; a new or edited preset is checked against the members of the group. */
function queuePreset(
  who: Who,
  { id, version }: { id: string; version: number },
  type: PresetEvent,
  payload: PresetCreatedPayload | null,
) {
  return queueChange(who, (state) => {
    const [issue] =
      payload === null ? [] : validatePreset(payload, { memberIds: Object.keys(state.members) });
    if (issue !== undefined) throw new PresetInvalidError(issue);
    return { entity_type: 'preset', type: `preset.${type}`, id, version, payload: payload ?? {} };
  });
}

/** Returns the new preset ID. */
export async function createPreset(who: Who, payload: PresetCreatedPayload): Promise<string> {
  const id = newId();
  await queuePreset(who, { id, version: 0 }, 'created', payload);
  return id;
}

/** A new preset, or an edit of `preset` from the version the editor opened with. */
export async function savePreset(
  who: Who,
  preset: { id: string; version: number } | undefined,
  payload: PresetCreatedPayload,
): Promise<void> {
  if (preset === undefined) await createPreset(who, payload);
  else await queuePreset(who, preset, 'updated', payload);
}

/** Old expenses keep their split; rollback can restore the preset. */
export const deletePreset = (who: Who, preset: PresetRecord) =>
  queuePreset(who, preset, 'deleted', null);

export function presetSaveError(error: unknown): string {
  return error instanceof PresetInvalidError
    ? presetIssueMessage(error.issue)
    : t.common.changeNotSaved;
}

/**
 * The people of the preset editor's split card: members who are not archived and anyone already
 * in the preset, how often each shared an expense with `memberId` (the order of "Add a member"),
 * and their avatar tones.
 */
export function presetPeople(
  state: ProjectionState,
  memberId: string,
  preset: { data: PresetCreatedPayload } | undefined,
): { members: MemberOption[]; counts: Map<string, number>; tones: Map<string, number> } {
  const open = selectableMembers(state);
  const extra = (preset?.data.split.inputs.participants ?? [])
    .map((p): string => p.member_id)
    .filter((id) => !open.some((m) => m.id === id) && state.members[id] !== undefined);
  return {
    members: [...open, ...extra.map((id) => ({ id, name: state.members[id]?.data.name ?? '?' }))],
    counts: splitCounts(state, memberId),
    tones: memberTones(state),
  };
}

export type PresetApplication =
  { ok: true; split: SplitDraft; warnings: PresetWarning[] } | { ok: false; error: PresetIssue };

/**
 * Applies a preset to the members active on `date` (core `applyPreset`, F07): core drops inactive
 * members, rescales percents or falls back to Equal, and says so in `warnings`. While the amount
 * is not valid a probe amount checks the split, so notes show at once.
 */
export function applyPresetToExpense(
  preset: PresetRecord,
  input: { state: ProjectionState; date: string; total: number | null; currency: string },
): PresetApplication {
  const active = activeMemberIds(input.state, input.date);
  const total = input.total ?? PRESET_PROBE_TOTAL;
  const result = applyPreset(preset.data, total, input.currency, active);
  if (!result.ok) return { ok: false, error: result.error };
  const split = draftFromSplit(result.split, input.currency, {});
  // One share each is an Equal split and opens on the Equal tab (board AddExpenseMore).
  const values = split.included.map((id) => split.weight[id]);
  const even = split.method === 'weight' && values.every((v) => v === values[0]);
  return {
    ok: true,
    split: even ? { ...split, method: 'equal' } : split,
    warnings: result.warnings,
  };
}

/** Presets that are not deleted, by name, then ID. */
export function livePresets(state: ProjectionState): PresetRecord[] {
  return Object.values(state.presets)
    .filter((p) => !p.deleted)
    .sort((a, b) => a.data.name.localeCompare(b.data.name) || compareMemberIds(a.id, b.id));
}

/** Each member of a preset in stored order, with its percent ("40") or weight ("2.5"). */
function presetRows(preset: PresetRecord): { memberId: string; value: string }[] {
  return preset.data.split.inputs.participants.map((p) => ({
    memberId: p.member_id,
    value: 'basis_points' in p ? formatScaled(p.basis_points, 2) : formatScaled(p.thousandths, 3),
  }));
}

/** "Ana 40%, Ben 60%": the list's line of a preset. */
export function presetSummary(preset: PresetRecord, nameOf: (id: string) => string): string {
  const p = t.presets;
  const row = preset.data.split.method === 'percent' ? p.percentRow : p.weightRow;
  return presetRows(preset)
    .map((r) => row(nameOf(r.memberId), r.value))
    .join(', ');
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

/**
 * The sub-line of a preset in the Preset menu (board AddExpenseMore): the same value for everyone
 * is Equal (all active members, or a count), two people are named with their values, more are a
 * ratio in stored order.
 */
export function presetLine(
  preset: PresetRecord,
  nameOf: (id: string) => string,
  activeIds: readonly string[],
): string {
  const p = t.presets.picker;
  const rows = presetRows(preset);
  const values = rows.map((r) => r.value);
  if (values.every((v) => v === values[0])) {
    const ids = new Set(rows.map((r) => r.memberId));
    const all = activeIds.length === ids.size && activeIds.every((id) => ids.has(id));
    return all ? p.lineEqualAll : p.lineEqual(rows.length);
  }
  if (rows.length > 2) return p.lineRatio(values);
  return p.lineNamed(rows.map((r) => p.namedRow(nameOf(r.memberId), r.value)).join(', '));
}

/** Made on first use, so the start page doesn't build it unless it sorts presets. */
let collator: Intl.Collator | undefined;

/** Natural order of names: "Preset 2" comes before "Preset 10". */
export function naturalCompare(a: string, b: string): number {
  collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return collator.compare(a, b);
}

export function sortPresets(presets: readonly PresetRecord[]): PresetRecord[] {
  return [...presets].sort(
    (a, b) => naturalCompare(a.data.name, b.data.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Message for a reason that core gives for a preset. Split reasons use the split messages. */
export function presetIssueMessage(issue: PresetIssue): string {
  const own: Partial<Record<PresetIssue['code'], string>> = t.presets.issues;
  const split: Partial<Record<PresetIssue['code'], string>> = t.expenses.split.errors;
  return own[issue.code] ?? split[issue.code] ?? t.presets.issueFallback;
}

/**
 * The split as a preset: Shares and percents as they are, Equal as one share (1000 thousandths)
 * each. Exact cannot be a preset.
 */
export function presetSplitOf(split: Split | null): PresetSplit | null {
  if (split?.method === 'percent' || split?.method === 'weight') return split;
  if (split?.method !== 'equal') return null;
  const participants = split.inputs.participants.map((p) => ({
    member_id: p.member_id,
    thousandths: 1000,
  }));
  return { method: 'weight', inputs: { participants } };
}
