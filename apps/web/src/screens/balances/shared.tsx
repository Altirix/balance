import type { Transfer } from '@balance/core';

/** The Expenses search that lists every payment: "All payments" and "View payments" open it. */
export const ALL_PAYMENTS = { to: '/expenses', state: { query: 'is:payment' } } as const;

export const settlePath = (x: Transfer, page = 'settle') =>
  `/group/${page}?${new URLSearchParams({ from: x.from, to: x.to }).toString()}`;
