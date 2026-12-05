import type { ScanWarningCode } from '@balance/schema';

/** Strings of the receipt scan (M5-06, F14). Merged into `en` as `scan`. */
export const scan = {
  entry: {
    button: 'Scan receipt',
    hint: 'Take a photo and we read the items for you.',
  },
  capture: {
    title: 'Scan receipt',
    intro: 'Lay the receipt flat in good light. Take a photo of the whole receipt.',
    take: 'Take a photo',
    choose: 'Choose a photo',
    byHand: 'Enter the items by hand',
    privacy: 'The photo is read by the server of this app. The server does not keep it.',
    unavailable: 'Scanning is not available right now. You can enter the items by hand.',
    inputLabel: 'Photo of the receipt',
    back: 'Back to add expense',
  },
  progress: {
    title: 'Reading the receipt',
    preparing: 'Preparing the photo',
    uploading: 'Sending the photo',
    queued: 'Waiting for a free place in the line',
    running: 'Reading the items',
    note: 'This can take up to a minute. Keep this screen open.',
    cancel: 'Cancel',
    label: 'Progress of the scan',
  },
  failure: {
    tryAgain: 'Try again',
    byHand: 'Enter the items by hand',
    back: 'Back to add expense',
    quota: {
      title: 'No scans left for today',
      body: (limit: number | null, retry: string | null) =>
        `${limit === null ? 'This group has used its scans for today.' : `This group has used its ${limit} scans for today.`} ${retry === null ? 'Try again tomorrow.' : `You can scan again in ${retry}.`} You can enter the items by hand now.`,
    },
    busy: {
      title: 'The scan is busy',
      body: (retry: string | null) =>
        `Many people are scanning right now. ${retry === null ? 'Try again in a moment.' : `Try again in ${retry}.`} Or enter the items by hand.`,
    },
    too_large: {
      title: 'The photo is too big',
      body: 'The photo is too big for the scan, even after we made it smaller. Take it again a little further away, or enter the items by hand.',
    },
    not_image: {
      title: 'We cannot read this file',
      body: 'Pick a JPEG, PNG, or WebP photo of the receipt, or enter the items by hand.',
    },
    timeout: {
      title: 'The scan took too long',
      body: 'Try again with a clear, flat photo, or enter the items by hand.',
    },
    runtime_unavailable: {
      title: 'The scan is not working right now',
      body: 'The reading service did not answer. Try again later, or enter the items by hand.',
    },
    bad_output: {
      title: 'We could not read this receipt',
      body: 'The reading service gave an answer we cannot use. Try again with a flat, well lit photo, or enter the items by hand.',
    },
    not_receipt: {
      title: 'This does not look like a receipt',
      body: 'We found no items in the photo. Try another photo, or enter the items by hand.',
    },
    offline: {
      title: 'You are offline',
      body: 'Scanning needs a connection. Enter the items by hand now. Everything saves on this device and syncs later.',
    },
    unavailable: {
      title: 'Scanning is not available',
      body: 'This server does not scan receipts. Enter the items by hand.',
    },
    access: {
      title: 'We could not check your access',
      body: 'Open the group link again or enter the group PIN, then try again. You can also enter the items by hand.',
    },
    unknown: {
      title: 'The scan did not work',
      body: 'Something went wrong. Try again, or enter the items by hand.',
    },
  },
  retry: {
    seconds: (n: number) => `about ${n} ${n === 1 ? 'second' : 'seconds'}`,
    minutes: (n: number) => `about ${n} ${n === 1 ? 'minute' : 'minutes'}`,
    hours: (n: number) => `about ${n} ${n === 1 ? 'hour' : 'hours'}`,
  },
  review: {
    heading: 'Check the receipt',
    back: 'Back',
    introScan:
      'We read this from the photo. Check every line against the receipt and fix what is wrong.',
    introHand: 'Enter each line of the receipt. Next you choose who had what.',
    startOver: 'Start over',
    startOverHint: 'Throw this draft away and go back to add expense.',
    sectionItems: 'Items',
    itemName: 'Item name',
    itemQuantity: 'Quantity',
    itemPrice: 'Price',
    quantityInvalid: 'Quantity: enter a whole number from 1.',
    nameInvalid: 'Name: this text has a character that is not allowed.',
    lineLabel: (n: number) => `Line ${n}`,
    discountLabel: (n: number) => `Discount line ${n}`,
    deleteLine: (name: string) => `Delete ${name}`,
    addLine: 'Add line',
    addDiscount: 'Add discount line',
    maxLines: 'This is the most lines a receipt can have.',
    discountHint: 'Enter the discount as a positive amount. It lowers the total.',
    discountName: 'Discount',
    adjustmentName: 'Adjustment',
    unnamedLine: 'Unnamed line',
    sectionExtras: 'Tax, service, and tip',
    tax: 'Tax',
    taxIncluded: 'Prices include tax',
    taxIncludedHint: 'On: the item prices already contain the tax. We show it but do not add it.',
    service: 'Service charge',
    tip: 'Tip',
    sectionTotal: 'Total check',
    total: 'Total on the receipt',
    totalHint: 'Leave empty when you do not know it.',
    linesSum: (amount: string) => `Lines, tax, service, and tip add up to ${amount}.`,
    totalMatch: (amount: string) => `The total ${amount} matches the lines.`,
    totalNone: 'No printed total to compare. We use the sum of the lines.',
    mismatchHigher: (diff: string) => `The receipt total is ${diff} more than the lines.`,
    mismatchLower: (diff: string) => `The receipt total is ${diff} less than the lines.`,
    fixAdjustment: 'Add an adjustment line',
    fixAdjustmentHint: 'One line with the difference. You assign it like any item.',
    fixUseSum: 'Use the sum of the lines',
    fixUseSumHint: 'Trust the lines. The printed total is set to their sum.',
    fixAdded: 'An adjustment line was added.',
    fixApplied: 'The total now matches the lines.',
    sectionExpense: 'Expense',
    description: 'Description',
    titleHint: 'For example: Dinner at Luigi',
    date: 'Date',
    category: 'Category',
    paidBy: 'Paid by',
    keepPhoto: 'Keep the photo with the expense',
    keepPhotoHint:
      'Off: the photo is thrown away. On: it uploads to the group like any expense photo.',
    save: 'Save and choose who had what',
    saving: 'Saving',
    saveHint: 'The expense counts in the balances after every line has a person.',
    fixErrors: 'Fix the fields marked above, then save.',
    saveFailed: 'We could not save the receipt. Your changes are still here. Try again.',
    needLines: 'Add at least one line with a price.',
    needPositive: 'The receipt must add up to more than 0.',
    discountTooBig: 'The discounts are more than the items. Lower the discount or add items.',
    tooManyLines: 'This receipt has more lines than the app can hold.',
    restored: 'This draft was kept for you after you left the screen.',
    errors: {
      priceEmpty: 'Price: enter a number above 0.',
      priceInvalid: 'Price: enter a number above 0.',
      priceRange: 'Price: this number is too big.',
      pricePrecision: (digits: number, currency: string) =>
        digits === 0
          ? `Price: ${currency} has no decimals.`
          : `Price: at most ${digits} decimals for ${currency}.`,
      amountInvalid: 'Enter a number, or leave the field empty.',
      amountRange: 'This number is too big.',
      amountPrecision: (digits: number, currency: string) =>
        digits === 0
          ? `${currency} has no decimals.`
          : `At most ${digits} decimals for ${currency}.`,
    },
  },
  warnings: {
    total_mismatch: (diff: string | null) =>
      diff === null
        ? 'The scan found that the lines and the printed total differ.'
        : `The scan found a gap of ${diff} between the lines and the printed total.`,
    total_missing: 'The scan could not read the printed total.',
    no_items: 'The scan found no items.',
    items_truncated:
      'The receipt had more lines than the app can hold. The last lines are left out.',
    item_price_invalid: 'The scan could not read this price. Enter it.',
    item_name_missing: 'The scan could not read this name. Enter it.',
    item_negative_as_discount: 'A line with a minus price was moved to the discount.',
    quantity_not_whole: 'The scan could not read this quantity. We use 1.',
    currency_differs: 'The receipt seems to be in a different currency than the group.',
    currency_unknown: 'The scan could not tell the currency. Check it.',
    tax_included_unknown: 'The receipt does not say if the prices include tax. Check the switch.',
    amount_invalid: (field: string | null) =>
      field === null
        ? 'The scan could not read an amount. Check the receipt.'
        : `The scan could not read the ${field}. Check the receipt.`,
  } satisfies Record<ScanWarningCode, unknown>,
  warningFields: {
    tax: 'tax',
    service: 'service charge',
    tip: 'tip',
    discount: 'discount',
    total: 'total',
  } as Record<string, string>,
  warningPrefix: 'From the scan:',
  rowLabels: {
    unnamedItem: 'Item',
    discount: 'Discount',
    tax: 'Tax',
    service: 'Service charge',
    tip: 'Tip',
  },
};
