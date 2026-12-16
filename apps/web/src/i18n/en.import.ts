/**
 * Strings of the Splitwise import wizard (F13, unit M4-09). Merged into `en` as `splitwise`.
 * Text that comes from the file (member names) is never part of a string here: the screens put
 * it in as a plain text child.
 */
export const splitwise = {
  title: 'Import from another app',
  intro:
    'Bring the history of a Splitwise or Settle Up group into this group. Everything is read on this device. Nothing is sent until you confirm.',
  back: 'Back to settings',
  steps: {
    label: 'Steps',
    progress: (n: number, total: number) => `Step ${n} of ${total}`,
    file: 'Choose file',
    members: 'Match members',
    rates: 'Exchange rates',
    preview: 'Check',
  },
  entry: {
    title: 'Import from another app',
    about:
      'Add the expenses and payments of a Splitwise or Settle Up export (CSV file) to this group.',
    open: 'Import from another app',
    unfinished: 'An import is not finished.',
    continue: 'Continue the import',
  },
  link: {
    fromExport: 'Import from another app',
    fromExportAbout: 'Have a Splitwise or Settle Up export? Add it to this group.',
  },
  landing: {
    restore: 'Restore from a file',
  },
  file: {
    title: 'Choose the file',
    how: 'In Splitwise, open the group on the web, choose "Export as spreadsheet", and save the CSV file. Only the English export is read. For Settle Up, use its CSV export.',
    settleUpNote:
      'The Settle Up format has not been checked against a real export yet. Look at the check step carefully before you import.',
    label: 'File (CSV)',
    sourceLabel: 'App the file comes from',
    sourceAuto: 'Detect from the file',
    sourceSplitwise: 'Splitwise',
    sourceSettleUp: 'Settle Up',
    detected: (app: string) => `Detected: ${app}`,
    unknownSource:
      'Cannot tell which app this file comes from. Choose Splitwise or Settle Up in the list above.',
    limit: (megabytes: number) => `The file can be up to ${megabytes} MB.`,
    reading: 'Reading the file',
    tooLarge: (megabytes: number) =>
      `This file is larger than ${megabytes} MB. Export a smaller one.`,
    readFailed: 'Cannot read this file. Choose it again.',
    notOk: 'This file cannot be imported.',
    where: (line: number | null, column: number | null) =>
      line === null ? '' : column === null ? `Line ${line}.` : `Line ${line}, column ${column}.`,
    loaded: (name: string) => `File: ${name}`,
    summary: (rows: number, members: number) =>
      `${rows} ${rows === 1 ? 'row' : 'rows'} and ${members} ${members === 1 ? 'member' : 'members'} found.`,
    rowErrors: (n: number) =>
      n === 1
        ? '1 row has a problem. You can see it in the check step.'
        : `${n} rows have a problem. You can see them in the check step.`,
    another: 'Choose another file',
  },
  members: {
    title: 'Match the members',
    about:
      'Each person in the Splitwise file is one column. Say who it is in this group. Names that match a member are already chosen.',
    tableLabel: 'Members in the file',
    colName: 'In the file',
    colChoice: 'In this group',
    choiceLabel: (name: string) => `Match for ${name}`,
    kindNew: 'Add as a new member',
    kindExisting: 'Use a member of this group',
    kindSkip: 'Leave out',
    optionNew: (name: string) => `New member: ${name}`,
    optionSkip: 'Leave out (all amounts are zero)',
    optionTaken: (name: string) => `${name} (already matched)`,
    skipDisabled: 'This column has amounts, so it cannot be left out.',
    twice: 'Two columns use the same member. Change one.',
    newNote: 'New members join on the date of their first row.',
  },
  rates: {
    title: 'Exchange rates',
    about: (base: string) =>
      `The file has amounts in other currencies. Enter one rate for each. It is used for every row in that currency, and the rows are converted into ${base}. The balances in the original currency do not depend on the rate.`,
    tableLabel: 'Rates',
    label: (from: string, to: string) => `1 ${from} = how many ${to}`,
    hint: 'For example 0.85',
    aboutFile: (base: string) =>
      `The file has amounts in other currencies. By default the exchange rates written in the file are used, and the rows are converted into ${base}. Currencies with no usable rate in the file need a rate from you.`,
    ownRates: 'Enter my own rates',
    fileCoversAll: (codes: string) => `The file has a rate for every currency: ${codes}.`,
    fileCoversSome: (codes: string) => `The file has rates for: ${codes}.`,
    fileIgnored: 'The rates in the file are ignored. Enter a rate for each currency.',
    rowsIn: (n: number, code: string) => `${n} ${n === 1 ? 'row' : 'rows'} in ${code}`,
  },
  preview: {
    title: 'Check before you import',
    working: 'Checking the file',
    failed: 'Cannot check the file. Go back and choose it again.',
    nothingSaved: 'Nothing is saved until you tap Import.',
    countsTitle: 'What will be added',
    countsLabel: 'Counts',
    rows: 'Rows read',
    expenses: 'Expenses',
    settlements: 'Payments',
    skipped: 'Rows skipped',
    rowErrors: 'Rows with a problem',
    membersCreated: 'New members',
    membersMapped: 'Existing members used',
    membersSkipped: 'Members left out',
    events: 'Entries in the log',
    dateRange: 'Dates',
    dateRangeValue: (from: string, to: string) => `${from} to ${to}`,
    membersTitle: 'Members',
    membersLabel: 'Member choices',
    colSource: 'In the file',
    colAction: 'In this group',
    actionCreate: 'New member',
    actionMap: (name: string) => `Existing member: ${name}`,
    actionSkip: 'Left out',
    balanceTitle: 'Balances',
    balanceAbout:
      'Each balance in the file is compared with the balance that the import will create. They must match.',
    balanceLabel: (currency: string) => `Balances in ${currency}`,
    colMember: 'Member',
    colTotalRow: 'Total row in file',
    colRowsBalance: "Balance from the file's rows",
    colImported: 'After import',
    colMatch: 'Match',
    matchYes: 'Matches',
    matchNo: 'Differs',
    matchNoTotal: 'No total in file',
    matchMarkYes: '✓',
    matchMarkNo: '✗',
    currencyHeading: (currency: string, rate: string | null, base: string, isBase: boolean) =>
      isBase || rate === null ? currency : `${currency} (1 ${currency} = ${rate} ${base})`,
    currencyOk: 'All balances in this currency match.',
    currencyBad: 'Some balances in this currency do not match.',
    baseTitle: (base: string) => `Balances in ${base} after import`,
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
    skippedTitle: 'Rows left out',
    skippedLabel: 'Rows left out',
    skippedReason: {
      ZERO_NET: 'Nobody owes anything for this row',
      ZERO_COST: 'The cost is zero',
    },
    blockersTitle: 'Problems to fix',
    blockersAbout:
      'The import cannot start until these are fixed. Go back to change the choices, or choose another file.',
    line: (line: number | null, column: number | null) =>
      line === null ? '' : column === null ? `Line ${line}` : `Line ${line}, column ${column}`,
    lineLabel: 'Line',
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
    finishing: 'Finishing the import',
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
    retry: 'Try again',
    discard: 'Cancel this import',
    discarded: 'The import was cancelled. Nothing was added to the group.',
    resuming: 'An earlier import was not finished. Continuing it.',
  },
  done: {
    title: 'Import finished',
    body: (expenses: number, payments: number, members: number) =>
      `Added ${expenses} ${expenses === 1 ? 'expense' : 'expenses'}, ${payments} ${payments === 1 ? 'payment' : 'payments'}, and ${members} new ${members === 1 ? 'member' : 'members'}.`,
    undoHint: 'To undo the whole import, open the activity log and tap "Undo import".',
    openActivity: 'Open the activity log',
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
    keep: 'Keep it',
    closing: 'Closing',
    closed: 'The import was closed.',
    failed: 'Could not close the import. Try again.',
  },
  controls: {
    next: 'Next',
    back: 'Back',
    cancel: 'Cancel',
  },
  undo: {
    action: 'Undo import',
    actionLabel: (sentence: string) => `Undo import: ${sentence}`,
    dialogTitle: 'Undo this import?',
    dialogBody:
      'Everything that this import added is removed from the group. The members it added are archived, not deleted.',
    countsLabel: 'What will be removed',
    colWhat: 'What',
    colCount: 'Count',
    expenses: 'Expenses',
    payments: 'Payments',
    members: 'Members archived',
    editedTitle: 'Changed after the import',
    editedBody: 'These were edited after the import. They are removed too.',
    balancesTitle: 'Balances after undo',
    balancesNone: 'Balances do not change.',
    historyNote: 'This adds a new entry to the log. History is never erased.',
    confirm: 'Undo import',
    cancel: 'Keep the import',
    saving: 'Saving',
    failed: 'Could not undo this import. Reload and try again.',
    unavailable: 'This import cannot be undone now. Reload and try again.',
    alreadyUndone: 'Import undone',
  },
} as const;
