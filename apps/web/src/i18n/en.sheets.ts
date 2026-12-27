/**
 * Strings of the full-screen sheets (Add expense, Edit expense, Settle up): the one-line summary
 * above the main action in the footer.
 */
export const sheets = {
  expense: {
    /** "€38.00 · split 4 ways · €9.50 each" when every share is the same. */
    even: (total: string, people: number, each: string) =>
      `${total} · split ${people} ${people === 1 ? 'way' : 'ways'} · ${each} each`,
    /** "€38.00 · split 3 ways" when the shares differ. */
    uneven: (total: string, people: number) =>
      `${total} · split ${people} ${people === 1 ? 'way' : 'ways'}`,
    /** "€38.00 · split 3 ways · €12.67 or €12.66 each": equal shares that differ by the rounding. */
    nearlyEven: (total: string, people: number, high: string, low: string) =>
      `${total} · split ${people} ${people === 1 ? 'way' : 'ways'} · ${high} or ${low} each`,
    /** Shares (board AddExpenseShares): "€38.00 · 4 shares · €9.50 a share". */
    byShares: (total: string, shares: string, each: string) =>
      `${total} · ${shares} ${shares === '1' ? 'share' : 'shares'} · ${each} a share`,
    /** Exact amounts that do not add up yet (board AddExpenseExact): Save waits. */
    exactLeft: (gap: string) => `Split the ${gap} left before saving`,
    exactOver: (gap: string) => `Take off the ${gap} over before saving`,
    /** No valid amount yet. */
    noAmount: 'Enter an amount to see the split.',
    /** Nobody in the split yet (a new expense): Save waits. */
    noPeople: 'Add people to the split',
    /** No amount yet, people chosen (board AddExpenseNoAmount): "Split 4 ways · enter the amount". */
    waysNoAmount: (people: number) =>
      `Split ${people} ${people === 1 ? 'way' : 'ways'} · enter the amount`,
  },
  /** The split card of Add expense (boards AddExpense, AddExpenseShares, AddExpenseExact). */
  split: {
    people: (n: number) => (n === 1 ? '1 person' : `${n} people`),
    rows: 'People in the split',
    remove: (name: string) => `Remove ${name} from the split`,
    /** The one person of a split, "Name ▾", which swaps them for someone else. */
    swapLabel: 'Split with',
    /** Read-only amount of an Equal row. */
    pays: (name: string, amount: string) => `${name} pays ${amount}`,
    less: (name: string) => `One share less for ${name}`,
    more: (name: string) => `One share more for ${name}`,
    /** "4 shares · 100%". */
    sharesTotal: (shares: string) => `${shares} ${shares === '1' ? 'share' : 'shares'} · 100%`,
    percentTip: 'Make the shares add up to 100 to split by percent.',
    /** "€35.00 of €38.00". */
    exactOf: (done: string, total: string) => `${done} of ${total}`,
    left: (gap: string) => `${gap} left`,
    over: (gap: string) => `${gap} over`,
    /** No amount yet: the rows show a dash. */
    dash: '–',
    /** Red line under a person who is not in the group on the date (board AddExpenseExact). */
    /** The red line under a member who left before the expense date (boards EditExpensePayerLeft). */
    leftOn: (date: string) => `Left ${date}`,
    /** Read after it by a screen reader only. */
    leftBefore: ', before this date',
    notInGroup: 'not in the group on this date',
    leftNotice: (name: string, date: string) =>
      `${name} left the group on ${date}, before this expense. Remove ${name}, or change the date.`,
    notInNotice: (name: string) =>
      `${name} is not in the group on this date. Remove ${name}, or change the date.`,
    addLabel: 'Add a member:',
    addOneLabel: (name: string) => `Add ${name} to the split`,
    everyone: 'Everyone',
    everyoneLabel: 'Add everyone to the split',
    allMembers: (n: number) => `All ${n} members…`,
    /** The sheet (board AddExpenseMembers). */
    addTitle: 'Add to the split',
    notIn: (n: number) =>
      n === 1 ? '1 member is not in this split.' : `${n} members are not in this split.`,
    search: 'Search members',
    everyoneNotIn: 'Everyone not in the split',
    splitWithYou: (n: number) => (n === 1 ? 'split with you once' : `split with you ${n} times`),
    oftenFirst: 'Most often split with you first',
    addPeople: (n: number) => (n === 1 ? 'Add 1 person' : `Add ${n} people`),
  },
  /** The Items tab of the split card and the Assign items view of the form (boards
   * AddExpenseItemsNew, EditExpenseItems, ScanManual). */
  items: {
    tab: 'Items',
    empty: 'No items yet. Add each item and tap who had it; tax and tip are shared like the items.',
    add: 'Add item',
    search: {
      label: 'Search items',
      place: (n: number, total: number) => `${n} of ${total}`,
      next: 'Next item found',
      none: (words: string) => `No item matches “${words}”.`,
    },
    scan: 'Scan the receipt',
    rows: 'Who had what',
    count: (n: number) => (n === 1 ? '1 item' : `${n} items`),
    withExtras: (items: string) => `${items} + share of tax and tip`,
    open: 'Open items',
    notAssigned: (n: number) => `${n} not assigned`,
    footerEmpty: (amount: string) => `${amount} · add items to split it`,
    footerEmptyNoAmount: 'Add items to split it',
    /** Items that no one had yet (board ScanItemsForm): "£25.00 · 1 item not assigned". */
    footerFree: (amount: string, n: number) =>
      `${amount} · ${n === 1 ? '1 item' : `${n} items`} not assigned`,
    left: (gap: string) => `left to add ${gap}`,
    over: (gap: string) => `over by ${gap}`,
    leftLabel: 'left to add',
    overLabel: 'over by',
    // Assign items (board ScanManual)
    title: 'Assign items',
    choosing: 'Choosing items for',
    /** In its place while every chip is off: a tap on an item has no one to give it to. */
    chooseWho: 'Choose who had the items',
    you: 'You',
    yours: 'Your items',
    theirs: (name: string) => `${name}’s items`,
    several: (n: number) => `${n} people’s items`,
    noOnes: 'No one’s items',
    itemsOf: 'Items',
    of: 'of',
    toggle: (name: string, price: string, who: string) => `${name}, ${price}, ${who}`,
    nobody: 'no one yet',
    whoHad: (name: string) => `Who had ${name}`,
    shared: (names: string) => `shared by ${names}`,
    done: 'Done',
    summary: 'Items so far',
    // The name or price of an item opens its sheet (board ScanItemsSheet)
    editName: (name: string) => `Change ${name}`,
    // Tax, tip, service charge and discount (boards ScanManualTax, ScanManualExtras, ScanManualCharges)
    addExtra: 'Add tax, tip or charge',
    extrasMenu: 'Add to the receipt',
    extras: {
      tax: 'Tax',
      tip: 'Tip',
      service: 'Fee or charge',
      discount: 'Discount',
    },
    extrasNotes: {
      tax: 'another rate, or tax already in the prices',
      tip: '',
      service: 'add another, with its own name',
      discount: 'taken off the whole receipt',
    },
    alreadyAdded: 'already added',
    // A fee with no name yet, such as a service charge from before fees had names.
    unnamedFee: 'Service charge',
    feeName: 'Charge name',
    feeNameHint: 'Name it, e.g. Bag fee',
    byValue: 'shared like the items, by item value',
    discountByValue: 'taken off like the items, by item value',
    included: 'included in the prices',
    withRate: (rate: string, rest: string) => `${rate}% · ${rest}`,
    onItems: (rate: string | null, names: string) =>
      rate === null ? `on ${names}` : `${rate}% on ${names}`,
    onNoItems: 'tick the items it applies to',
    serviceEqual: 'whole expense · split equally',
    serviceTo: (name: string) => `all to ${name}`,
    amount: (label: string) => `${label} amount`,
    appliesTo: 'Applies to',
    allItems: 'All items',
    someItems: 'Some items',
    splitIt: 'Split it',
    // Under the amount of tax or a tip: they have no choice of split.
    sharedByValue: 'Shared by item value',
    serviceModes: { proportional: 'By item value', equal: 'Equally', member: 'One person' },
    // The charge sheet (boards ScanItemsChargeTax, ScanItemsChargeSome, ScanItemsChargeFee).
    charge: 'Charge',
    rateLabel: 'Rate %',
    alreadyIncluded: 'Already in the prices',
    onTheseItems: 'On these items',
    deleteCharge: 'Delete charge',
  },
  /** The item sheet (board ScanItemsSheet): one item's name, numbers and tax. */
  item: {
    title: 'Item',
    name: 'Item name',
    copyName: 'Copy name',
    onReceipt: (printed: string) => `On receipt: ${printed}`,
    suggested: (printed: string) => `Suggested · on receipt: ${printed}`,
    copied: 'Name copied.',
    copyFailed: 'Could not copy. Select the name and copy it.',
    peek: 'Where this line was read on the receipt',
    // Several places of one item on the receipt (board ScanItemsCombine).
    places: {
      of: (n: number, all: number) => `${n} of ${all} on the receipt · swipe`,
      show: (n: number, all: number) => `Show place ${n} of ${all}`,
    },
    each: (quantity: number, each: string) => `${quantity} × ${each} each`,
    details: 'Details',
    quantity: 'Quantity',
    less: 'One fewer',
    more: 'One more',
    eachLabel: 'Each',
    total: 'Total',
    discount: 'Discount',
    none: 'None',
    tax: 'Tax',
    noTax: 'No tax',
    taxRate: (rate: string) => `${rate}%`,
    delete: 'Delete item',
    save: 'Save item',
    invalid: 'Enter an amount, for example 2.75.',
    zero: 'Enter an amount other than 0. A minus sign makes it a discount line.',
    discountTooBig: 'The discount is more than the price.',
  },
};
