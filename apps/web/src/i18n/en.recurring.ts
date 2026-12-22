/** Strings of the recurring bill screens (F05). */
export const recurring = {
  title: 'Recurring bills',
  loading: 'Loading recurring bills.',
  listLabel: 'Recurring bills of this group',
  hint: 'Adds an expense by itself, for example rent every month.',
  manage: 'Manage this bill',
  back: 'Back to recurring bills',
  mark: 'Recurring',
  markDeleted: 'The bill was deleted.',
  detailLink: (title: string) => `Recurring bill ${title}`,
  /** The Repeats row of a run (16 Dec): "Energy · monthly · varies". */
  repeatsLabel: 'Repeats',
  repeatsLine: (title: string, every: string, varies: boolean) =>
    `${title} · ${every}${varies ? ' · varies' : ''}`,
  everyWord: { daily: 'daily', weekly: 'weekly', monthly: 'monthly', yearly: 'yearly' },
  /** The notice of a run that counts an estimate, and its button. */
  estimateNote: (title: string, n: number) =>
    `Estimate: ${
      n === 0
        ? `the usual amount of ${title}`
        : n === 1
          ? `the last ${title} bill`
          : `the average of the last ${n} ${title} bills`
    }. It counts now. Put in the real amount when the bill comes.`,
  putRealBill: 'Put in the real bill',
  status: { active: 'Active', paused: 'Paused', ended: 'Ended' },
  row: {
    next: (date: string) => `Next run: ${date}`,
    nextDue: (date: string) => `Next run: ${date}, added soon`,
    nextNone: 'Next run: none',
    nextPaused: 'Next run: none while paused',
    resumedFrom: (date: string) => `Skips runs before ${date}`,
    broken: 'The schedule is not valid. Edit the bill.',
    every: { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' },
    varies: 'amount varies',
    /** "19th", the day of the month a monthly or yearly bill runs on. */
    day: (n: number) => {
      const teen = n % 100 >= 11 && n % 100 <= 13;
      const end = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10];
      return `${n}${end ?? 'th'}`;
    },
    runs: (n: number) => (n === 1 ? '1 run' : `${n} runs`),
    since: (month: string) => `since ${month}`,
    pause: (title: string) => `Pause ${title}`,
    pauseShort: 'Pause',
    resume: (title: string) => `Resume ${title}`,
    resumeShort: 'Resume',
    remove: (title: string) => `Delete ${title}`,
  },
  resume: {
    date: 'Resume from',
    hint: 'Runs before this date are skipped. This includes runs that came due while the bill was paused.',
  },
  confirmTitle: 'Delete this recurring bill?',
  confirmBody: 'Expenses it already added stay. No new ones are added.',
  confirmYes: 'Delete bill',
  paused: (title: string) => `${title} is paused.`,
  resumed: (title: string, date: string) => `${title} will add runs from ${date}.`,
  deleted: (title: string) => `The recurring bill ${title} was deleted.`,
  saved: (title: string) => `The recurring bill ${title} was saved.`,
  form: {
    titleEdit: 'Edit recurring bill',
    notFound: 'This recurring bill does not exist or was deleted.',
    descriptionHint: 'For example: Rent',
    amountEstimate: 'Amount · Estimate',
    amount: {
      title: 'Amount',
      titleMore: ' changes',
      modesLabel: 'How the amount changes',
      stepsLabel: 'Amount steps',
      modes: { same: 'Same', steps: 'Steps', varies: 'Varies' },
      from: (date: string) => `From ${date}`,
      now: 'Now',
      firstRun: 'First run',
      stepAmount: (date: string) => `Amount from ${date}`,
      removeStep: (date: string) => `Remove the step from ${date}`,
      addStep: 'Change the amount from a date',
      stepDate: 'Step starts',
      estimate: 'Estimate',
      estimateFrom: (n: number) => (n === 1 ? 'The last bill' : `Average of the last ${n} bills`),
      estimateNone: 'The amount above, until a real bill is in',
      estimateHint:
        'Each run counts the estimate at once. Put in the real bill on the expense when it comes.',
      sourcesLabel: 'Estimate from',
      sources: { recent: 'Last bills', amount: 'Set amount' },
      estimateSet: 'The amount above, such as a Direct Debit',
      estimateSetHint:
        'Each run counts the set amount at once. When the real bill comes, put it in on the runs it covers.',
      errors: {
        amount: 'Steps: enter an amount for each step.',
        before: 'Steps: each step starts after the first date.',
        twice: 'Steps: two steps start on the same date.',
      },
    },
    foreignHint: 'Each run uses the rate of its run date and is added when that rate is ready.',
    repeats: 'Repeats every',
    frequencies: { daily: 'Day', weekly: 'Week', monthly: 'Month', yearly: 'Year' },
    anchor: 'First date',
    dayOfMonth: 'Day of month',
    dayOfMonthHint: '29–31 move to a short month’s last day',
    sameDay: 'Same as first date',
    endDate: 'Ends',
    never: 'Never',
    presetNote: (name: string) =>
      `Each run uses the preset ${name} and the members active on its date.`,
    proRata: 'Pro-rata',
    proRataHint: 'By the days each member lives there',
    /** Over Save when days share the bill. */
    byDays: (amount: string) => `${amount} · split by days`,
    past: (n: number) =>
      n === 1
        ? 'The first date is in the past. 1 run is due and will be added as an expense with its own date.'
        : `The first date is in the past. ${n} runs are due and will be added as expenses, each with its own date.`,
    pastCapped: (max: number) => `At most ${max} runs are added at once. The rest follow later.`,
    previewHeading: 'Next 3 runs',
    previewLabel: 'Next runs',
    dueNow: 'Due now',
    previewNone: 'No date after today.',
    save: 'Save recurring bill',
    fixErrors: 'Fix the marked fields, then save again.',
    errors: {
      endBefore: 'Ends: choose a date on or after the first date.',
      preset: 'Saved split: this preset was deleted. Choose another split.',
      needAmount: 'Split: enter the amount first.',
    },
  },
  /** One text for each reason that core gives against a bill (`RecurrenceError.code`). */
  issues: {
    DATE_INVALID: 'One of the dates is not a valid date.',
    RULE_INVALID: 'The schedule is not valid. Check the dates and the day of month.',
    TIME_ZONE_UNKNOWN: 'The group time zone is not known. Check the group settings.',
    LIMIT_INVALID: 'The schedule is not valid.',
    NOT_AN_OCCURRENCE: 'The schedule is not valid.',
    PRESET_MISSING: 'The saved split was deleted. Choose another split.',
    ROSTER_INVALID: 'The members of the group are not valid for this bill.',
    NO_ACTIVE_MEMBERS: 'No member is active on a run date. Check the member dates.',
    SPLIT_UNSUPPORTED:
      'This split cannot repeat. Use Equal or Shares. Pro-rata does not work with exact amounts.',
    CURRENCY_CONVERSION_UNSUPPORTED: 'No rate is ready for the currency of this bill.',
    EXPENSE_INVALID: 'The bill does not make a valid expense. Check the amount and the split.',
  },
} as const;
