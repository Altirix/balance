import type { CompareField, CompareTotalsField } from '@balance/core';

/** Strings of the compare of the two readings of a receipt. Merged into `scan` as `compare`. */
export const compare = {
  device: 'On this device',
  server: 'On the server',
  deviceLower: 'the device',
  serverLower: 'the server',
  readerDevice: 'Read on this device',
  readerServer: 'Read on the server',
  fields: {
    name: 'Name',
    price: 'Price',
    quantity: 'Quantity',
    tax_code: 'Tax code',
    coupon: 'Coupon',
  } as Record<CompareField, string>,
  totalsFields: {
    currency: 'Currency',
    tax: 'Tax',
    tax_included: 'Tax in the prices',
    service: 'Service charge',
    tip: 'Tip',
    discount: 'Discount',
    total: 'Printed total',
    tax_groups: 'Tax table',
    item_count: 'Printed item count',
    savings: 'Printed savings',
  } as Record<CompareTotalsField, string>,
  fieldDiffers: (label: string) => `${label} differs: `,
  noCode: 'no code',
  noCoupon: 'no coupon',
  couponOf: (amount: string) => `coupon ${amount}`,
  quantityOf: (n: number) => `x${n}`,
  unnamed: 'Unnamed line',
  yes: 'yes',
  no: 'no',
  none: 'none',
  notFound: (side: string) => `Not found ${side}`,

  entry: {
    toServer: 'Compare with the server reading',
    toDevice: 'Compare with the reading on this device',
    hintServer: 'Uploads the same photos to the server as one more scan. You confirm first.',
    hintDevice: 'Reads the same photos again. They are processed on this device.',
    open: 'Open the comparison',
    gone: 'The photos are not in memory any more, for example after a reload. Choose the photos again to compare. The receipt is read again both ways.',
    choose: 'Choose the photos again',
    inputLabel: 'Photos of the receipt',
  },
  consent: {
    title: 'Send the photos to the server?',
    count: (n: number) =>
      n === 1
        ? 'One photo is sent. It counts as one more scan of the day for this group.'
        : `${n} photos are sent. They count as one more scan of the day for this group.`,
    fewer: (max: number) =>
      `This server reads up to ${max} photos. Only the first ${max} are sent.`,
    send: 'Send the photos and compare',
    cancel: 'Not now',
    cancelHint: 'The reading from this device stays as it is.',
  },
  currencyDiffers:
    'The two readings found different currencies, so they cannot be compared line by line. The reading you had stays.',
  bothWays: {
    label: 'Read both ways and compare',
    hint: 'Reads on this device first. Then you confirm, the photos are uploaded to the server, and you see both readings together.',
    hintHosted:
      "Reads on this device first. Then you confirm, the photos are uploaded to the server of this group and sent on to Anthropic's Claude API, and you see both readings together.",
  },

  view: {
    title: 'Compare the two readings',
    back: 'Back to the review',
    backButton: 'Back',
    intro:
      'Choose the reading to keep for each line that differs. Lines both readers agree on are kept as they are.',
    readers: 'The two readings',
    lines: (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`,
    linesTotal: (amount: string) => `Lines add up to ${amount}`,
    printedTotal: (amount: string) => `Printed total ${amount}`,
    noPrinted: 'No printed total read',
    balanced: 'Adds up to the printed total',
    notBalanced: (diff: string) => `Does not add up. Off by ${diff}`,
    notBalancedOther: 'Does not add up',
    unreadable: 'Could not be checked',
    suggestA: 'The reading from this device adds up, so it is chosen to start with.',
    suggestB: 'The reading from the server adds up, so it is chosen to start with.',
    suggestBoth: 'Both readings add up. The one you had is chosen to start with.',
    suggestNeither:
      'Neither reading adds up. The one you had is chosen to start with. Check the lines that differ.',
    useAllDevice: 'Use all from the device',
    useAllServer: 'Use all from the server',
    agree: (n: number) => `${n} ${n === 1 ? 'line agrees' : 'lines agree'}`,
    agreeHide: (n: number) => `Hide the ${n} ${n === 1 ? 'line that agrees' : 'lines that agree'}`,
    differs: 'Readers differ',
    onlyDevice: 'Only on the device',
    onlyServer: 'Only on the server',
    rowLegend: (n: number, name: string) => `Line ${n}: ${name}`,
    choiceDevice: 'Device',
    choiceServer: 'Server',
    choiceKeep: 'Keep',
    choiceLeave: 'Leave out',
    choiceName: (name: string, what: string) => `${name}: ${what}`,
    useDevice: 'use the device reading',
    useServer: 'use the server reading',
    keepLine: (side: string) => `keep the line from ${side}`,
    leaveLine: 'leave the line out',
    totalsTitle: 'Totals and tax table',
    totalsAgree: 'The totals and the tax table agree.',
    totalsDiffer:
      'The readers differ on the totals or the tax table. Choose one reading for all of them.',
    totalsDevice: 'Use the totals from the device',
    totalsServer: 'Use the totals from the server',
    footer: (sum: string, printed: string) =>
      `With these choices the lines add up to ${sum}. Printed total ${printed}.`,
    footerNoPrinted: (sum: string) =>
      `With these choices the lines add up to ${sum}. No printed total.`,
    footerMatch: 'They match.',
    footerOff: (diff: string) => `The difference is ${diff}.`,
    footerNone: 'With these choices no line is left. Keep at least one line.',
    use: 'Use this result',
    editsWarning:
      'Using this result replaces the lines you see now, so your edits to the lines are lost. The description, date, category, and payer stay.',
    editsConfirm: 'Replace my edits',
    editsCancel: 'Keep my edits',
  },

  review: {
    summary: (lines: number, totals: boolean) => {
      const n =
        lines === 1
          ? 'The two readings differ on 1 line'
          : `The two readings differ on ${lines} lines`;
      if (lines > 0) return totals ? `${n} and on the totals.` : `${n}.`;
      return 'The two readings differ on the totals.';
    },
    allChecked: 'You have checked every difference between the two readings.',
    next: 'Check the next difference',
    all: 'Compare all',
    mark: 'Readers differ',
    onlyDevice: 'Only the device found this line',
    onlyServer: 'Only the server found this line',
    checked: 'Checked',
    markName: (label: string, name: string) => `${label}: ${name}`,
    totalsMark: 'Readers differ on the totals or the tax table',
    totalsName: 'Totals and tax table',
    deviceReading: 'Device reading',
    serverReading: 'Server reading',
    useDevice: 'Use the device reading',
    useServer: 'Use the server reading',
    looksRight: 'Looks right',
    keep: 'Keep',
    remove: 'Remove',
    onlyHere: (side: string) => `Only ${side} found this line.`,
    notOnScreen: 'This line is not in the review now.',
    totalsDevice: 'Use the device totals',
    totalsServer: 'Use the server totals',
    saveAsk: (n: number) =>
      n === 1
        ? '1 line still differs between the readers. Save anyway?'
        : `${n} lines still differ between the readers. Save anyway?`,
    saveAskTotals: 'The totals still differ between the readers. Save anyway?',
    saveAnyway: 'Save anyway',
    keepChecking: 'Keep checking',
    ghostLabel: (name: string) => `${name}, not in the review`,
    confirmEdited: 'You changed this line by hand. Taking a reading replaces your change.',
    confirmReplace: 'Replace my change',
    confirmRemove: 'Remove the line',
    confirmKeep: 'Keep my change',
  },
};
