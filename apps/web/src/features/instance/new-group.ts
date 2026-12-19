import {
  GroupCreatedPayload,
  MAX_GROUP_NAME_LENGTH,
  MAX_MEMBER_NAME_LENGTH,
  type StoredEvent,
} from '@balance/schema';
import { createGroup } from '../../api/client';
import { getDeviceId } from '../../db/identity';
import { buildCreateGroupEvents, type CreateGroupEvents } from '../../group/events';
import { buildGroupLink } from '../../group/link';
import { cleanMemberName, saveGroup, toStoredEvent } from '../../group/local';
import { nameProblem } from '../../group/name-check';
import { newGroupToken } from '../../group/token';
import { t } from '../../i18n';

/**
 * A new group from the create form (F01): the checks of what was typed, then the events made on
 * this device, sent once, and stored. The first member is this device's.
 */

/** What the create form holds. `otherNames` are the typed rows, empty ones too. */
export interface NewGroupForm {
  name: string;
  currency: string;
  timeZone: string;
  yourName: string;
  otherNames: readonly string[];
}

/** The problem of each field that has one. */
export interface NewGroupErrors {
  name?: string;
  yourName?: string;
  otherMembers?: string;
}

/** The form, clean and ready to send. */
export interface CleanGroup {
  name: string;
  currency: string;
  timeZone: string;
  creatorName: string;
  otherNames: string[];
}

/** One name error: bad characters, too long, or missing. */
function nameError(
  problem: ReturnType<typeof nameProblem>,
  texts: { chars: string; long: string; missing: string },
): string {
  if (problem === 'chars') return texts.chars;
  return problem === 'long' ? texts.long : texts.missing;
}

/** The errors of the group name, your name and the other names. Empty when all are fine. */
function formErrors(name: string, yourName: string, otherNames: readonly string[]): NewGroupErrors {
  const strings = t.screens.createGroup;
  const next: NewGroupErrors = {};
  if (!GroupCreatedPayload.shape.name.safeParse(name).success) {
    next.name = nameError(nameProblem(name, MAX_GROUP_NAME_LENGTH), {
      chars: strings.errorNameChars,
      long: strings.errorNameLong(MAX_GROUP_NAME_LENGTH),
      missing: strings.errorName,
    });
  }
  if (cleanMemberName(yourName) === null) {
    next.yourName = nameError(nameProblem(yourName, MAX_MEMBER_NAME_LENGTH), {
      chars: strings.errorYourNameChars,
      long: strings.errorYourNameLong(MAX_MEMBER_NAME_LENGTH),
      missing: strings.errorYourName,
    });
  }
  if (otherNames.some((n) => cleanMemberName(n) === null)) {
    next.otherMembers = otherNames.some((n) => nameProblem(n, MAX_MEMBER_NAME_LENGTH) === 'chars')
      ? strings.errorMemberChars
      : strings.errorMemberName(MAX_MEMBER_NAME_LENGTH);
  }
  return next;
}

/** The clean form, or the errors to show. Empty member rows are left out. */
export function checkNewGroup(
  form: NewGroupForm,
): { ok: true; group: CleanGroup } | { ok: false; errors: NewGroupErrors } {
  const groupName = GroupCreatedPayload.shape.name.safeParse(form.name);
  const creatorName = cleanMemberName(form.yourName);
  const typed = form.otherNames.map((o) => o.trim()).filter((o) => o !== '');
  const otherNames = typed.map(cleanMemberName).filter((n) => n !== null);
  if (!groupName.success || creatorName === null || otherNames.length < typed.length) {
    return { ok: false, errors: formErrors(form.name, form.yourName, typed) };
  }
  const { currency, timeZone } = form;
  return {
    ok: true,
    group: { name: groupName.data, currency, timeZone, creatorName, otherNames },
  };
}

/** Events and token of one create attempt. A retry with the same input reuses them (D06). */
export interface NewGroupDraft extends CreateGroupEvents {
  key: string;
  token: string;
}

/** The events and token to send: the previous ones again when the input is the same. */
export async function newGroupDraft(
  group: CleanGroup,
  previous: NewGroupDraft | null,
): Promise<NewGroupDraft> {
  const { name, currency, timeZone, creatorName, otherNames } = group;
  const key = JSON.stringify([name, currency, timeZone, creatorName, otherNames]);
  if (previous?.key === key) return previous;
  const events = buildCreateGroupEvents({
    name,
    baseCurrency: currency,
    timeZone,
    creatorName,
    otherNames,
    deviceId: await getDeviceId(),
  });
  return { ...events, key, token: newGroupToken() };
}

/**
 * Creates the group on the server and stores it here, with this device as its first member.
 * Returns the link to share.
 */
export async function sendNewGroup(group: CleanGroup, draft: NewGroupDraft): Promise<string> {
  const { events, groupId, creatorId, token } = draft;
  const result = await createGroup(token, events);
  const stored: StoredEvent[] = events.map((e, i) =>
    toStoredEvent(e, result.seqById.get(e.id) ?? i + 1, result.serverById.get(e.id)),
  );
  await saveGroup({
    groupId,
    token,
    name: group.name,
    baseCurrency: group.currency,
    events: stored,
    cursorSeq: stored.length,
    selectedMemberId: creatorId,
  });
  return buildGroupLink(groupId, token);
}
