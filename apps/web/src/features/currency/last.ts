import { currencyByCode } from '@balance/schema';

// The last currency used for an expense in each group, on this device. Storage may be blocked:
// the choice is only a convenience, so every failure falls back quietly.
const keyOf = (groupId: string) => `balance:last-currency:${groupId}`;

export function loadLastCurrency(groupId: string): string | null {
  try {
    const value = window.localStorage.getItem(keyOf(groupId));
    return value !== null && currencyByCode(value) !== undefined ? value : null;
  } catch {
    return null;
  }
}

export function saveLastCurrency(groupId: string, code: string): void {
  try {
    window.localStorage.setItem(keyOf(groupId), code);
  } catch {
    // Not kept.
  }
}

/** The group left this device or was deleted. */
export function forgetLastCurrency(groupId: string): void {
  try {
    window.localStorage.removeItem(keyOf(groupId));
  } catch {
    // Nothing was stored either.
  }
}
