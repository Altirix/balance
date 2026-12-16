/** Strings for rates (D13). Merged into `en` as `rates`. */
export const rates = {
  /** Notice after a final rate replaced provisional rates and balances changed (05 User flows 5). */
  confirmed: (count: number) =>
    count === 1
      ? 'A final exchange rate replaced a provisional rate. Balances changed.'
      : `Final exchange rates replaced ${count} provisional rates. Balances changed.`,
  ok: 'OK',
} as const;
