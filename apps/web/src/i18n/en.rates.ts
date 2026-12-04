/** Strings for rates (unit M3-04, D13). Merged into `en` as `rates`. */
export const rates = {
  /** Notice after a final rate replaced provisional rates and balances changed (05 User flows 5). */
  confirmed: (count: number) =>
    count === 1
      ? 'A final exchange rate replaced a provisional rate. Balances changed.'
      : `Final exchange rates replaced ${count} provisional rates. Balances changed.`,
  ok: 'OK',
  /** Label beside a provisional amount (05 User flows 5, "Provisional rate"). */
  provisional: 'Provisional',
  /** The cache has no rate for the currency: the form asks for one. */
  needsManual: 'No rate is saved on this device. Enter the rate.',
} as const;
