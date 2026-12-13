/** Strings of the Summaries screen (F15). Merged into `en` as `summary`. */
export const summary = {
  loading: 'Loading summary.',
  /** Name of a box around a wide table that scrolls sideways. */
  tableScroll: (name: string) => `${name}, scrolls sideways`,
  rangeLabel: 'Date range',
  ranges: {
    thisMonth: 'This month',
    lastMonth: 'Last month',
    thisYear: 'This year',
    all: 'All time',
    custom: 'Custom',
  },
  customFrom: 'From',
  customTo: 'To',
  customBackwards: 'The start date must be before the end date.',
  total: (amount: string, currency: string) => `${amount} spent in ${currency}`,
  totalLine: 'Total spent',
  expenseCount: (n: number) => (n === 1 ? '1 expense' : `${n} expenses`),
  emptyTitle: 'No spending in this range.',
  emptyPreviousMonth: 'Previous month',
  emptyAll: 'Show all time',
  noPositive: 'Refunds cancel all spending in this range, so there is no chart.',
  byCategory: 'By category',
  otherSlice: 'Other categories',
  categoryChart: (total: string) => `Spending by category. Total ${total}.`,
  categoryTable: 'Spending by category',
  columnCategory: 'Category',
  columnAmount: 'Amount',
  columnShare: 'Share',
  /** Breakdown of a category by sub-category (D37). */
  showBreakdown: (name: string) => `Show the sub-categories of ${name}`,
  hideBreakdown: (name: string) => `Hide the sub-categories of ${name}`,
  remainder: (name: string) => `Other ${name}`,
  /** Read after the share of a sub-category, so it is clear what it is a share of. */
  breakdownOf: (name: string) => ` of ${name}`,
  byMonth: 'By month',
  monthCaption: 'Spending by month',
  monthScrollLabel: 'Chart of spending by month',
  monthPicked: (month: string, amount: string) => `${month}: ${amount}`,
  monthBar: (month: string, amount: string) => `${month}, ${amount}`,
  monthChart: (first: string, last: string) => `Spending by month, ${first} to ${last}.`,
  monthTable: 'Spending by month',
  columnMonth: 'Month',
  monthsShown: (shown: number, total: number) => `Showing the newest ${shown} of ${total} months.`,
  byDay: 'By day',
  /** Accessible name of the heat grid. */
  dayGrid: 'Spending by day. Use the arrow keys to move between days.',
  /** Column heads of the heat grid, Monday first. */
  weekdays: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
  /** Name of a day cell: "Mon 8 June, €148.00, 4 expenses" or "Tue 9 June, nothing". */
  dayCell: (day: string, amount: string | null, count: string) =>
    amount === null ? `${day}, nothing` : `${day}, ${amount}, ${count}`,
  /** The line under the grid for the chosen day: "Sat 8 Jun · €148.00 · 4 expenses". */
  dayReadout: (day: string, amount: string | null, count: string) =>
    amount === null ? `${day} · nothing spent` : `${day} · ${amount} · ${count}`,
  heatLess: 'less',
  heatMore: 'more',
  heatPeak: (day: string, amount: string) => `Peak: ${day}, ${amount}`,
  heatCapped: (weeks: number) => `Showing the last ${weeks} weeks with spending.`,
  byMember: 'By member',
  byBudget: 'Budgets',
  memberTable: 'Share and payments by member',
  columnMember: 'Member',
  columnShareOwed: 'Share',
  columnPaid: 'Paid',
  memberHint: 'Share is what the spending cost the member. Paid is what the member paid out.',
} as const;
