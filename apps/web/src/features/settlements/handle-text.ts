import { readUkBank } from '@balance/core';
import type { PaymentHandle } from '@balance/schema';

/** A saved detail as its row shows it: a UK account as "Name · 00-00-00 · 12345678". */
export function shownValue(handle: PaymentHandle): string {
  const bank = handle.provider === 'uk_bank' ? readUkBank(handle.value) : null;
  return bank === null ? handle.value : `${bank.name} · ${bank.sortCode} · ${bank.account}`;
}

/** A member keeps one detail of each kind and name. */
export const handleKey = (handle: PaymentHandle) => `${handle.provider}:${handle.label ?? ''}`;
