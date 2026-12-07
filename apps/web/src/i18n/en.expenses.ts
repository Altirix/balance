/**
 * Strings of the expense screens (list, form, split editor, detail).
 * Merged into the dictionary in `en.ts` as `en.expenses`.
 */
import type { SplitErrorCode } from '@balance/core';

const splitErrors = {
  EXPENSE_ZERO: 'Amount: enter a number above 0.',
  NO_PARTICIPANTS: 'Split: tick at least one member who has a share.',
  UNKNOWN_MEMBER: 'Split: a member in this split is not in the group. Remove that member.',
  PAYERS_SUM_MISMATCH: 'Paid by: the payer amounts do not add up to the total.',
  SIGN_MISMATCH: 'Split: use positive numbers. The Refund switch sets the sign.',
  MONEY_NOT_INTEGER: 'Split: one amount is not valid. Check the numbers.',
  MONEY_OUT_OF_RANGE: 'Split: one amount is too large.',
  DUPLICATE_MEMBER: 'Split: a member appears twice. Remove the copy.',
  NO_PAYERS: 'Paid by: choose who paid.',
  SHARES_SUM_MISMATCH: 'Split: the shares do not add up to the total.',
  PERCENT_OUT_OF_RANGE: 'Split: each percent must be from 0 to 100.',
  PERCENT_SUM_MISMATCH: 'Split: the percents must add up to 100.',
  WEIGHT_OUT_OF_RANGE: 'Split: one weight is too large.',
  WEIGHT_SUM_ZERO: 'Split: give at least one member a weight above 0.',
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
export type PayerErrorCode = Extract<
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
  EXPENSE_ZERO: 'Amount: enter a number above 0.',
  NO_PAYERS: 'Paid by: choose who paid.',
  UNKNOWN_MEMBER: 'Paid by: a payer is not in the group. Remove that payer.',
  DUPLICATE_MEMBER: 'Paid by: a member appears twice. Remove the copy.',
  MONEY_NOT_INTEGER: 'Paid by: one amount is not valid. Check the numbers.',
  MONEY_OUT_OF_RANGE: 'Paid by: one amount is too large.',
  SIGN_MISMATCH: 'Paid by: use positive numbers. The Refund switch sets the sign.',
  PAYERS_SUM_MISMATCH: 'Paid by: the payer amounts do not add up to the total.',
} as const satisfies Record<PayerErrorCode, string>;

/** "Ana", "Ana and Ben", "Ana and 2 others". The caller sorts the names. */
function namesPhrase(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names[0]} and ${names.length - 1} others`;
}

export const expenses = {
  methods: {
    equal: 'Equal',
    exact: 'Exact',
    percent: 'Percent',
    weight: 'Weight',
    item: 'Item',
  },
  common: {
    back: 'Back',
    loading: 'Loading',
    namesPhrase,
    you: 'you',
    notFoundTitle: 'Expense not found',
    notFoundBody: 'This expense does not exist or was deleted.',
    toList: 'Back to expenses',
    refundBadge: 'Refund',
    pendingBadge: 'Waiting to sync',
  },
  list: {
    listLabel: 'Expenses, newest first',
    empty: 'No expenses yet.',
    emptyAction: 'Add the first expense',
    add: 'Add expense',
    paidBy: (names: string) => `Paid by ${names}`,
    /** Two or more payers, the one who paid most first: "Ana and Ben paid", "Ana and 2 others paid". */
    severalPaid: (names: readonly string[]) => `${namesPhrase(names)} paid`,
    yourShare: (amount: string) => `Your share ${amount}`,
    notInSplit: 'Not in this split',
    openLabel: (title: string, amount: string, date: string) => `${title}, ${amount}, ${date}`,
    search: 'Search expenses',
    searchHint: 'Search',
    filtersLabel: 'Filter expenses',
    mine: 'Mine',
    allCategories: 'All categories',
    anyPayer: 'Any payer',
    categoryFilter: 'Category',
    payerFilter: 'Paid by',
    noMatches: 'No expenses match.',
    clearFilters: 'Clear filters',
    /** Shown count of the filtered list. */
    resultCount: (n: number) => (n === 1 ? '1 expense' : `${n} expenses`),
    showMore: (shown: number, total: number) => `Show more expenses (${shown} of ${total})`,
    /** Heading of one month group, with its total in the group currency. */
    monthTotal: (month: string, total: string) => `${month}, total ${total}`,
    /** The one banner above the list while changes wait in the outbox. */
    waiting: (n: number) =>
      n === 1
        ? '1 change waiting, it sends when you are online'
        : `${n} changes waiting, they send when you are online`,
  },
  form: {
    titleAdd: 'Add expense',
    titleEdit: 'Edit expense',
    amount: 'Amount',
    amountHint: 'Numbers only. Use a dot or a comma for decimals.',
    currency: 'Currency',
    refund: 'Refund',
    refundHint: 'Money back. The amount counts as negative.',
    description: 'Description',
    /** Placeholder of the description field (the visible label stays). */
    descriptionHint: 'For example: Groceries',
    moreOptions: 'More options',
    /** What is on, shown on the closed "More options" row. */
    optionsOn: (refund: boolean, several: boolean, payerCount: number) =>
      [
        refund ? 'Refund' : null,
        several ? (payerCount > 1 ? `${payerCount} people paid` : 'Several people paid') : null,
      ]
        .filter((x) => x !== null)
        .join(', '),
    paidBy: 'Paid by',
    payers: {
      several: 'Several people paid',
      severalHint: 'Enter what each person paid, or share the amount equally.',
      legend: 'Paid by',
      names: (names: readonly string[]) => (names.length === 0 ? 'nobody yet' : namesPhrase(names)),
      entryLabel: 'How they paid',
      exact: 'Exact amounts',
      equal: 'Paid equally',
      list: 'Payers',
      pick: 'Who paid? Tap to pick.',
      nobodyPicked: 'Pick at least one person who paid.',
      include: (name: string) => `${name} paid`,
      amountLabel: (name: string) => `${name}: amount paid`,
      shareOf: (name: string, amount: string) => `${name} paid ${amount}`,
      equalNote:
        'They pay equal parts. When it does not divide evenly, some pay 1 cent (or the smallest unit) more.',
      status: 'Paid so far',
      paidSoFar: (paid: string, total: string) => `Paid so far ${paid} of ${total}`,
      leftToAssign: (diff: string) => `${diff} left to assign`,
      tooMuch: (diff: string) => `${diff} too much`,
      allAssigned: 'Everything is assigned',
      short: (diff: string) => `${diff} left to assign. Add it to a payer, or share the rest.`,
      over: (diff: string) => `Payers paid ${diff} too much. Remove ${diff} from a payer.`,
      shareRest: 'Share the rest equally',
      shareRestHint: 'Adds the amount left to assign in equal parts to everyone who has an amount.',
      needAmount: 'Enter the amount first.',
      fieldInvalid: 'Enter an amount, for example 12.50.',
      saveBlocked: (reason: string) => `Save is off. ${reason}`,
      errors: payerErrors,
    },
    date: 'Date',
    category: 'Category',
    split: 'Split',
    splitSummary: (method: string) => `Split: ${method}`,
    splitEdit: 'Edit',
    splitEditLabel: 'Edit split',
    splitDefaultNote: (date: string) => `Members active on ${date} share equally.`,
    splitCustomNote: 'Custom split.',
    sharesLabel: 'Shares',
    shareRow: (name: string, amount: string) => `${name} ${amount}`,
    save: 'Save expense',
    saving: 'Saving',
    saveFailed: 'The expense was not saved. Try again. Your entries are still here.',
    fixErrors: 'Fix the marked fields, then save again.',
    errors: {
      amountEmpty: 'Amount: enter a number above 0.',
      amountInvalid: 'Amount: enter a number above 0.',
      amountNegative: 'Amount: enter a number above 0. Use Refund for money back.',
      amountRange: 'Amount: this number is too large.',
      amountPrecision: (digits: number, currency: string) =>
        digits === 0
          ? `Amount: ${currency} has no decimals. Remove the decimals.`
          : `Amount: use at most ${digits} decimals for ${currency}.`,
      title: 'Description: enter a short description.',
      titleLong: (max: number) => `Description: use ${max} characters or fewer.`,
      titleChars:
        'Description: remove hidden or special characters. Use plain letters, numbers, and emoji.',
      date: 'Date: enter a valid date.',
      payer: 'Paid by: choose who paid.',
    },
  },
  split: {
    title: 'Split',
    context: (amount: string, payer: string) => `Total ${amount} · Paid by ${payer}`,
    receiptContext: (amount: string) => `Receipt total ${amount}`,
    methodTabs: 'Split method',
    totalCheck: 'Total check',
    everyone: 'Everyone',
    noOne: 'No one',
    filterLabel: 'Find a member',
    filterPlaceholder: 'Find a member',
    noMatch: 'No member has this name.',
    selectedCount: (n: number, total: number) => `${n} of ${total} selected`,
    itemStart: 'Add the items, then tap a name and each item to share it.',
    membersHeading: (date: string) => `Members active on ${date}`,
    membersList: 'Members',
    include: (name: string) => `Include ${name}`,
    exactLabel: (name: string) => `${name}: amount`,
    percentLabel: (name: string) => `${name}: percent`,
    weightLabel: (name: string) => `${name}: weight`,
    shareOf: (name: string, amount: string) => `${name} owes ${amount}`,
    unitPercent: '%',
    balanced: 'Balanced',
    balancedExact: (amount: string) => `Shares add up to ${amount}`,
    balancedPercent: 'Percents add up to 100%',
    balancedEqual: (n: number) => (n === 1 ? '1 member shares' : `${n} members share`),
    balancedWeight: 'Weights are set',
    shortMoney: (diff: string) => `Total is ${diff} short. Add ${diff} to a member.`,
    overMoney: (diff: string) => `Total is ${diff} over. Remove ${diff} from a member.`,
    shortPercent: (diff: string) => `Percents are ${diff}% short. Add ${diff}% to a member.`,
    overPercent: (diff: string) => `Percents are ${diff}% over. Remove ${diff}% from a member.`,
    needAmount: 'Enter the amount first.',
    amountNote: 'Enter the amount to see the shares.',
    fieldInvalidMoney: 'Enter an amount, for example 12.50.',
    fieldInvalidPercent: 'Enter a percent from 0 to 100 with up to 2 decimals.',
    fieldInvalidWeight: 'Enter a weight with up to 3 decimals, for example 2 or 1.5.',
    apply: 'Apply split',
    cancel: 'Cancel',
    rounding:
      'When the amount does not divide evenly, some shares are 1 cent (or the smallest unit) more.',
    errors: splitErrors,
  },
  items: {
    receipt: 'Receipt',
    hint: 'Tap a name, then tap items. A price with a minus sign is a discount line.',
    memberPicker: 'Assign to',
    lines: 'Items',
    emptyLines: 'No items yet. Add the first item.',
    add: 'Add item',
    limitReached: (max: number) => `You can add up to ${max} items.`,
    name: 'Item name',
    price: 'Price',
    nameDefault: (n: number) => `Item ${n}`,
    edit: (name: string) => `Edit ${name}`,
    done: (name: string) => `Done with ${name}`,
    remove: (name: string) => `Remove ${name}`,
    toggleLine: (name: string, price: string, assigned: string) =>
      `${name}, ${price}, ${assigned}. Tap to change who shares it.`,
    assignedTo: (names: string) => `Shared by ${names}`,
    notAssigned: 'Not assigned',
    lineAssigned: (member: string, item: string) => `${member} shares ${item}`,
    lineUnassigned: (member: string, item: string) => `${member} no longer shares ${item}`,
    discount: 'Discount',
    discountHint: 'Optional. Money off the whole receipt.',
    tax: 'Tax',
    taxIncluded: 'Tax is already in the prices',
    extras: 'Extra charges',
    service: 'Service charge',
    serviceHint: 'A fee printed on the bill by the venue.',
    tip: 'Tip or service',
    tipHint: 'Extra money you add on top of the bill.',
    amountNote: (amount: string) =>
      `The expense amount is ${amount}. Applying sets it to the receipt total.`,
    owes: 'Each member owes',
    owesRow: (name: string, amount: string) => `${name} ${amount}`,
    unassignedRow: 'Not assigned yet',
    total: 'Total',
    receiptTotal: 'Receipt total',
    itemsLeft: (n: number) =>
      n === 1
        ? '1 item has no member yet. Tap a name, then the item.'
        : `${n} items have no member yet. Tap a name, then each item.`,
    errorName: 'Item name: enter a name.',
    errorNameLong: (max: number) => `Item name: use ${max} characters or fewer.`,
    errorNameChars:
      'Item name: remove hidden or special characters. Use plain letters, numbers, and emoji.',
    errorPrice: 'Price: enter a number. A minus sign makes it a discount line.',
    errorOptional: 'Enter a number, or leave it empty.',
    autoAmountNote: 'Applying sets the expense amount to the receipt total.',
    noItems: 'Add at least one item to continue.',
    receiptBalanced: 'Every item has a member',
    refundNotice: 'A refund cannot use the Item method. Choose another method.',
  },
  serviceSplit: {
    legend: 'Split the service charge',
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
    memberMissing: 'This person is not in the group any more. Choose someone else.',
    rowEqual: 'Service charge, split equally',
    rowMember: (name: string) => `Service charge, paid by ${name}`,
  },
  detail: {
    title: 'Expense',
    paidBy: 'Paid by',
    payers: 'Who paid',
    date: 'Date',
    category: 'Category',
    method: 'Split method',
    shares: 'Shares',
    receiptItems: 'Receipt items',
    taxLine: 'Tax',
    tipLine: 'Tip or service',
    discountLine: 'Discount',
    taxIncludedNote: 'Tax is included in the prices.',
    edit: 'Edit',
    delete: 'Delete',
    confirmTitle: 'Delete this expense?',
    confirmBody: 'Balances change. The activity log keeps the history.',
    confirmYes: 'Delete expense',
    confirmNo: 'Keep expense',
    deleteFailed: 'The expense was not deleted. Try again.',
    sharedBy: (names: string) => `Shared by ${names}`,
  },
} as const;
