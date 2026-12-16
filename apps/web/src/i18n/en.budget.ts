/** Strings of the monthly budget (F15-A4), set on the category pages. Merged as `budget`. */
export const budget = {
  left: (amount: string) => `${amount} left`,
  over: (amount: string) => `Over budget by ${amount}`,
  exact: 'Budget used up exactly',
  saved: (name: string) => `The budget for ${name} was saved.`,
  cleared: (name: string) => `The budget for ${name} was removed.`,
  errorPrecision: 'This currency has fewer decimal places.',
  errorTooLarge: 'This amount is too large.',
  /** Activity log entries. */
  activity: {
    set: (who: string, name: string) => `${who} set the budget for ${name}`,
    cleared: (who: string, name: string) => `${who} removed the budget for ${name}`,
    amount: (amount: string) => `Per month ${amount}`,
    amountLabel: 'Per month',
  },
} as const;
