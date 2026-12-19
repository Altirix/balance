import {
  currencyByCode,
  GroupCreatedPayload,
  MAX_GROUP_NAME_LENGTH,
  MAX_MEMBER_NAME_LENGTH,
  type StoredEvent,
} from '@balance/schema';
import { createGroup } from '../../api/client';
import { getDeviceId } from '../../db/identity';
import { buildCreateGroupEvents, type CreateGroupEvents } from '../../group/events';
import { buildGroupLink, newGroupToken } from '../../group/link';
import { cleanMemberName, saveGroup, toStoredEvent } from '../../group/local';
import { nameProblem } from '../../group/name-check';
import { t } from '../../i18n';
import { COMMON_CHOICES, OTHER_CHOICES } from '../../components/money';

// A new group from the create form (F01): checked, made on this device, sent once, stored.

export interface NewGroupForm {
  name: string;
  currency: string;
  timeZone: string;
  yourName: string;
  /** The typed rows, empty ones too. */
  otherNames: readonly string[];
}

export interface NewGroupErrors {
  name?: string;
  yourName?: string;
  otherMembers?: string;
}

export interface CleanGroup {
  name: string;
  currency: string;
  timeZone: string;
  creatorName: string;
  otherNames: string[];
}

function nameError(name: string, max: number, chars: string, long: string, missing: string) {
  const problem = nameProblem(name, max);
  if (problem === 'chars') return chars;
  return problem === 'long' ? long : missing;
}

function formErrors(name: string, yourName: string, otherNames: readonly string[]): NewGroupErrors {
  const s = t.screens.createGroup;
  const next: NewGroupErrors = {};
  if (!GroupCreatedPayload.shape.name.safeParse(name).success) {
    const max = MAX_GROUP_NAME_LENGTH;
    next.name = nameError(name, max, s.errorNameChars, s.errorNameLong(max), s.errorName);
  }
  if (cleanMemberName(yourName) === null) {
    const max = MAX_MEMBER_NAME_LENGTH;
    next.yourName = nameError(
      yourName,
      max,
      s.errorYourNameChars,
      s.errorYourNameLong(max),
      s.errorYourName,
    );
  }
  if (otherNames.some((n) => cleanMemberName(n) === null)) {
    next.otherMembers = otherNames.some((n) => nameProblem(n, MAX_MEMBER_NAME_LENGTH) === 'chars')
      ? s.errorMemberChars
      : s.errorMemberName(MAX_MEMBER_NAME_LENGTH);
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

/** Creates the group on the server and stores it here, this device as its first member. */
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

const EURO_REGIONS = new Set(
  'AT BE HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES'.split(' '),
);
/** Each is its region's code plus one letter (US: USD). */
const REGION_CURRENCIES = 'USD GBP CAD AUD NZD CHF JPY CNY INR MXN BRL SEK NOK DKK PLN'.split(' ');

/** Currency for the device locale (`en-GB` gives GBP), else USD. */
export function defaultCurrency(locale: string = navigator.language): string {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    if (region !== undefined) {
      if (EURO_REGIONS.has(region)) return 'EUR';
      const code = REGION_CURRENCIES.find((c) => c.startsWith(region));
      if (code !== undefined && currencyByCode(code) !== undefined) return code;
    }
  } catch {
    // An odd locale tag. Use the fallback.
  }
  return 'USD';
}

const option = (choice: { code: string; name: string }) => ({
  code: choice.code,
  label: `${choice.code} ${choice.name}`,
});

function makeCurrencyOptions() {
  const common = COMMON_CHOICES.map(option);
  const others = OTHER_CHOICES.map(option);
  return { common, others, labels: new Map([...common, ...others].map((c) => [c.code, c.label])) };
}

let currencies: ReturnType<typeof makeCurrencyOptions> | undefined;

/** Common currencies first, then all others in code order, as on the expense form. Made once. */
export const currencyOptions = () => (currencies ??= makeCurrencyOptions());

const zoneLists = new Map<string, string[]>();

/** IANA time zones the browser knows, with the device zone always present. Made once a zone. */
export function timeZoneOptions(deviceZone: string): string[] {
  const known = zoneLists.get(deviceZone);
  if (known !== undefined) return known;
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  const list = zones.includes(deviceZone) ? zones : [deviceZone, ...zones];
  zoneLists.set(deviceZone, list);
  return list;
}
