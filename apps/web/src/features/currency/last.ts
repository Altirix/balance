import { currencyByCode } from '@balance/schema';

/** Where the device keeps the last currency used in each group. */
const keyOf = (groupId: string) => `balance:last-currency:${groupId}`;

/** The currency last used for an expense in this group on this device, or null. */
export function loadLastCurrency(groupId: string): string | null {
  try {
    const value = window.localStorage.getItem(keyOf(groupId));
    return value !== null && currencyByCode(value) !== undefined ? value : null;
  } catch {
    // Storage may be blocked. The form then starts in the base currency.
    return null;
  }
}

/** Remember the currency used for an expense in this group. */
export function saveLastCurrency(groupId: string, code: string): void {
  try {
    window.localStorage.setItem(keyOf(groupId), code);
  } catch {
    // Not worth an error: the choice is a convenience.
  }
}

/** Forget the last currency of a group: the group left this device or was deleted. */
export function forgetLastCurrency(groupId: string): void {
  try {
    window.localStorage.removeItem(keyOf(groupId));
  } catch {
    // Storage may be blocked. Then nothing was stored either.
  }
}
