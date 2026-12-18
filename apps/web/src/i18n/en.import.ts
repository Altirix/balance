/**
 * Strings of the Splitwise import wizard (F13). Merged into `en` as `splitwise`.
 * Text that comes from the file (member names) is never part of a string here: the screens put
 * it in as a plain text child.
 */
/** "1st", "2nd", "3rd", "16th", "22nd". */
function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

export const splitwise = {
  intro:
    'Bring the history of a Splitwise or Settle Up group into this group. Everything is read on this device. Nothing is sent until you confirm.',
  steps: {
    progress: (n: number, total: number) => `Step ${n} of ${total}`,
    nothingSentYet: 'Nothing is sent until you confirm.',
    fileOf: (app: string) => `${app} file`,
  },
  entry: {
    about:
      'Add the expenses and payments of a Splitwise or Settle Up export (CSV file) to this group.',
    unfinished: 'An import is not finished.',
    continue: 'Continue the import',
  },
  file: {
    title: 'The file',
    how: 'In Splitwise, open the group on the web, choose "Export as spreadsheet", and save the CSV file. Only the English export is read. For Settle Up, use its CSV export.',
    settleUpNote:
      'The Settle Up format has not been checked against a real export yet. Look at the check step carefully before you import.',
    label: 'File',
    choose: 'Choose a CSV',
    howTitle: 'How to get the file',
    howSub: 'Splitwise and Settle Up steps',
    sourceLabel: 'Comes from',
    sourceAuto: 'Detect from the file',
    sourceSplitwise: 'Splitwise',
    sourceSettleUp: 'Settle Up',
    unknownSource:
      'Cannot tell which app this file comes from. Choose Splitwise or Settle Up in the list above.',
    limit: (megabytes: number) => `Up to ${megabytes} MB`,
    reading: 'Reading the file',
    tooLarge: (megabytes: number) =>
      `This file is larger than ${megabytes} MB. Export a smaller one.`,
    readFailed: 'Cannot read this file. Choose it again.',
    where: (line: number | null, column: number | null) =>
      line === null ? '' : column === null ? `Line ${line}.` : `Line ${line}, column ${column}.`,
  },
  members: {
    title: 'Match the members',
    about:
      'Names that match a member are already chosen. New members join on the date of their first row.',
    tableLabel: 'Members in the file',
    choiceLabel: (name: string) => `Match for ${name}`,
    optionNew: (name: string) => `New member: ${name}`,
    optionSkip: 'Leave out (all amounts are zero)',
    optionTaken: (name: string) => `${name} (already matched)`,
    skipDisabled: 'Has amounts, so it cannot be left out',
    twice: 'Two columns use the same member. Change one.',
  },
  rates: {
    title: (base: string) => `Rates to ${base}`,
    about:
      'One rate for each currency, used for every row in it. Balances in the original currency do not depend on it.',
    tableLabel: 'Rates',
    label: (from: string, to: string) => `1 ${from} = how many ${to}`,
    /** Placeholder of a rate box: an example rate only, since "For example" does not fit. */
    hint: '0.85',
    aboutFile: (base: string) =>
      `The file has amounts in other currencies. By default the exchange rates written in the file are used, and the rows are converted into ${base}. Currencies with no usable rate in the file need a rate from you.`,
    ownRates: 'Enter my own rates',
    fileCoversAll: (codes: string) => `The file has a rate for every currency: ${codes}.`,
    fileCoversSome: (codes: string) => `The file has rates for: ${codes}.`,
    fileIgnored: 'The rates in the file are ignored. Enter a rate for each currency.',
    rowsIn: (n: number, code: string) => `${n} ${n === 1 ? 'row' : 'rows'} in ${code}`,
  },
  repeats: {
    title: 'Repeat bills',
    about:
      'These rows look like bills that come back. Each one you keep becomes a recurring bill, and its rows become its runs, with their own amounts and splits. Nothing is saved until you tap Import.',
    none: 'No rows come back once a month under one name, so no recurring bills are made.',
    rows: (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`,
    keep: 'Make it a recurring bill',
    repeats: 'Repeats',
    everyMonth: (day: number) => `Every month on the ${ordinal(day)}`,
    amount: 'Amount',
    amountLabel: 'Kind of amount',
    modes: { same: 'Same', steps: 'Steps', varies: 'Varies' },
    sameSub: (amount: string) => `Same · ${amount} each run`,
    stepsSub: 'Steps, from the rows',
    stepFrom: (amount: string, month: string) => `${amount} from ${month}`,
    variesSub: (estimate: string) => `Varies · estimate ${estimate}, the last 3 rows`,
    runs: 'Runs',
    runsSub: (from: string, to: string, n: number) =>
      `${from} – ${to} · ${n} ${n === 1 ? 'row' : 'rows'}`,
    extra: (n: number) =>
      n === 1
        ? '1 month had 2 rows: the second stays an expense'
        : `${n} months had 2 rows: the second stays an expense`,
    ended: 'ended: no more runs',
    nextRun: 'Next run',
    nextRunSub: (date: string) => `${date}, added after the import`,
    notRepeats: 'Not repeats',
    noSetDay: (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}, no set day`,
    keepLabel: (name: string) => `Make ${name} a recurring bill`,
    checkAbout: (expenses: number) =>
      `Runs are expenses too: the ${expenses} expenses include them. Undo the import later and the bills go with it.`,
  },
  preview: {
    working: 'Checking the file',
    failed: 'Cannot check the file. Go back and choose it again.',
    nothingSaved: 'Nothing is saved until you tap Import.',
    countsTitle: 'What will be added',
    recurringBills: 'Recurring bills',
    runs: 'Runs of those bills',
    countsLabel: 'Counts',
    rows: 'Rows read',
    membersCreated: 'New members',
    membersMapped: 'Existing members used',
    membersSkipped: 'Members left out',
    events: 'Entries in the log',
    dateRange: 'Dates',
    dateRangeValue: (from: string, to: string) => `${from} to ${to}`,
    membersLabel: 'Member choices',
    actionCreate: 'New member',
    actionMap: (name: string) => `Existing member: ${name}`,
    actionSkip: 'Left out',
    balanceAbout: 'Each balance in the file must match the balance the import creates.',
    fileValue: (amount: string) => `File ${amount}`,
    rowsSumValue: (amount: string) => `File rows ${amount}`,
    rowsValue: (rows: number, skipped: number, problems: number) =>
      `${rows} · ${skipped} skipped · ${problems} with a problem`,
    balanceLabel: (currency: string) => `Balances in ${currency}`,
    matchYes: 'Matches',
    matchNo: 'Differs',
    matchNoTotal: 'No total in file',
    matchMarkYes: '✓',
    matchMarkNo: '✗',
    currencyHeading: (currency: string, rate: string | null, base: string, isBase: boolean) =>
      isBase || rate === null ? currency : `${currency} · 1 ${currency} = ${rate} ${base}`,
    currencyBad: 'Some balances in this currency do not match.',
    baseTitle: (base: string) => `In ${base} after import`,
    baseLabel: (base: string) => `Balances in ${base} after the import`,
    baseNote: 'Each row is rounded once, so a balance can differ from the total by a few cents.',
    warningsTitle: 'Warnings',
    warningsAbout: 'You can still import. Read these first.',
    receiptsNotImported: (n: number) =>
      `${n} ${n === 1 ? 'row has' : 'rows have'} a receipt link. Links are not opened and not imported.`,
    warningText: {
      SPLIT_ADJUSTED:
        'In some rows the split amounts did not add up to the amount paid. The split was scaled to the amount paid.',
      FILE_RATES_IGNORED:
        'The file does not use the group currency as its main currency, so its exchange rates are ignored. Enter your own rates.',
      FILE_RATE_INVALID:
        'An exchange rate in the file is not usable. Enter a rate for that currency.',
      RATE_CONVERTED_DIFFERS:
        'In some rows the converted amount in the file differs from the amount at the file rate. The rate is used.',
      RATES_VARY_BY_ROW:
        'Rows in one currency have different rates in the file. Each row keeps its own rate.',
    } as Readonly<Record<string, string>>,
    skippedReason: {
      ZERO_NET: 'Nobody owes anything for this row',
      ZERO_COST: 'The cost is zero',
    },
    blockersTitle: 'Problems to fix',
    blockersAbout:
      'The import cannot start until these are fixed. Go back to change the choices, or choose another file.',
    line: (line: number | null, column: number | null) =>
      line === null ? '' : column === null ? `Line ${line}` : `Line ${line}, column ${column}`,
    more: (n: number) => `and ${n} more`,
    ready: 'The check passed. The balances match the file.',
    notReady: 'The import is blocked.',
    import: 'Import',
    tooLarge:
      'This file is too large for one import. Split it into smaller files and import them one after another.',
    importHint:
      'This adds the entries to the group for everyone. You can undo the whole import later in the activity log.',
  },
  run: {
    title: 'Importing',
    keepOpen: 'Keep this page open. If you leave, you can continue from Settings.',
    sending: (sent: number, total: number) => `Sent ${sent} of ${total}`,
    progressLabel: 'Import progress',
    stalled:
      'The import stopped before it finished. Nothing is shown in the group until the last step is accepted. Check the connection and try again.',
    refused: (n: number) =>
      n === 1
        ? 'The server refused 1 entry, so the import cannot be completed. Nothing was added to the group.'
        : `The server refused ${n} entries, so the import cannot be completed. Nothing was added to the group.`,
    refusedLimit:
      'This group already has unfinished imports on the server. Cancel this import, wait a moment, and try again.',
    refusedSize:
      'This file is too large for one import. Nothing was added to the group. Split it into smaller files and import them one after another.',
    tooLarge:
      'This file is too large for one import. Split it into smaller files and import them one after another.',
    noRoom: (used: number, adding: number, limit: number) =>
      `This import does not fit. The group already holds about ${used} entries, the import adds ${adding}, and a group holds at most ${limit}. Nothing was sent. Import a smaller file, or use a new group.`,
    discard: 'Cancel this import',
    resuming: 'An earlier import was not finished. Continuing it.',
  },
  done: {
    title: 'Import finished',
    body: (expenses: number, payments: number, members: number) =>
      `Added ${expenses} ${expenses === 1 ? 'expense' : 'expenses'}, ${payments} ${payments === 1 ? 'payment' : 'payments'}, and ${members} new ${members === 1 ? 'member' : 'members'}.`,
    undoHint: 'To undo the whole import, open the activity log and tap "Undo import".',
    openBalances: 'See the balances',
  },
  openBatch: {
    title: 'An import is not finished',
    body: (who: string, when: string) =>
      `${who} started an import ${when} that was never finished. It is not shown in the group, and it takes one of the few places for imports.`,
    whoUnknown: 'A member',
    whenUnknown: 'earlier',
    close: 'Close unfinished import',
    confirmTitle: 'Close this import?',
    confirmBody:
      'The entries of this import stay hidden and the import cannot be continued. Nothing in the group changes.',
    confirm: 'Close import',
    closing: 'Closing',
    failed: 'Could not close the import. Try again.',
  },
  undo: {
    actionLabel: (sentence: string) => `Undo import: ${sentence}`,
    restoreActionLabel: (sentence: string) => `Undo restore: ${sentence}`,
    dialogTitle: 'Undo this import?',
    dialogBody:
      'Everything that this import added is removed from the group. The members it added are archived, not deleted.',
    countsLabel: 'What will be removed',
    colCount: 'Count',
    members: 'Members archived',
    editedTitle: 'Changed after the import',
    editedBody: 'These were edited after the import. They are removed too.',
    historyNote: 'This adds a new entry to the log. History is never erased.',
    cancel: 'Keep the import',
    failed: 'Could not undo this import. Reload and try again.',
    restoreTitle: 'Undo this restore?',
    restoreBody:
      "What the backup added is removed, and the group's own data that it replaced comes back. Members the backup added are archived, not deleted.",
    restoreCounts: 'What changes',
    expensesRemoved: 'Backup expenses removed',
    paymentsRemoved: 'Backup payments removed',
    expensesBack: 'Expenses back',
    paymentsBack: 'Payments back',
    restoreConfirm: 'Undo restore',
    restoreCancel: 'Keep the restore',
  },
} as const;
