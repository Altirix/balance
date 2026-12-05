import { PROVIDER_ORDER, normalizeHandle, type MemberRecord } from '@balance/core';
import type { PaymentHandle, PaymentProvider } from '@balance/schema';
import { buildMemberUpdated } from '../roster/events';
import { queueEvent, type Who } from '../../group/queue';

/** Saved handles as a value for each provider. A missing provider is an empty string. */
export function handleValues(handles: readonly PaymentHandle[]): Record<PaymentProvider, string> {
  const values = Object.fromEntries(PROVIDER_ORDER.map((p) => [p, ''])) as Record<
    PaymentProvider,
    string
  >;
  for (const h of handles) values[h.provider] = h.value;
  return values;
}

export type HandleProblem = 'empty' | 'too_long' | 'invalid' | 'iban';

export type HandleCheck =
  | { ok: true; handles: PaymentHandle[] }
  | { ok: false; problems: Partial<Record<PaymentProvider, HandleProblem>> };

/** Check every typed field. An empty field removes the handle. Returns the list in display order. */
export function checkHandles(typed: Readonly<Record<PaymentProvider, string>>): HandleCheck {
  const handles: PaymentHandle[] = [];
  const problems: Partial<Record<PaymentProvider, HandleProblem>> = {};
  for (const provider of PROVIDER_ORDER) {
    const raw = typed[provider];
    if (raw.trim() === '') continue;
    const result = normalizeHandle(provider, raw);
    if (result.ok) handles.push({ provider, value: result.value });
    else
      problems[provider] =
        provider === 'iban' && result.reason === 'invalid' ? 'iban' : result.reason;
  }
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, handles };
}

/** Save the full handle list of a member: `member.updated`. The name stays as it is. */
export async function saveHandles(
  who: Who,
  member: MemberRecord,
  handles: readonly PaymentHandle[],
): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildMemberUpdated(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      member.id,
      member.version,
      { name: member.data.name, payment_handles: [...handles] },
    ),
  );
}
