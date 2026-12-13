/**
 * Strings of the expense search (project file balance-design/build/search-syntax.md, boards
 * SearchB, SearchBApplied, SearchBOver). Merged into `en` as `search`.
 */
export const search = {
  months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  /** "3 Dec", "3 Dec 2025". */
  day: (day: number, month: string, year: number | null) =>
    year === null ? `${day} ${month}` : `${day} ${month} ${year}`,
  /** "Dec", "Dec 2025". */
  month: (month: string, year: number | null) => (year === null ? month : `${month} ${year}`),
  /** "3 Jun – 7 Jun". */
  dayRange: (from: string, to: string) => `${from} – ${to}`,
  /** "€10–€20". */
  amountRange: (from: string, to: string) => `${from}–${to}`,
  chips: {
    paid: (name: string) => `Paid by ${name}`,
    paidMe: 'Paid by me',
    with: (name: string) => `With ${name}`,
    withMe: 'With me',
    involved: (name: string) => name,
    involvedMe: 'Mine',
    owes: (name: string) => `${name} owes`,
    owesMe: 'I owe',
    owed: (name: string) => `${name} is owed`,
    owedMe: 'I am owed',
    me: 'me',
    in: (label: string) => `In ${label}`,
    after: (when: string) => `After ${when}`,
    before: (when: string) => `Before ${when}`,
    over: (amount: string) => `Over ${amount}`,
    atLeast: (amount: string) => `${amount} or more`,
    under: (amount: string) => `Under ${amount}`,
    atMost: (amount: string) => `${amount} or less`,
    hasReceipt: 'Has receipt',
    hasNote: 'Has note',
    item: (text: string) => `Item ${text}`,
    split: { equal: 'Split: equal', shares: 'Split: shares', exact: 'Split: exact' },
    currency: (code: string) => `In ${code}`,
    recurring: 'Recurring',
    pending: 'Not synced',
    refund: 'Refunds',
    notText: (text: string) => `Not “${text}”`,
    /** "Ines or Tiago": names joined for one chip of the same key. */
    or: (names: readonly string[]) => names.join(' or '),
    remove: (label: string) => `Remove ${label}`,
  },
  errors: {
    member: (value: string) => `No member ${value}`,
    category: (value: string) => `No category ${value}`,
    date: (value: string) => `Can't read date ${value}`,
    amount: (value: string) => `Can't read amount ${value}`,
    currency: (value: string) => `No currency ${value}`,
    choice: (value: string) => `Can't read ${value}`,
  },
  hints: {
    unknownKey: (key: string) => `Unknown filter ${key}:`,
    closedBracket: 'Added a missing )',
    extraBracket: 'Left out an extra )',
    extraOr: 'Left out an extra OR',
  },
  suggest: {
    title: 'Filter instead?',
    use: 'Use',
    close: 'Close the suggestion',
    dateSince: (day: string) => `Date since ${day}`,
    dateUntil: (day: string) => `Date until ${day}`,
    date: (when: string) => `Date ${when}`,
    totalOver: (amount: string) => `Total over ${amount}`,
    totalAtLeast: (amount: string) => `Total ${amount} or more`,
    totalUnder: (amount: string) => `Total under ${amount}`,
    totalAtMost: (amount: string) => `Total ${amount} or less`,
    total: (range: string) => `Total ${range}`,
    paid: (name: string) => `Paid by ${name}`,
    in: (label: string) => `In ${label}`,
  },
  panel: {
    /** Placeholder of the field, with a real member's handle as the example. */
    placeholder: (handle: string) => `Search, or try paid:${handle}`,
    filters: 'Filters',
    filterRow: 'Filter expenses',
    activeRow: 'Active filters',
    suggestions: 'Suggestions',
    mine: 'Mine',
    addFilter: '+ Filter',
    /** The back chip while adding a filter: "‹ 2 filters". */
    filterCount: (n: number) => (n === 1 ? '1 filter' : `${n} filters`),
    backToFilters: (n: number) => `Back to ${n === 1 ? 'the filter' : `the ${n} filters`}`,
    removeFilter: (label: string) => `Remove filter ${label}`,
    /** One tappable token of the row under the field: its text and what it filters by. */
    tokens: [
      { text: '@', help: 'person involved' },
      { text: 'paid:', help: 'who paid' },
      { text: 'with:', help: 'in the split' },
      { text: 'in:', help: 'category' },
      { text: 'owes:', help: 'who owes' },
      { text: 'after:', help: 'date' },
      { text: 'before:', help: 'date' },
      { text: '>', help: 'amount over' },
      { text: 'OR', help: 'either' },
      { text: '-', help: 'exclude' },
    ],
    tokenLabel: (text: string, help: string) => `${text} filters by ${help}`,
  },
};
