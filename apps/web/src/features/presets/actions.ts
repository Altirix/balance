import { validatePreset, type PresetIssue, type PresetRecord } from '@balance/core';
import { newId, type PresetCreatedPayload } from '@balance/schema';
import { queueEvent, type Who } from '../../group/queue';
import { buildPresetCreated, buildPresetDeleted, buildPresetUpdated } from './events';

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
export async function updatePreset(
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
