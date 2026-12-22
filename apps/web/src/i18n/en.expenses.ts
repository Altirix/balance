/**
 * Strings of the expense screens (list, form, split editor, detail).
 * Merged into the dictionary in `en.ts` as `en.expenses`.
 */
import type { SplitErrorCode } from '@balance/core';

/** The two problems every expense-like form has: one text each, used by every table below. */
const amountAboveZero = 'Amount: enter a number above 0.';
const choosePayer = 'Paid by: choose who paid.';

const splitErrors = {
  EXPENSE_ZERO: amountAboveZero,
  NO_PARTICIPANTS: 'Split: tick at least one member who has a share.',
  UNKNOWN_MEMBER: 'Split: a member in this split is not in the group. Remove that member.',
  PAYERS_SUM_MISMATCH: 'Paid by: the payer amounts do not add up to the total.',
  SIGN_MISMATCH: 'Split: use positive numbers.',
  MONEY_NOT_INTEGER: 'Split: one amount is not valid. Check the numbers.',
  MONEY_OUT_OF_RANGE: 'Split: one amount is too large.',
  DUPLICATE_MEMBER: 'Split: a member appears twice. Remove the copy.',
  NO_PAYERS: choosePayer,
  SHARES_SUM_MISMATCH: 'Split: the shares do not add up to the total.',
  PERCENT_OUT_OF_RANGE: 'Split: each percent must be from 0 to 100.',
  PERCENT_SUM_MISMATCH: 'Split: the percents must add up to 100.',
  WEIGHT_OUT_OF_RANGE: 'Split: one share is too large.',
  WEIGHT_SUM_ZERO: 'Split: give at least one member a share above 0.',
  METHOD_UNKNOWN: 'Split: choose a split method.',
  NO_ASSIGNED_ITEMS: 'Split: add at least one item with a price above 0.',
  RECEIPT_TOTAL_MISMATCH: 'Split: the receipt total differs from the amount. Open Edit and apply.',
  ITEM_UNASSIGNED: 'Split: give every item at least one member.',
  ITEM_WEIGHT_SUM_ZERO: 'Split: give every item at least one member.',
  ITEM_AMOUNT_NEGATIVE: 'Split: tax, service, tip, and discount cannot be negative.',
  ITEM_DISCOUNT_EXCEEDS_ITEMS: 'Discount: it cannot be more than the items add up to.',
  ITEM_REFUND_UNSUPPORTED: 'Split: a refund cannot use the Item method. Choose another method.',
  ITEM_SUBTOTAL_NEGATIVE: 'Split: a member has only discount lines. Give them an item too.',
  RECEIPT_TOO_LARGE:
    'Split: a receipt holds at most 2,000 item and member pairs. Put fewer members on each item.',
  ITEM_TAX_GROUP_DUPLICATE: 'Tax: a tax code appears twice. Remove the copy.',
  ITEM_TAX_CODE_UNKNOWN: 'Tax: an item has a tax code with no tax amount. Fix the code.',
  ITEM_TAX_GROUPS_EXCEED_TAX: 'Tax: the tax codes add up to more than the tax.',
  ITEM_TAX_GROUP_EMPTY: 'Tax: a tax code has tax but no items. Give it an item or remove it.',
} as const satisfies Record<SplitErrorCode, string>;

/** Codes that core `validatePayerLines` and `splitAmongPayers` can throw. */
type PayerErrorCode = Extract<
  SplitErrorCode,
  | 'EXPENSE_ZERO'
  | 'NO_PAYERS'
  | 'UNKNOWN_MEMBER'
  | 'DUPLICATE_MEMBER'
  | 'MONEY_NOT_INTEGER'
  | 'MONEY_OUT_OF_RANGE'
  | 'SIGN_MISMATCH'
  | 'PAYERS_SUM_MISMATCH'
>;

const payerErrors = {
  EXPENSE_ZERO: amountAboveZero,
  NO_PAYERS: choosePayer,
  UNKNOWN_MEMBER: 'Paid by: a payer is not in the group. Remove that payer.',
  DUPLICATE_MEMBER: 'Paid by: a member appears twice. Remove the copy.',
  MONEY_NOT_INTEGER: 'Paid by: one amount is not valid. Check the numbers.',
  MONEY_OUT_OF_RANGE: 'Paid by: one amount is too large.',
  SIGN_MISMATCH: 'Paid by: use positive numbers.',
  PAYERS_SUM_MISMATCH: 'Paid by: the payer amounts do not add up to the total.',
} as const satisfies Record<PayerErrorCode, string>;

/** "Ana", "Ana and Ben", "Ana and 2 others". The caller sorts the names. */
function namesPhrase(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names[0]} and ${names.length - 1} others`;
}

export const expenses = {
  scanEntry: {
    /** The pill in the New expense header (board AddExpense). */
    pill: 'Scan',
    hint: 'Take a photo and we read the items for you.',
  },
  /** Soft warning in the expense form: allowed, but worth a look. */
  inactiveWarning: (names: string, count: number, date: string) =>
    `${names} ${count === 1 ? 'is' : 'are'} not active on ${date}. You can still save this expense.`,
  /** Soft warning on a saved expense, for example after a leave date came from another device. */
  inactiveOnExpense: (names: string, count: number, date: string) =>
    `${names} ${count === 1 ? 'is' : 'are'} not active on ${date}. The expense still counts.`,
  methods: {
    equal: 'Equal',
    exact: 'Exact',
    percent: 'Percent',
    weight: 'Shares',
    item: 'Item',
  },
  common: {
    notFoundBody: 'This expense does not exist or was deleted.',
    pendingBadge: 'Waiting to sync',
    /** The second sentence of a progress line, "£40.00 of £60.00 paid. £20.00 to go." */
    toGo: (diff: string) => `${diff} to go.`,
  },
  list: {
    empty: 'No expenses yet.',
    emptyAction: 'Add the first expense',
    /** Two or more payers, the one who paid most first: "Ana and Ben paid", "Ana and 2 others paid". */
    severalPaid: (names: readonly string[]) => `${namesPhrase(names)} paid`,
    /** The row's second line (board Expenses): "Marta paid · your share €9.50". */
    rowShare: (amount: string) => `your share ${amount}`,
    rowNotInSplit: 'not in the split',
    /** Who paid, on the row (gap 66): "Marta paid", "Marta +1 paid". */
    rowPaid: (first: string, others: number) =>
      others === 0 ? `${first} paid` : `${first} +${others} paid`,
    /** Who a refund went to (row states board): "To Ines", "To Ines +1". */
    rowTo: (first: string, others: number) =>
      others === 0 ? `To ${first}` : `To ${first} +${others}`,
    /** An item split (gap 65). */
    rowToAssign: (n: number) => (n === 1 ? '1 item to assign' : `${n} items to assign`),
    rowItemsYours: (mine: number, total: number) => `${mine} of ${total} items yours`,
    /** A refund row's title (row states board). */
    rowRefundTitle: (title: string) => (/^refund\b/i.test(title) ? title : `Refund: ${title}`),
    rowRefunded: 'refunded',
    rowPartRefunded: 'part refunded',
    /** The group-currency amount under a provisional rate (gap 62). */
    rowApprox: (amount: string) => `≈ ${amount}`,
    /** A run that counts an estimate (16 Dec "Varies"): its second line and the word under it. */
    rowEstimate: 'Estimate · put in the bill',
    rowEstimateUnder: 'estimate',
    /** The link name: title, amount, who paid, date. */
    rowLabel: (title: string, amount: string, paid: string, date: string) =>
      `${title}, ${amount}, ${paid}, ${date}`,
    /** Shown count of the filtered list. */
    resultCount: (n: number) => (n === 1 ? '1 expense' : `${n} expenses`),
    /** Count and total of the filtered list: "7 expenses, £212.40", then " · 2 payments"
     *  and " · 1 upcoming" if any. The total leaves upcoming expenses out. */
    resultLine: (n: number, total: string, payments = 0, upcoming = 0) => {
      const paid = payments === 1 ? '1 payment' : `${payments} payments`;
      // Only payments or upcoming expenses: no "0 expenses, £0.00" before them.
      const spent = `${n === 1 ? '1 expense' : `${n} expenses`}, ${total}`;
      return [
        ...(n === 0 && payments + upcoming > 0 ? [] : [spent]),
        ...(payments === 0 ? [] : [paid]),
        ...(upcoming === 0 ? [] : [`${upcoming} upcoming`]),
      ].join(' · ');
    },
    /** The head of a day after today: "Upcoming · Thu 24 Dec". */
    upcomingDay: (day: string) => `Upcoming · ${day}`,
    /** A payment row (mirrored row, 16 Dec): "Ana → Ben". */
    paymentTitle: (from: string, to: string) => `${from} → ${to}`,
    /** A payment row's second line: whose side the viewer is on. */
    paymentMeta: {
      paid: 'Payment · you paid',
      got: 'Payment · to you',
      other: 'Payment',
    },
    showMore: (shown: number, total: number) => `Show more expenses (${shown} of ${total})`,
    listLabel: 'Expenses and payments, newest first',
  },
  form: {
    titleAdd: 'New expense',
    /** Title of the card with Description, Date and Category. */
    details: 'Details',
    /** Placeholder of the description field (the visible label stays). */
    descriptionHint: 'For example: Groceries',
    payers: {
      names: (names: readonly string[]) => (names.length === 0 ? 'nobody yet' : namesPhrase(names)),
      // The Paid by card (boards AddExpense, AddExpenseMore)
      cardTotal: (paid: string, total: string) => `${paid} of ${total}`,
      addAsPayer: (name: string) => `Add ${name} as a payer`,
      addPayerLabel: 'Add a payer:',
      remove: (name: string) => `Remove ${name} as payer`,
      amountLabel: (name: string) => `${name}: amount paid`,
      progress: (paid: string, total: string) => `${paid} of ${total} paid`,
      short: (diff: string) =>
        `${diff} to go. Add it to a payer, or clear an amount to share the rest.`,
      over: (diff: string) => `${diff} too much. Take it off a payer's amount.`,
      fieldInvalid: 'Enter an amount, for example 12.50.',
      invalidAmount: 'Invalid amount',
      stillToPay: 'Still to pay',
      paidTooMuch: 'Paid too much',
      sheetLead: (n: number) =>
        n === 1 ? '1 member is not paying yet.' : `${n} members are not paying yet.`,
      saveBlocked: (reason: string) => `Save is off. ${reason}`,
      errors: payerErrors,
    },
    /** Under Date when the day is after today. */
    countsThen: 'Counts from this day',
    /** The form's Date sheet (board AddExpenseDate). */
    dateSheet: {
      close: 'Close, keep the date',
      ago: (n: number) =>
        n === 0 ? 'today' : n === 1 ? 'yesterday' : n > 0 ? `${n} days ago` : `in ${-n} days`,
      use: (day: string) => `Use ${day}`,
    },
    save: 'Save expense',
    saveChanges: 'Save changes',
    saveFailed: 'The expense was not saved. Try again. Your entries are still here.',
    saveFailedStorageFull:
      "Not saved: this phone's storage is full. Connect to the internet to save, or free up space.",
    fixErrors: 'Fix the marked fields, then save again.',
    errors: {
      amount: amountAboveZero,
      amountNegative: `${amountAboveZero} For money back, use Refund on the saved expense.`,
      amountRange: 'Amount: this number is too large.',
      amountPrecision: (digits: number, currency: string) =>
        digits === 0
          ? `Amount: ${currency} has no decimals. Remove the decimals.`
          : `Amount: use at most ${digits} decimals for ${currency}.`,
      title: 'Description: enter a short description.',
      titleLong: (max: number) => `Description: use ${max} characters or fewer.`,
      titleChars: 'Description: remove hidden characters.',
      date: 'Date: enter a valid date.',
      payer: choosePayer,
    },
  },
  split: {
    exactLabel: (name: string) => `${name}: amount`,
    weightLabel: (name: string) => `${name}: shares`,
    shortMoney: (diff: string) => `${diff} to go. Add it to a member.`,
    overMoney: (diff: string) => `${diff} too much. Take it off a member.`,
    shortPercent: (diff: string) => `${diff}% to go. Add it to a member.`,
    overPercent: (diff: string) => `${diff}% too much. Take it off a member.`,
    errors: splitErrors,
  },
  items: {
    limitReached: (max: number) => `You can add up to ${max} items.`,
    errorName: 'Item name: enter a name.',
    errorNameLong: (max: number) => `Item name: use ${max} characters or fewer.`,
    errorNameChars: 'Item name: remove hidden characters.',
    errorPrice: 'Price: enter a number. A minus sign makes it a discount line.',
  },
  serviceSplit: {
    modes: {
      proportional: 'In proportion',
      equal: 'Equally',
      member: 'One person',
    },
    hints: {
      proportional: 'Each person pays in proportion to what they had.',
      equal: 'Everyone with at least one item pays the same.',
      member: 'One person pays all of it, even with no items.',
    },
    member: 'Who pays the service charge',
    rowEqual: 'Service charge, split equally',
    rowMember: (name: string) => `Service charge, paid by ${name}`,
  },
  detail: {
    upcoming: (date: string) => `Upcoming. It counts towards balances from ${date}.`,
    payers: 'Who paid',
    splitLine: (method: string, people: number) =>
      people === 1 ? `${method} · 1 person` : `${method} · ${people} people`,
    /** Under the amount: what of it is mine. */
    yourShare: 'Your share',
    /** Me in the shares: "Marta (you)". */
    you: (name: string) => `${name} (you)`,
    delete: 'Delete expense',
    actions: 'Expense actions',
    confirmTitle: 'Delete this expense?',
    confirmYes: 'Yes, delete it',
    // The delete sheet of Edit expense (board EditExpenseDelete)
    sheetClose: 'Close, keep the expense',
    sheetMeta: (date: string, paid: string, ways: number) =>
      ways === 1 ? `${date} · ${paid}` : `${date} · ${paid} · split ${ways} ways`,
    sheetBalances: (names: string) => `Balances change for ${names}.`,
    sheetRefunds: (n: number) => (n === 1 ? 'Its 1 refund goes too.' : `Its ${n} refunds go too.`),
    sheetUndo: 'You can undo this from Activity.',
    deleteFailed: 'The expense was not deleted. Try again.',
  },
  /** Comments on an expense, on its detail and as a count on its row. */
  comments: {
    title: 'Comments',
    add: 'Add a comment',
    send: 'Send',
    failed: 'The comment was not saved. Try again.',
    count: (n: number) => (n === 1 ? '1 comment' : `${n} comments`),
    /** Before the text of my own comment, which shows no name (screen readers). */
    mine: 'You:',
    delete: (text: string) => `Delete your comment: ${text}`,
    confirmTitle: 'Delete this comment?',
    confirmBody: 'It goes for everyone in the group. You cannot undo this.',
    confirmClose: 'Close, keep the comment',
    deleteFailed: 'The comment was not deleted. Try again.',
  },
} as const;
