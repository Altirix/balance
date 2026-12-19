import {
  ClientEvent,
  MAX_PRESET_NAME_LENGTH,
  newId,
  normalizeLabel,
  type PresetCreatedPayload,
  type PresetSplit,
  type Split,
} from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../group/envelope';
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
import { queueEvent, type Who } from '../group/queue';
import { draftFromSplit, type SplitDraft } from './expenses/split-draft';
import { selectableMembers, type MemberOption } from './expenses/members';
import { splitCounts } from './expenses/split-people';
import { memberTones } from '../group/local';
import { nameProblem, type NameProblem } from '../group/name-check';
import { formatScaled } from './expenses/money-input';
import { t } from '../i18n';
/** `preset.created`: a new saved split with a new entity ID. Base version is 0. */
function buildPresetCreated(
  author: EventAuthor,
  presetId: string,
  payload: PresetCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, presetId, 0),
    type: 'preset.created',
    entity_type: 'preset',
    payload,
  });
}

/** `preset.updated`: full new state. `baseVersion` is the version the edit started from. */
function buildPresetUpdated(
  author: EventAuthor,
  presetId: string,
  baseVersion: number,
  payload: PresetCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, presetId, baseVersion),
    type: 'preset.updated',
    entity_type: 'preset',
    payload,
  });
}

/** `preset.deleted`: the tombstone. Rollback can restore it. */
function buildPresetDeleted(
  author: EventAuthor,
  presetId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, presetId, baseVersion),
    type: 'preset.deleted',
    entity_type: 'preset',
    payload: {},
  });
}

/** A preset that core refuses. `issue` names the first reason. */
export class PresetInvalidError extends Error {
  readonly issue: PresetIssue;
  constructor(issue: PresetIssue) {
    super(`${issue.code}: ${issue.message}`);
    this.issue = issue;
  }
}

/** Check a preset against the members of the group. Throws `PresetInvalidError`. */
function check(payload: PresetCreatedPayload, memberIds: readonly string[]): void {
  const [issue] = validatePreset(payload, { memberIds });
  if (issue !== undefined) throw new PresetInvalidError(issue);
}

/** Save a new preset: `preset.created`. Returns the new preset ID. */
export async function createPreset(who: Who, payload: PresetCreatedPayload): Promise<string> {
  const presetId = newId();
  await queueEvent(who, (deviceId, state) => {
    check(payload, Object.keys(state.members));
    return buildPresetCreated(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      presetId,
      payload,
    );
  });
  return presetId;
}

/** Save an edit: `preset.updated`. `baseVersion` is the version the editor opened with. */
async function updatePreset(
  who: Who,
  presetId: string,
  baseVersion: number,
  payload: PresetCreatedPayload,
): Promise<void> {
  await queueEvent(who, (deviceId, state) => {
    check(payload, Object.keys(state.members));
    return buildPresetUpdated(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      presetId,
      baseVersion,
      payload,
    );
  });
}

/** Save the editor: a new preset, or an edit of `preset` from the version it opened with. */
export async function savePreset(
  who: Who,
  preset: { id: string; version: number } | undefined,
  payload: PresetCreatedPayload,
): Promise<void> {
  if (preset === undefined) await createPreset(who, payload);
  else await updatePreset(who, preset.id, preset.version, payload);
}

/** Why a save failed, for the person: core's reason, or "not saved". */
export function presetSaveError(error: unknown): string {
  return error instanceof PresetInvalidError
    ? presetIssueMessage(error.issue)
    : t.common.changeNotSaved;
}

/** The people of the preset editor's split card. */
export interface PresetPeople {
  /** Members who are not archived, and anyone already in the preset. */
  members: MemberOption[];
  /** How often each member shared an expense with `memberId`: the order of "Add a member". */
  counts: Map<string, number>;
  /** Avatar tone of each member. */
  tones: Map<string, number>;
}

export function presetPeople(
  state: ProjectionState,
  memberId: string,
  preset: { data: PresetCreatedPayload } | undefined,
): PresetPeople {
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

/** Delete a preset: `preset.deleted`. Old expenses keep their split. */
export async function deletePreset(who: Who, preset: PresetRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildPresetDeleted(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      preset.id,
      preset.version,
    ),
  );
}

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

/** How a preset splits, for its sub-line in the Preset menu (board AddExpenseMore). */
export type PresetLine =
  | { kind: 'equal-all' }
  | { kind: 'equal'; count: number }
  | { kind: 'named'; rows: { name: string; value: string }[] }
  | { kind: 'ratio'; values: string[] };

/** Shares named per person up to this many people; more show as a ratio ("2 : 2 : 1"). */
const NAMED_UP_TO = 2;

/**
 * The sub-line of a preset: the same value for everyone is Equal (all active members, or a count),
 * two people are named with their values, more are a ratio in stored order.
 */
export function presetLine(
  preset: PresetRecord,
  nameOf: (id: string) => string,
  activeIds: readonly string[],
): PresetLine {
  const rows = presetRows(preset);
  const values = rows.map((r) => r.value);
  if (values.every((v) => v === values[0])) {
    const ids = new Set(rows.map((r) => r.memberId));
    const all = activeIds.length === ids.size && activeIds.every((id) => ids.has(id));
    return all ? { kind: 'equal-all' } : { kind: 'equal', count: rows.length };
  }
  if (rows.length <= NAMED_UP_TO) {
    return { kind: 'named', rows: rows.map((r) => ({ name: nameOf(r.memberId), value: r.value })) };
  }
  return { kind: 'ratio', values };
}

/** Made on first use, so the start page doesn't build it unless it sorts presets. */
let collator: Intl.Collator | undefined;

/** Natural order of names: "Preset 2" comes before "Preset 10". */
export function naturalCompare(a: string, b: string): number {
  collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return collator.compare(a, b);
}

/** Presets in natural name order. The input is not changed. */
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

/** One share, in thousandths: how an Equal split is saved as a preset. */
const ONE_SHARE = 1000;

/**
 * The split as a preset: Shares as they are, Equal as one share each (board AddExpenseMore saves
 * "Everyone equally" from an Equal split). Exact cannot be a preset.
 */
export function presetSplitOf(split: Split | null): PresetSplit | null {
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
