/** Strings of the receipt assign screen and the open receipt marks on other screens. */
const itemsPhrase = (n: number) => (n === 1 ? '1 item' : `${n} items`);

export const receipt = {
  /** Open receipt marks on the list, the detail, and the home screen. */
  openBadge: 'Open receipt',
  homeNotice: (n: number) =>
    n === 1 ? '1 receipt has items to assign' : `${n} receipts have items to assign`,
  detail: {
    assignButton: 'Assign items',
    itemsHeading: 'Receipt items',
    memberWeight: (name: string, weight: number, total: number) => `${name} ${weight} of ${total}`,
    taxCode: (code: string, rate: string | null) =>
      rate === null ? `Tax code ${code}` : `Tax code ${code}, ${rate}%`,
    coupon: (amount: string) => `Coupon ${amount}`,
    discount: 'Discount',
    tax: 'Tax',
    taxIncluded: 'Tax (in the prices)',
    service: 'Service charge',
    tip: 'Tip',
    totalsOpenHeading: 'Each member total so far',
    notAssigned: 'Not assigned yet',
    receiptTotal: 'Receipt total',
    noOne: 'No one yet',
    openNotice: (n: number) =>
      `Open: ${n === 1 ? '1 item has' : `${n} items have`} no one yet. This receipt does not count in balances yet.`,
    openProblem: 'Open: this receipt does not count in balances yet.',
    countedNotice: 'All items are assigned. This receipt counts.',
  },
  assign: {
    title: 'Assign items',
    back: 'Back to expense',
    offlineHint: 'Your taps save on this device first. They sync when you are online.',
    chooserLabel: 'Choosing items for',
    chooserMember: (name: string, you: boolean) => (you ? `${name}, you` : name),
    modeMine: 'I am choosing my items',
    modeFor: (name: string) => `Choosing items for ${name}`,
    modeHint: 'Tap an item to add or remove the chosen member.',
    noOne: 'No one yet',
    whoNone: 'no one yet',
    tapAdd: (name: string) => `Tap to add ${name}`,
    tapRemove: (name: string) => `Tap to remove ${name}`,
    lineLabel: (item: string, price: string, who: string) => `${item}, ${price}, ${who}`,
    quantityOf: (n: number) => `x${n}`,
    /** Small text under a price: the tax part of what the taker pays. */
    taxPart: (tax: string, code: string | null) =>
      code === null ? `incl. ${tax} tax` : `incl. ${tax} tax (${code})`,
    noTax: (code: string) => `no tax (${code})`,
    couponNote: (listPrice: string, coupon: string) => `${listPrice}, coupon -${coupon}`,
    partNet: 'Net',
    sharesButton: (item: string) => `Set shares for ${item}`,
    sharesGroup: (item: string) => `Shares of ${item}`,
    sharesHint: 'A member with 2 shares pays twice as much of this item as a member with 1.',
    fewer: (name: string, item: string) => `Fewer shares for ${name} on ${item}`,
    more: (name: string, item: string) => `More shares for ${name} on ${item}`,
    shareValue: (name: string, weight: number, total: number) =>
      weight === 0 ? `${name} is not on this item` : `${name} has ${weight} of ${total}`,
    shareShort: (weight: number, total: number) =>
      weight === 0 ? 'none' : `${weight} of ${total}`,
    extrasHeading: 'Extras, shared in proportion to the items',
    extrasHeadingFee: 'Extras. Discount, tax, and tip are shared in proportion to the items.',
    feeHint: 'To change how the service charge is split, edit the expense.',
    totalsHeading: 'Each member total',
    partService: 'Service',
    discount: 'Discount',
    tax: 'Tax',
    taxIncluded: 'Tax (in the prices)',
    taxGroup: (code: string, rate: string | null, included: boolean) =>
      `Tax ${code}${rate === null ? '' : `, ${rate}%`}${included ? ' (in the prices)' : ''}`,
    taxUntyped: 'Tax with no code',
    service: 'Service charge',
    tip: 'Tip',
    open: (n: number) =>
      `Open: ${itemsPhrase(n)} ${n === 1 ? 'has' : 'have'} no one yet. This receipt does not count in balances yet.`,
    openSubtotal:
      'Open: a member has only discount lines. Give them an item. This receipt does not count in balances yet.',
    openProblem: 'This receipt does not count in balances yet. Edit the receipt to fix it.',
    counted: 'All items are assigned. This receipt counts.',
    unassignedAmount: (count: number, amount: string) =>
      `${itemsPhrase(count)} with no one yet, ${amount}`,
    splitRest: 'Split the rest among everyone',
    /** "4 of 7 items assigned"; the bar adds "3 to go." while items have no one. */
    progress: (done: number, total: number) => `${done} of ${itemsPhrase(total)} assigned`,
    splitRestChoose: 'Split the rest among some members',
    splitRestGroup: 'Split the rest among',
    splitRestNone: 'Every item has someone.',
    splitRestMemberNeeded: 'Choose at least one member.',
    splitDone: (items: number, members: number) =>
      `${itemsPhrase(items)} split among ${members === 1 ? '1 member' : `${members} members`}.`,
    clearMine: 'Clear my items',
    clearFor: (name: string) => `Clear ${name}'s items`,
    clearNone: 'Nothing to clear.',
    clearDone: (name: string, n: number) => `${name} was removed from ${itemsPhrase(n)}.`,
    tapFailed: 'A tap could not be saved. Check the list and tap again.',
    tooLarge:
      'This receipt has too many shares already. Your tap was not saved. Remove a member from some items first.',
    deletedTitle: 'This expense was deleted',
    deletedBody: 'It was deleted on another device. Your taps are off for this receipt.',
    editedNotice:
      'This receipt was changed on another device. The items below are the new version.',
    notItemTitle: 'This expense is not split by item',
    notItemBody: 'It was changed to another split method. There is nothing to assign.',
    notItemLink: 'Open the expense',
    notFoundBody: 'This receipt is not in the group.',
    loading: 'Loading the receipt',
  },
} as const;
