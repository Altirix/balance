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
    all: 'All',
    custom: 'Custom',
    /** The period in the header pill for All. */
    allTime: 'All time',
  },
  /** Eyebrow over the total (board Summaries). */
  spentTogether: 'Spent together',
  overDays: (count: string, days: number) =>
    `${count} over ${days === 1 ? '1 day' : `${days} days`}`,
  overMonths: (count: string, months: number) =>
    `${count} over ${months === 1 ? '1 month' : `${months} months`}`,
  /** After the daily average: "€72 a day". */
  aDay: 'a day',
  budget: {
    of: (spent: string, budget: string) => `${spent} of ${budget}`,
    note: (budget: string, period: string, rest: string) => `Budget ${budget} ${period} · ${rest}`,
    /** The year view (board SummaryYear): "Budget €125 a month × 12 · €320 left". */
    yearNote: (monthly: string, months: number, rest: string) =>
      `Budget ${monthly} a month × ${months} · ${rest}`,
    left: (amount: string) => `${amount} left`,
    over: (amount: string) => `${amount} over`,
    thisMonth: 'this month',
    /** An opened month that is not the current one: "in May". */
    inMonth: (month: string) => `in ${month}`,
    /** This year: 12 × the monthly budget. */
    aYear: 'a year',
  },
  allCategories: (n: number) => `All ${n} categories`,
  topCategories: 'Show the top 5',
  paid: (amount: string) => `paid ${amount}`,
  shareNote: 'Share = what each person used.',
  customFrom: 'From',
  customTo: 'To',
  customBackwards: 'The start date must be before the end date.',
  total: (amount: string, currency: string) => `${amount} spent in ${currency}`,
  expenseCount: (n: number) => (n === 1 ? '1 expense' : `${n} expenses`),
  emptyTitle: 'No spending in this range.',
  emptyThisYear: 'See this year',
  emptyAll: 'Show all time',
  byCategory: 'By category',
  /** The group budget's row at the top of By category (gap 83). */
  wholeGroup: 'Whole group',
  /** Under By month (gap 86). */
  monthHint: 'Tap a month to see its days.',
  /** Shows the months before the recent six (gap 94). */
  showMonths: (first: string, last: string) =>
    first === last ? `Show ${first}` : `Show ${first} – ${last}`,
  showLess: 'Show less',
  openMonth: (month: string, amount: string) => `${month}, ${amount}. Show its days`,
  /** The breadcrumb of an opened month, week or day (gap 98): "× 2026 › Jun › Mon 8". */
  crumbs: 'Where you are',
  crumbsClose: 'Close, back to periods',
  backTo: (period: string) => `Back to ${period}`,
  showBreakdown: (name: string) => `Show the sub-categories of ${name}`,
  hideBreakdown: (name: string) => `Hide the sub-categories of ${name}`,
  remainder: (name: string) => `Other ${name}`,
  byMonth: 'By month',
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
  /** The last column of the day grid: each week's total (gap 95). */
  weekColumn: 'Week',
  /** An opened week's days (board SummaryWeekOpened). */
  dayHint: 'Tap a day to see its expenses.',
  openDay: (day: string, amount: string) => `${day}, ${amount}. Show its expenses`,
  /** An opened day (board SummaryDayOpened). */
  expensesCard: 'Expenses',
  seeInExpenses: 'See in Expenses',
  weekCell: (first: string, amount: string) => `Week of ${first}, ${amount}`,
  heatLess: 'less',
  heatMore: 'more',
  heatPeak: (day: string, amount: string) => `peak: ${day}, ${amount}`,
  heatCapped: (weeks: number) => `Showing the last ${weeks} weeks with spending.`,
  byMember: 'By member',
  memberTable: 'Share and payments by member',
  columnMember: 'Member',
  columnShareOwed: 'Share',
  columnPaid: 'Paid',
} as const;
