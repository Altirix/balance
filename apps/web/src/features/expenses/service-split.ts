import { SPLIT_SERVICE_DEFAULT } from '@balance/core';
import { ServiceSplit, ServiceSplitMode } from '@balance/schema';
import { parseAmountText } from './money-input';

/* How a receipt's fee is split (04 Algorithms 3.16, I26); the money of each rule is core's. */

export const SERVICE_SPLIT_MODES: readonly ServiceSplitMode[] = ServiceSplitMode.options;

export function defaultServiceSplit(): ServiceSplit {
  return { ...SPLIT_SERVICE_DEFAULT };
}

/** "One person" keeps the member already chosen, or takes `fallbackMemberId`. */
export function chooseServiceMode(
  current: ServiceSplit,
  mode: ServiceSplitMode,
  fallbackMemberId: string,
): ServiceSplit {
  if (mode !== 'member') return { mode };
  return chooseServiceMember(current.mode === 'member' ? current.member_id : fallbackMemberId);
}

export function chooseServiceMember(memberId: string): ServiceSplit {
  return ServiceSplit.parse({ mode: 'member', member_id: memberId });
}

/** True when the fee goes to one member who is not in the group (an archived or removed one). */
export function serviceSplitProblem(
  rule: ServiceSplit,
  service: number,
  groupMemberIds: readonly string[],
): boolean {
  return service > 0 && rule.mode === 'member' && !groupMemberIds.includes(rule.member_id);
}

/** From a kept draft: anything not valid reads as the default. */
export function restoreServiceSplit(value: unknown): ServiceSplit {
  const parsed = ServiceSplit.safeParse(value);
  return parsed.success ? parsed.data : defaultServiceSplit();
}

/** An amount above 0: the forms then show the choice. */
export function hasServiceCharge(text: string, currency: string): boolean {
  const parsed = parseAmountText(text, currency, { allowZero: true });
  return parsed.ok && parsed.amount > 0;
}
