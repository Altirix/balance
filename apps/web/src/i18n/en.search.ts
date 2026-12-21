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
    by: (name: string) => `By ${name}`,
    byMe: 'By me',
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
    payment: 'Payments',
    expense: 'Expenses',
    edit: 'Edits',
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
  /** A hint under the field: the words, then the operator in mono (board ExpensesSearchMistakes). */
  hints: {
    unknownKey: (key: string) => ({ lead: 'Unknown filter ', code: `${key}:` }),
    closedBracket: { lead: 'Added a missing ', code: ')' },
    extraBracket: { lead: 'Left out an extra ', code: ')' },
    extraOr: { lead: 'Left out an extra ', code: 'OR' },
  },
  /** The empty list (boards ExpensesNoResults, ExpensesSearchMistakes, SearchBOver; gap 57). */
  empty: {
    title: 'Nothing matches',
    clear: 'Clear the search',
    /** Only words: "No expense has "zzz" in it." */
    noText: (query: string) => `No expense has "${query}" in it.`,
    /** Only plain filters: "No groceries or transport over €200." */
    noFilters: (what: string) => `No ${what}. Remove a filter, or clear the search.`,
    other: 'Nothing matches your search.',
    fix: {
      member: (value: string, op: string) =>
        `There is no member called ${value}. Fix the name after ${op}, or remove the red filter.`,
      category: (value: string, op: string) =>
        `There is no category called ${value}. Fix the name after ${op}, or remove the red filter.`,
      date: (value: string, op: string) =>
        `${value} is not a date. Fix the date after ${op}, or remove the red filter.`,
      amount: (value: string, op: string) =>
        `${value} is not an amount. Fix the amount after ${op}, or remove the red filter.`,
      currency: (value: string, op: string) =>
        `${value} is not a currency code. Fix the code after ${op}, or remove the red filter.`,
      choice: (value: string, op: string) =>
        `${op}${value} is not a filter the search knows. Fix it, or remove the red filter.`,
    },
    /** Pieces of the "No ..." sentence, one for each kind of filter. */
    phrase: {
      expenses: 'expenses',
      edits: 'edits',
      refunds: 'refunds',
      payments: 'payments',
      recurring: 'recurring',
      or: ' or ',
      paid: (name: string) => `paid by ${name}`,
      with: (name: string) => `with ${name}`,
      involved: (name: string) => `involving ${name}`,
      owes: (name: string) => `where ${name} owes`,
      owed: (name: string) => `where ${name} is owed`,
      by: (name: string) => `made by ${name}`,
      byYou: 'made by you',
      you: 'you',
      owesYou: 'where you owe',
      owedYou: 'where you are owed',
      mine: 'of yours',
      on: (when: string) => `on ${when}`,
      inPeriod: (when: string) => `in ${when}`,
      range: (from: string, to: string) => `from ${from} to ${to}`,
      after: (when: string) => `after ${when}`,
      before: (when: string) => `before ${when}`,
      over: (amount: string) => `over ${amount}`,
      atLeast: (amount: string) => `of ${amount} or more`,
      under: (amount: string) => `under ${amount}`,
      atMost: (amount: string) => `of ${amount} or less`,
      of: (amount: string) => `of ${amount}`,
      hasReceipt: 'with a receipt',
      hasNote: 'with a note',
      item: (text: string) => `with an item “${text}”`,
      split: { equal: 'split equally', shares: 'split by shares', exact: 'split exactly' },
      currency: (code: string) => `in ${code}`,
      pending: 'not synced yet',
    },
  },
  suggest: {
    title: 'Filter instead?',
    use: 'Use',
    close: 'Close the suggestion',
    dateSince: (day: string) => `Date since ${day}`,
    dateUntil: (day: string) => `Date until ${day}`,
    date: (when: string) => `Date ${when}`,
    totalOver: (amount: string) => `Total over ${amount}`,
    totalUnder: (amount: string) => `Total under ${amount}`,
    paid: (name: string) => `Paid by ${name}`,
    in: (label: string) => `In ${label}`,
  },
  /** What each searched list says (Expenses, Activity): its field, filter row and counts. */
  lists: {
    expenses: {
      label: 'Search expenses',
      /** Placeholder of the field, with a real member's handle as the example. */
      placeholder: (handle: string) => `Search, or try paid:${handle}`,
      filterRow: 'Filter expenses',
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
      count: (n: number) => (n === 1 ? '1 expense' : `${n} expenses`),
      show: (n: number) => (n === 1 ? 'Show 1 expense' : `Show ${n} expenses`),
      none: 'No expenses',
      showNone: 'No expenses on these days',
    },
    activity: {
      label: 'Search activity',
      placeholder: (handle: string) => `Search, or try by:${handle}`,
      filterRow: 'Filter activity',
      tokens: [
        { text: '@', help: 'who made it' },
        { text: 'by:', help: 'who made it' },
        { text: 'is:', help: 'kind' },
        { text: 'after:', help: 'date' },
        { text: 'before:', help: 'date' },
        { text: 'OR', help: 'either' },
        { text: '-', help: 'exclude' },
      ],
      count: (n: number) => (n === 1 ? '1 change' : `${n} changes`),
      show: (n: number) => (n === 1 ? 'Show 1 change' : `Show ${n} changes`),
      none: 'No changes',
      showNone: 'No changes on these days',
    },
  },
  /** The Kind sheet of Activity: what an entry changed. */
  kinds: { expense: 'Expenses', payment: 'Payments', edit: 'Edits' },
  panel: {
    filters: 'Filters',
    activeRow: 'Active filters',
    suggestions: 'Suggestions',
    mine: 'Mine',
    /** Filter-row chips of Activity: who made the change, and its kind. */
    by: 'By',
    kind: 'Kind',
    addFilter: '+ Filter',
    /** The back chip while adding a filter: "‹ 2 filters". */
    filterCount: (n: number) => (n === 1 ? '1 filter' : `${n} filters`),
    backToFilters: (n: number) => `Back to ${n === 1 ? 'the filter' : `the ${n} filters`}`,
    removeFilter: (label: string) => `Remove filter ${label}`,
    tokenLabel: (text: string, help: string) => `${text} filters by ${help}`,
    /** A chip that opens its sheet, or selects its words in the field (gap 60). */
    editFilter: (label: string) => `Change filter ${label}`,
  },
  /** The Category and Paid by sheets (boards ExpensesFilterCategory, ExpensesFilterPaidBy). */
  sheet: {
    noCategory: 'No category matches.',
    me: (name: string) => `Me (${name})`,
    /** A tick box's name: "Ines, 3 expenses". */
    optionLabel: (name: string, count: string) => `${name}, ${count}`,
    clear: 'Clear',
  },
  /** The Date sheet (board ExpensesDatePicker). */
  dateSheet: {
    modesLabel: 'Pick',
    modes: { range: 'Range', day: 'Day', after: 'After', before: 'Before' },
    presets: {
      today: 'Today',
      yesterday: 'Yesterday',
      week: 'This week',
      month: 'This month',
      lastMonth: 'Last month',
      year: 'This year',
    },
    previous: 'Previous month',
    next: 'Next month',
    weekdays: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
    hasExpenses: 'has expenses',
    range: (from: string, to: string) => `${from} – ${to}`,
    after: (day: string) => `After ${day}`,
    before: (day: string) => `Before ${day}`,
    pickEnd: (day: string) => `${day} – tap the last day`,
    startsOn: (day: string) => `← starts ${day}`,
    endsOn: (day: string) => `ends ${day} →`,
  },
};
