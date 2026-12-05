/** Strings of the monthly budget (F15-A4) on the Summaries screen. Merged as `budget`. */
export const budget = {
  heading: 'Budget',
  /** Closed section line: "Budgets (10), 2 over". */
  summaryLine: (count: number, over: number) =>
    count === 0 ? 'Budget' : `Budgets (${count})${over > 0 ? `, ${over} over` : ''}`,
  intro: 'One budget applies to every month.',
  needMonth: 'Choose This month or Last month to compare spending with the budget.',
  none: 'No budget set.',
  groupName: 'Whole group',
  line: (spent: string, amount: string) => `${spent} spent of ${amount}`,
  left: (amount: string) => `${amount} left`,
  over: (amount: string) => `Over budget by ${amount}`,
  exact: 'Budget used up exactly',
  usedPercent: (percent: string) => `${percent} of the budget used`,
  barLabel: (name: string, spent: string, amount: string) =>
    `${name}: ${spent} spent of a ${amount} budget`,
  set: 'Set a budget',
  edit: (name: string) => `Change the budget for ${name}`,
  editShort: 'Change',
  clear: (name: string) => `Remove the budget for ${name}`,
  clearShort: 'Remove',
  formHeading: 'Monthly budget',
  scope: 'Budget for',
  amount: 'Amount per month',
  amountHint: (currency: string) => `In ${currency}, the group currency.`,
  save: 'Save budget',
  cancel: 'Cancel',
  saved: (name: string) => `The budget for ${name} was saved.`,
  cleared: (name: string) => `The budget for ${name} was removed.`,
  errorAmount: 'Enter an amount above 0.',
  errorPrecision: 'This currency has fewer decimal places.',
  errorTooLarge: 'This amount is too large.',
  errorFailed: 'The change was not saved. Try again.',
  /** Activity log entries. */
  activity: {
    set: (who: string, name: string) => `${who} set the budget for ${name}`,
    cleared: (who: string, name: string) => `${who} removed the budget for ${name}`,
    amount: (amount: string) => `Per month ${amount}`,
    amountLabel: 'Per month',
  },
} as const;
