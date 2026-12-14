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
    /** No amount yet, people chosen (board AddExpenseNoAmount): "Split 4 ways · enter the amount". */
    waysNoAmount: (people: number) =>
      `Split ${people} ${people === 1 ? 'way' : 'ways'} · enter the amount`,
  },
  /** The split card of Add expense (boards AddExpense, AddExpenseShares, AddExpenseExact). */
  split: {
    title: 'Split',
    people: (n: number) => (n === 1 ? '1 person' : `${n} people`),
    methods: 'Split method',
    rows: 'People in the split',
    remove: (name: string) => `Remove ${name} from the split`,
    add: 'Add a person',
    /** Read-only amount of an Equal row. */
    pays: (name: string, amount: string) => `${name} pays ${amount}`,
    less: (name: string) => `One share less for ${name}`,
    more: (name: string) => `One share more for ${name}`,
    total: 'Total',
    /** "4 shares · 100%". */
    sharesTotal: (shares: string) => `${shares} ${shares === '1' ? 'share' : 'shares'} · 100%`,
    percentTip: 'Make the shares add up to 100 to split by percent.',
    /** "€35.00 of €38.00". */
    exactOf: (done: string, total: string) => `${done} of ${total}`,
    left: (gap: string) => `${gap} left`,
    over: (gap: string) => `${gap} over`,
    noAmount: 'Enter the amount to see each share.',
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
    /** "+ Add a member" and its chips (boards AddExpenseAddPerson, AddExpenseAddMany). */
    addMember: 'Add a member',
    addLabel: 'Add a member:',
    addOne: (name: string) => `+ ${name}`,
    addOneLabel: (name: string) => `Add ${name} to the split`,
    everyone: '+ Everyone',
    everyoneLabel: 'Add everyone to the split',
    allMembers: (n: number) => `All ${n} members…`,
    /** The sheet (board AddExpenseMembers). */
    addTitle: 'Add to the split',
    close: 'Close',
    notIn: (n: number) =>
      n === 1 ? '1 member is not in this split.' : `${n} members are not in this split.`,
    search: 'Search members',
    everyoneNotIn: 'Everyone not in the split',
    splitWithYou: (n: number) => (n === 1 ? 'split with you once' : `split with you ${n} times`),
    oftenFirst: 'Most often split with you first',
    noMatch: 'No member has this name.',
    addPeople: (n: number) => (n === 1 ? 'Add 1 person' : `Add ${n} people`),
    /** "Preset ▾" on the head line (board AddExpenseMore). */
    preset: 'Preset',
    presetMenu: 'Presets',
  },
  /** The Items tab of the split card and the Assign items view of the form (boards
   * AddExpenseItemsNew, EditExpenseItems, ScanManual). */
  items: {
    tab: 'Items',
    empty: 'No items yet. Add each item and tap who had it; tax and tip are shared like the items.',
    add: 'Add item',
    scan: 'Scan the receipt',
    rows: 'Who had what',
    count: (n: number) => (n === 1 ? '1 item' : `${n} items`),
    withExtras: (items: string) => `${items} + share of tax and tip`,
    open: 'Open items',
    allAssigned: 'all assigned',
    notAssigned: (n: number) => `${n} not assigned`,
    extrasShared: 'tax and tip shared',
    footerEmpty: (amount: string) => `${amount} · add items to split it`,
    footerEmptyNoAmount: 'Add items to split it',
    left: (gap: string) => `left to add ${gap}`,
    over: (gap: string) => `over by ${gap}`,
    leftLabel: 'left to add',
    overLabel: 'over by',
    // Assign items (board ScanManual)
    title: 'Assign items',
    choosing: 'Choosing items for',
    you: 'You',
    yours: 'Your items',
    theirs: (name: string) => `${name}’s items`,
    itemsOf: 'Items',
    of: 'of',
    list: (whose: string) => whose,
    toggle: (name: string, price: string, who: string) => `${name}, ${price}, ${who}`,
    nobody: 'no one yet',
    shared: (names: string) => `shared by ${names}`,
    name: 'Item name',
    price: 'Price',
    hint: 'Type the name and price, then tap people to give it to them. A minus price is a discount.',
    done: 'Done',
    summary: 'Items so far',
    // Changing a typed item (board ScanManualEdit)
    editHint:
      'Editing. Tap the name or price of any item to change it; tap the rest of the row to give it to someone.',
    editName: (name: string) => `Change ${name}`,
    editPrice: (name: string) => `Change the price of ${name}`,
    remove: (name: string) => (name === '' ? 'Remove this item' : `Remove ${name}`),
    // Tax, tip, service charge and discount (boards ScanManualTax, ScanManualExtras, ScanManualCharges)
    addExtra: 'Tax, tip or charge',
    extrasMenu: 'Add to the receipt',
    extras: {
      tax: 'Tax',
      tip: 'Tip',
      service: 'Service charge',
      discount: 'Discount',
    },
    extrasNotes: {
      tax: 'another rate, or tax already in the prices',
      tip: '',
      service: 'fixed amount or %',
      discount: 'taken off the whole receipt',
    },
    alreadyAdded: 'already added',
    byValue: 'shared like the items, by item value',
    discountByValue: 'taken off like the items, by item value',
    included: 'included in the prices',
    withRate: (rate: string, rest: string) => `${rate}% · ${rest}`,
    onItems: (rate: string | null, names: string) =>
      rate === null ? `on ${names}` : `${rate}% on ${names}`,
    onNoItems: 'tick the items it applies to',
    serviceEqual: 'split equally',
    serviceTo: (name: string) => `all to ${name}`,
    rate: (label: string) => `${label} rate`,
    amount: (label: string) => `${label} amount`,
    appliesTo: 'Applies to',
    allItems: 'All items',
    someItems: 'Some items',
    taxHint:
      'Type a rate or an amount; the other fills in. Shared by the value of the ticked items.',
    taxHintAll: 'Type a rate or an amount; the other fills in. Shared by the value of the items.',
    splitIt: 'Split it',
    serviceModes: { proportional: 'By item value', equal: 'Equally', member: 'One person' },
    serviceHints: {
      proportional: 'Shared by the value of each person’s items. Clear the amount to remove it.',
      equal: (n: number) =>
        `Equally between the ${n === 1 ? 'person' : `${n} people`} with items. Clear the amount to remove it.`,
      member: (name: string) => `All to ${name}. Clear the amount to remove it.`,
    },
    servicePerson: 'Who pays it',
    extraHint: 'Clear the amount to remove it.',
  },
  settle: {
    summary: 'Records the payment for everyone in the group',
  },
};
