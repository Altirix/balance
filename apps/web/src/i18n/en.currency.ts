/** Strings for currencies and exchange rates in screens. Merged into `en` as `currency`. */
export const currency = {
  picker: {
    label: 'Currency',
    /** Name of the button that opens the list: "Currency: EUR Euro. Change". */
    openLabel: (current: string) => `Currency: ${current}. Change`,
    searchLabel: 'Search currencies',
    searchHint: 'Type a code or a name, for example EUR or pound.',
    searchPlaceholder: 'Code or name',
    listLabel: 'Currencies',
    common: 'Common currencies',
    all: 'All currencies',
    results: 'Matching currencies',
    none: 'No currency matches. Try a code such as EUR.',
    close: 'Close',
    count: (n: number) => (n === 1 ? '1 currency found' : `${n} currencies found`),
    optionLabel: (symbol: string, code: string, name: string) =>
      symbol === code ? `${code}, ${name}` : `${symbol} ${code}, ${name}`,
  },
  rate: {
    title: 'Exchange rate',
    loading: 'Finding the exchange rate',
    /** "1 EUR = 0.8612 GBP". */
    pair: (from: string, rate: string, to: string) => `1 ${from} = ${rate} ${to}`,
    converted: (amount: string) => `In the group currency: ${amount}`,
    // The rate card (boards AddExpenseRate, AddExpenseRateOwn, AddExpenseRateProvisional,
    // SettleUpCurrency).
    inCurrency: (name: string) => `In ${name}`,
    pairDated: (pair: string, date: string) => `${pair} · ${date} rate`,
    pairProvisional: (pair: string) => `${pair} · last rate on this device`,
    pairProvider: (pair: string) => `${pair} · from the provider`,
    ownShort: 'Own rate',
    /** Name of the tappable rate pair: what it reads, then what a tap does. */
    flip: (line: string) => `${line}. Show the rate the other way round`,
    ownRateLead: (from: string) => `My rate: 1 ${from} =`,
    provisionalPill: (date: string) => `Provisional: replaced by the ${date} rate after sync.`,
    ownRate: 'Enter my own rate',
    useAutomatic: 'Use the automatic rate',
    ownRateLabel: (from: string, to: string) => `My rate: 1 ${from} = how many ${to}`,
    needsManual: 'No rate is saved on this device for this currency. Enter the rate.',
    saveBlocked: 'Enter a valid exchange rate to save.',
    errors: {
      RATE_INVALID: 'Rate: enter a number above 0, with at most 10 digits.',
      RATE_OUT_OF_RANGE: 'Rate: this number is too large or too small for an exchange rate.',
      CONVERSION_OUT_OF_RANGE: 'This amount is too large to convert. Enter a smaller amount.',
      other: 'Rate: this rate cannot be used. Check the number.',
    } as Readonly<Record<string, string>>,
    /** Detail screen. */
    detailRate: 'Exchange rate',
    detailSource: 'Rate source',
    detailDate: 'Rate date',
    sourceProvider: 'From the provider',
    sourceManual: 'Entered by hand',
    sourceProvisional: 'Provisional. It will be replaced after sync.',
    dateNone: 'Not applicable',
    provisionalBadge: 'Provisional',
    /** Label for a screen reader: the clock icon is not read. */
    provisionalLabel: 'Provisional rate',
    baseShare: (amount: string) => `Group currency ${amount}`,
  },
  diff: {
    rateSource: 'Rate source',
    sourceProvider: 'provider',
    sourceManual: 'by hand',
    sourceProvisional: 'provisional',
  },
  settle: {
    currency: 'Currency of the payment',
    hint: 'Paid in another currency? Choose it and check the rate.',
    inBase: (amount: string) => `Counts as ${amount} in the balances`,
    needsRate: 'Enter a valid exchange rate to record this payment.',
  },
  group: {
    title: 'Group currency',
    body: (name: string, code: string) =>
      `Balances show in ${name} (${code}). The group currency cannot change after the group is created.`,
  },
  summaryNote: (code: string) => `Amounts in other currencies are converted to ${code}.`,
} as const;
