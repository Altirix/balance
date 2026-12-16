import { readUkBank } from '@balance/core';
import type { PaymentHandle } from '@balance/schema';

/** A saved detail as its row shows it: a UK account as "Name · 00-00-00 · 12345678". */
export function shownValue(handle: PaymentHandle): string {
  const bank = handle.provider === 'uk_bank' ? readUkBank(handle.value) : null;
  return bank === null ? handle.value : `${bank.name} · ${bank.sortCode} · ${bank.account}`;
}

/** The key of a saved detail in a list: a member keeps one of each kind and name. */
export function handleKey(handle: PaymentHandle): string {
  return `${handle.provider}:${handle.label ?? ''}`;
}
