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
    /** "€38.00 · split 3 ways · €12.67 or €12.66 each": equal shares that differ by the rounding. */
    nearlyEven: (total: string, people: number, high: string, low: string) =>
      `${total} · split ${people} ${people === 1 ? 'way' : 'ways'} · ${high} or ${low} each`,
    /** Shares (board AddExpenseShares): "€38.00 · 4 shares · €9.50 a share". */
    byShares: (total: string, shares: string, each: string) =>
      `${total} · ${shares} ${shares === '1' ? 'share' : 'shares'} · ${each} a share`,
    /** Exact amounts that do not add up yet (board AddExpenseExact): Save waits. */
    exactLeft: (gap: string) => `Split the ${gap} left before saving`,
    exactOver: (gap: string) => `Take off the ${gap} over before saving`,
    /** No valid amount yet. */
    noAmount: 'Enter an amount to see the split.',
  },
  /** The split card of Add expense (boards AddExpense, AddExpenseShares, AddExpenseExact). */
  split: {
    title: 'Split',
    people: (n: number) => (n === 1 ? '1 person' : `${n} people`),
    methods: 'Split method',
    rows: 'People in the split',
    remove: (name: string) => `Remove ${name} from the split`,
    add: 'Add a person',
    /** Read-only amount of an Equal row. */
    pays: (name: string, amount: string) => `${name} pays ${amount}`,
    less: (name: string) => `One share less for ${name}`,
    more: (name: string) => `One share more for ${name}`,
    total: 'Total',
    /** "4 shares · 100%". */
    sharesTotal: (shares: string) => `${shares} ${shares === '1' ? 'share' : 'shares'} · 100%`,
    percentTip: 'Make the shares add up to 100 to split by percent.',
    /** "€35.00 of €38.00". */
    exactOf: (done: string, total: string) => `${done} of ${total}`,
    left: (gap: string) => `${gap} left`,
    over: (gap: string) => `${gap} over`,
    noAmount: 'Enter the amount to see each share.',
  },
  settle: {
    summary: 'Records the payment for everyone in the group.',
  },
};
