import type { CompareField, CompareTotalsField } from '@balance/receipt-reader';

/** Strings of the compare of the two readings of a receipt. Merged into `scan` as `compare`. */
export const compare = {
  deviceLower: 'on-device OCR',
  serverLower: 'the external LLM',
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
  yes: 'yes',
  no: 'no',
  notFound: (side: string) => `Not found by ${side}`,

  entry: {
    toServer: 'Compare with the external LLM',
    toDevice: 'Compare with on-device OCR',
    hintServer: 'Uploads the same photos to the server as one more scan. You confirm first.',
    hintDevice: 'Reads the same photos again, on this device.',
    gone: 'The photos are not in memory any more, for example after a reload. Choose the photos again to compare. The receipt is read again both ways.',
    choose: 'Choose the photos again',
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
    cancelHint: 'The on-device OCR reading stays as it is.',
  },
  currencyDiffers:
    'The two readings found different currencies, so they cannot be compared line by line. The reading you had stays.',

  view: {
    title: 'Compare the two readings',
    back: 'Back to the review',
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
    suggestA: 'The on-device OCR reading adds up, so it is chosen to start with.',
    suggestB: 'The external LLM reading adds up, so it is chosen to start with.',
    suggestBoth: 'Both readings add up. The one you had is chosen to start with.',
    suggestNeither:
      'Neither reading adds up. The one you had is chosen to start with. Check the lines that differ.',
    useAllDevice: 'Use all from on-device OCR',
    useAllServer: 'Use all from the external LLM',
    agree: (n: number) => `${n} ${n === 1 ? 'line agrees' : 'lines agree'}`,
    agreeHide: (n: number) => `Hide the ${n} ${n === 1 ? 'line that agrees' : 'lines that agree'}`,
    onlyDevice: 'Only in on-device OCR',
    onlyServer: 'Only in the external LLM',
    rowLegend: (n: number, name: string) => `Line ${n}: ${name}`,
    choiceDevice: 'OCR',
    choiceServer: 'LLM',
    choiceLeave: 'Leave out',
    choiceName: (name: string, what: string) => `${name}: ${what}`,
    useDevice: 'use the on-device OCR reading',
    useServer: 'use the external LLM reading',
    keepLine: (side: string) => `keep the line from ${side}`,
    leaveLine: 'leave the line out',
    totalsAgree: 'The totals and the tax table agree.',
    totalsDiffer:
      'The readers differ on the totals or the tax table. Choose one reading for all of them.',
    totalsDevice: 'Use the totals from on-device OCR',
    totalsServer: 'Use the totals from the external LLM',
    footer: (sum: string, printed: string) =>
      `With these choices the lines add up to ${sum}. Printed total ${printed}.`,
    footerNoPrinted: (sum: string) =>
      `With these choices the lines add up to ${sum}. No printed total.`,
    footerMatch: 'They match.',
    footerOff: (diff: string) => `The difference is ${diff}.`,
    footerNone: 'With these choices no line is left. Keep at least one line.',
    use: 'Use this result',
  },

  review: {
    checked: 'Checked',
    markName: (label: string, name: string) => `${label}: ${name}`,
    totalsMark: 'Readers differ on the totals or the tax table',
    looksRight: 'Looks right',
    totalsDevice: 'Use the on-device OCR totals',
    totalsServer: 'Use the external LLM totals',
  },
};
