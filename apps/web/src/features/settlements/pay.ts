import {
  formatIban,
  paymentOptions,
  suggestHandle,
  type PaymentResult,
  type ProjectionState,
} from '@balance/core';
import type { PaymentHandle } from '@balance/schema';

/** A saved detail of the payee and what it can do for this payment. */
export interface PayItem {
  handle: PaymentHandle;
  option: PaymentResult;
}

/** Every way to pay the payee, the suggested one first, and the payee's IBAN for Copy all. */
export interface PayWays {
  items: PayItem[];
  /** The detail whose "Use for" category holds most of what is owed, if any. */
  suggested: PaymentHandle | null;
  iban: string | undefined;
}

/**
 * The ways `from` can pay `to` this payment (F11, F12, D22): what each saved detail of the payee
 * can do, in the payee's order with the suggested one first (core `suggestHandle`).
 */
export function payWays(
  state: ProjectionState,
  from: string,
  to: string,
  payment: Parameters<typeof paymentOptions>[1],
): PayWays {
  const handles = state.members[to]?.data.payment_handles ?? [];
  const items = paymentOptions(handles, payment).flatMap((option, i) => {
    const handle = handles[i];
    return handle === undefined ? [] : [{ option, handle }];
  });
  const suggested = suggestHandle(
    state,
    items.filter((x) => x.option.ok).map((x) => x.handle),
    from,
    to,
  );
  const iban = handles.find((h) => h.provider === 'iban' && h.label === undefined);
  return {
    items:
      suggested === null
        ? items
        : [
            ...items.filter((x) => x.handle === suggested),
            ...items.filter((x) => x.handle !== suggested),
          ],
    suggested,
    iban: iban === undefined ? undefined : formatIban(iban.value),
  };
}
