/** Strings of export and import (F13). Merged into `en` as `exportData`. */
export const exportData = {
  csv: {
    columns: {
      type: 'Type',
      subcategory: 'Sub-category',
      original: 'Original amount',
      base: (currency: string) => `Base amount (${currency})`,
    },
    /** Value of the "Refund of" column: the date and description of the original expense. */
    refundOf: (date: string, title: string) => `${date} ${title}`,
    paymentDescription: (from: string, to: string) => `${from} paid ${to}`,
    totalBalance: 'Total balance',
    balances: {
      balance: (currency: string) => `Balance (${currency})`,
      owed: 'Is owed',
      owes: 'Owes',
    },
    budgets: {
      amount: (currency: string) => `Budget per month (${currency})`,
      month: 'Month',
      spent: (currency: string) => `Spent (${currency})`,
      left: (currency: string) => `Left (${currency})`,
      within: 'Within budget',
      over: 'Over budget',
    },
  },
  print: {
    title: 'Group summary',
    printButton: 'Print or save as PDF',
    printHint: 'Choose "Save as PDF" as the printer to get a PDF file.',
    loading: 'Preparing the summary.',
    periodAll: 'All dates',
    periodRange: (from: string, to: string) => `${from} to ${to}`,
    periodFrom: (from: string) => `From ${from}`,
    periodUntil: (to: string) => `Until ${to}`,
    noExpenses: 'No expenses in this period.',
    generated: (date: string) => `Made on ${date}`,
    balancesNote: 'Balances count every expense and payment, whatever the period.',
    transfersTitle: 'Suggested transfers',
    noTransfers: 'Nobody owes anything.',
    transferLine: (from: string, to: string, amount: string) => `${from} pays ${to} ${amount}`,
    categoriesTitle: 'Totals by category',
    columnBase: 'In group currency',
    budgetsTitle: 'Budgets',
    budgetsNote: (month: string) => `Spending is counted for ${month}.`,
    budgetsNeedMonth:
      'The budgets are monthly. Spent and left show when the period is one whole month.',
    columnBudget: 'Budget per month',
    columnSpent: 'Spent',
    columnLeft: 'Left',
  },
  screen: {
    intro: 'Take your data out of Balance.',
    csvTitle: 'Spreadsheet (CSV)',
    csvExpenses: 'Expenses and payments',
    csvExpensesSub: 'One column per member',
    csvExpensesName: 'Download expenses and payments',
    csvBalances: 'Balances',
    csvBalancesName: 'Download balances',
    csvBudgets: 'Budgets',
    csvBudgetsSub: 'One row per monthly budget',
    csvBudgetsName: 'Download budgets',
    pdfTitle: 'Summary for print',
    pdfFormat: 'PDF',
    period: 'Period',
    periodSub: 'This month, last month, this year, all or custom',
    pdfOpen: 'Open the summary',
    pdfOpenSub: 'Choose Save as PDF there',
    backupTitle: 'Backup',
    zipDownload: 'Download with photos',
    zipSub: 'ZIP: the history and every photo',
    zipWorking: (done: number, total: number) => `Getting the photos: ${done} of ${total}.`,
    zipMissing: (n: number) =>
      n === 1
        ? '1 photo is not in the file. It is not on this device and the server did not send it.'
        : `${n} photos are not in the file. They are not on this device and the server did not send them.`,
    jsonDownload: 'Download without photos',
    jsonPhotos: 'JSON: photo details only',
    jsonWaiting: (n: number) =>
      n === 1
        ? '1 change has not reached the server yet. It is in the file.'
        : `${n} changes have not reached the server yet. They are in the file.`,
    restoreSub: 'ZIP or JSON · replaces this group’s data',
    importRow: 'Splitwise or Settle Up',
    importSub: 'CSV export · added to this group',
    failed: 'The file could not be made. Try again.',
    loading: 'Loading the group.',
  },
  /** Restore a backup into the group that is open: it replaces this group's data. */
  into: {
    intro:
      'Pick a ZIP or JSON file that Balance exported. Its data replaces this group’s expenses, payments, own categories, presets and recurring bills. You can undo it in Activity.',
    step: (n: number) => `Step ${n} of 2 · Balance backup`,
    replacedTitle: (group: string) => `Replaced in ${group}`,
    ownCategories: 'Own categories',
    next: 'Next',
    /** The words of the member step, in the shape of `splitwise.members`. */
    members: {
      title: 'Match the members',
      tableLabel: 'Members of the backup',
      choiceLabel: (name: string) => `Member for ${name}`,
      optionNew: (name: string) => `New member: ${name}`,
      optionTaken: (name: string) => `${name} (chosen above)`,
      twice: 'Two members of the backup use the same member. Change one.',
      about:
        'Names that match a member are already chosen. Members who are not in the backup stay in the group.',
    },
    replace: (group: string) => `Replace ${group}’s data`,
    confirmTitle: (group: string) => `Replace ${group}’s data?`,
    confirmBody: (group: string, what: string, others: string | null) =>
      `This deletes ${what} now in ${group}${others === null ? '' : `, with ${others}`}, then adds what the backup holds. It changes the group for every member.`,
    nothingNow: 'nothing',
    expenses: (n: number) => (n === 1 ? 'the 1 expense' : `the ${n} expenses`),
    payments: (n: number) => (n === 1 ? '1 payment' : `${n} payments`),
    categories: (n: number) => (n === 1 ? 'own category' : `${n} own categories`),
    its: (things: string) => `its ${things}`,
    presets: (n: number) => (n === 1 ? 'preset' : `${n} presets`),
    bills: (n: number) => (n === 1 ? 'recurring bill' : `${n} recurring bills`),
    and: (a: string, b: string) => `${a} and ${b}`,
    confirmKeep: 'Members, the group link and the PIN stay. To go back, undo it in Activity.',
    confirmYes: 'Replace for everyone',
    failed: 'The restore could not start. Try again.',
    working: (done: number, total: number) => `Replacing the data: ${done} of ${total}.`,
    stalled:
      'The restore is not complete yet. What was sent is on this device. Check your connection and try again.',
    refused: (n: number) =>
      n === 1
        ? 'The server refused 1 change. The group may be incomplete. You can undo the restore in Activity.'
        : `The server refused ${n} changes. The group may be incomplete. You can undo the restore in Activity.`,
    doneTitle: 'Backup restored',
    doneBody: (group: string) =>
      `${group} now holds the backup’s data. To go back, undo the restore in Activity.`,
    openActivity: 'Open Activity',
    errors: {
      currency: (file: string, here: string) =>
        `The backup is in ${file} and this group is in ${here}. A backup can only replace a group with the same currency.`,
      tooLarge: 'The backup and this group have too many entries to replace in one go.',
      replay: 'The backup does not fit this group. Nothing was changed.',
    },
  },
  import: {
    intro:
      'Pick a ZIP or JSON file that Balance exported. It makes a new group with a new group link. The old group does not change.',
    fileTitle: 'The file',
    fileLabel: 'File',
    fileSub: 'Exported by Balance',
    choose: 'Choose a file',
    photosNote:
      'A ZIP brings the photos back. A JSON file keeps only their details, so photos show as missing.',
    checking: 'Checking the file.',
    previewTitle: 'In the file',
    previewPeriod: (from: string, to: string) => `${from} – ${to}`,
    previewChanges: 'Changes in the history',
    previewBalances: 'Balances after the restore',
    previewSystem: (n: number) =>
      n === 1
        ? '1 entry was made by a bill that posts by itself. It will show the first member as the author.'
        : `${n} entries were made by bills that post by themselves. They will show the first member as the author.`,
    previewPhotos: (n: number) =>
      n === 1 ? '1 photo will not be restored.' : `${n} photos will not be restored.`,
    previewPhotosBack: (n: number) =>
      n === 1 ? '1 photo will be restored.' : `${n} photos will be restored.`,
    previewPhotosMissing: (n: number) =>
      n === 1
        ? '1 photo is not in the file and will not be restored.'
        : `${n} photos are not in the file and will not be restored.`,
    confirm: 'Make a new group',
    progressLabel: 'Restore progress',
    working: (done: number, total: number) => `Sending the history: ${done} of ${total}.`,
    workingPhotos: (done: number, total: number) => `Sending the photos: ${done} of ${total}.`,
    photosWaiting: (n: number) =>
      n === 1
        ? '1 photo has not reached the server yet. The app sends it when you open the group.'
        : `${n} photos have not reached the server yet. The app sends them when you open the group.`,
    photosNoRoom: (n: number) =>
      n === 1
        ? 'The group has no room on the server for 1 more photo. It waits on this device and goes out once the host raises the group limit.'
        : `The group has no room on the server for ${n} more photos. They wait on this device and go out once the host raises the group limit.`,
    photosRefused: (n: number) =>
      n === 1 ? 'The server refused 1 photo.' : `The server refused ${n} photos.`,
    creating: 'Making the new group.',
    stalled:
      'The history is not complete yet. The new group is on this device. Check your connection and try again.',
    refusedRates:
      'The server has no exchange rate history for some dates in this file, so the group could not be restored in full. This is a server setting. Ask the person who runs this server to load more rate history, or restore the file on a server that has it.',
    refused: (n: number) =>
      n === 1
        ? 'The server refused 1 change. The new group may be incomplete.'
        : `The server refused ${n} changes. The new group may be incomplete.`,
    openAnyway: 'Open the new group',
    failedCreate: 'The new group could not be made. Check your connection and try again.',
    creationClosed:
      'New groups are created by the person who runs this server. Ask them for a link. A restore makes a new group, so it needs that too.',
    errors: {
      tooLarge: (mb: number) => `The file is too large. The limit is ${mb} MB.`,
      notJson: 'This is not a JSON file.',
      notZip: 'This ZIP file is damaged or is not a Balance backup.',
      notExport: 'This is not a Balance export file.',
      newerVersion:
        'This file comes from a newer version of Balance. Update the app and try again.',
      invalid: 'The file is damaged or was changed. Nothing was saved.',
      tooManyEvents: (n: number) => `The file has more than ${n} changes in its history.`,
      replay: 'The history in the file does not add up. Nothing was saved.',
      balances: 'The balances in the file do not match its history. Nothing was saved.',
      creator: 'The file has no creator member. Nothing was saved.',
      author: 'An entry names an author who is not a member. Nothing was saved.',
    },
  },
} as const;
