/**
 * Strings of the full-screen sheets (Add expense, Edit expense, Settle up): the one-line summary
 * above the main action in the footer.
 */
export const sheets = {
  expense: {
    /** "€38.00 · split 4 ways · €9.50 each" when every share is the same. */
    even: (total: string, people: number, each: string) =>
      `${total} · split ${people} ${people === 1 ? 'way' : 'ways'} · ${each} each`,
    /** "€38.00 · split 3 ways" when the shares differ. */
    uneven: (total: string, people: number) =>
      `${total} · split ${people} ${people === 1 ? 'way' : 'ways'}`,
    /** No valid amount yet. */
    noAmount: 'Enter an amount to see the split.',
  },
  settle: {
    summary: 'Records the payment for everyone in the group.',
  },
};
