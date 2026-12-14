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
    types: {},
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
    csvAbout:
      'One row for each expense and payment, with one column for each member. Deleted entries are left out. The budgets file has one row for each monthly budget, with the spending of this month.',
    csvExpenses: 'Download expenses and payments',
    csvBalances: 'Download balances',
    csvBudgets: 'Download budgets',
    pdfTitle: 'Summary for print (PDF)',
    pdfAbout:
      'A page with balances, suggested transfers, expenses, and totals by category. Your browser prints it. Choose "Save as PDF" there.',
    pdfOpen: 'Open the summary',
    jsonTitle: 'Full copy (JSON)',
    jsonAbout:
      'The whole history of the group, so you can restore it in a new group. The file has no group link, no PIN, and no device data.',
    jsonPhotos:
      'Photos are not in the file. It keeps only their details, such as size and date. After a restore the photos are gone.',
    jsonDownload: 'Download full copy',
    jsonWaiting: (n: number) =>
      n === 1
        ? '1 change has not reached the server yet. It is in the file.'
        : `${n} changes have not reached the server yet. They are in the file.`,
    importAbout: 'Make a new group from a JSON file that Balance exported.',
    rangeLabel: 'Period of the summary',
    failed: 'The file could not be made. Try again.',
    loading: 'Loading the group.',
  },
  import: {
    intro:
      'Pick a JSON file that Balance exported. It makes a new group with a new group link. The old group does not change.',
    fileLabel: 'File to restore',
    photosNote:
      'Photos are not restored. The file keeps only their details, so photos show as missing.',
    checking: 'Checking the file.',
    previewTitle: 'What the file holds',
    previewChanges: 'Changes in the history',
    previewBalances: 'Balances after the restore',
    previewSystem: (n: number) =>
      n === 1
        ? '1 entry was made by a bill that posts by itself. It will show the first member as the author.'
        : `${n} entries were made by bills that post by themselves. They will show the first member as the author.`,
    previewPhotos: (n: number) =>
      n === 1 ? '1 photo will not be restored.' : `${n} photos will not be restored.`,
    confirm: 'Make a new group',
    confirmHint: 'Nothing is saved before you tap this button.',
    working: (done: number, total: number) => `Sending the history: ${done} of ${total}.`,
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
