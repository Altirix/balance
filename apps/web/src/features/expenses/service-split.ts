import { SPLIT_SERVICE_DEFAULT } from '@balance/core';
import { ServiceSplit, ServiceSplitMode } from '@balance/schema';
import { parseAmountText } from './money-input';

/*
 * The choice of how a receipt's service charge (the fee) is split (04 Algorithms 3.16, I26), as the
 * forms keep it. The money of each rule is core's (`itemSplitPreview`, `computeShares`); this file
 * only keeps the choice and checks that a chosen member is in the group.
 */

/** The modes in the order the forms show them. */
export const SERVICE_SPLIT_MODES: readonly ServiceSplitMode[] = ServiceSplitMode.options;

/** The choice of a new receipt: in proportion to the items. */
export function defaultServiceSplit(): ServiceSplit {
  return { ...SPLIT_SERVICE_DEFAULT };
}

/**
 * The choice after a tap on a mode. "One person" keeps the member already chosen, or takes
 * `fallbackMemberId` (the member using the app, or the first member).
 */
export function chooseServiceMode(
  current: ServiceSplit,
  mode: ServiceSplitMode,
  fallbackMemberId: string,
): ServiceSplit {
  if (mode !== 'member') return { mode };
  return chooseServiceMember(current.mode === 'member' ? current.member_id : fallbackMemberId);
}

/** The choice "One person" with `memberId`. */
export function chooseServiceMember(memberId: string): ServiceSplit {
  return ServiceSplit.parse({ mode: 'member', member_id: memberId });
}

/** The member who pays the whole fee, or null for the other modes. */
export function serviceMemberOf(rule: ServiceSplit): string | null {
  return rule.mode === 'member' ? rule.member_id : null;
}

/** True when the fee goes to one member who is not in the group (an archived or removed one). */
export function serviceSplitProblem(
  rule: ServiceSplit,
  service: number,
  groupMemberIds: readonly string[],
): boolean {
  return service > 0 && rule.mode === 'member' && !groupMemberIds.includes(rule.member_id);
}

/** A choice read back from a kept draft. Anything that is not a valid choice reads as the default. */
export function restoreServiceSplit(value: unknown): ServiceSplit {
  const parsed = ServiceSplit.safeParse(value);
  return parsed.success ? parsed.data : defaultServiceSplit();
}

/** True when the service charge field holds an amount above 0: the forms then show the choice. */
export function hasServiceCharge(text: string, currency: string): boolean {
  const parsed = parseAmountText(text, currency, { allowZero: true });
  return parsed.ok && parsed.amount > 0;
}
