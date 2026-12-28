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
    /** In an item that is open: the name as the receipt has it, to copy. */
    onReceipt: 'On the receipt',
    whoHadIt: 'Who had it',
    memberWeight: (name: string, weight: number, total: number) => `${name} ${weight} of ${total}`,
    taxCode: (code: string, rate: string | null) =>
      rate === null ? `Tax code ${code}` : `Tax ${code} ${rate}%`,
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
    allAssigned: 'All assigned',
  },
  assign: {
    title: 'Assign items',
    back: 'Back to expense',
    /** Over the buttons while items have no one. */
    left: (n: number) => `${itemsPhrase(n)} left. Not in balances yet.`,
    partNet: 'Net',
    totalsHeading: 'Each member total',
    partService: 'Service',
    openSubtotal:
      'Open: a member has only discount lines. Give them an item. This receipt does not count in balances yet.',
    openProblem: 'This receipt does not count in balances yet. Edit the receipt to fix it.',
    unassignedAmount: (count: number, amount: string) =>
      `${itemsPhrase(count)} with no one yet, ${amount}`,
    splitRest: 'Split the rest among everyone',
    restMine: 'Give me the rest',
    restFor: (name: string) => `Give ${name} the rest`,
    restSeveral: (n: number) => `Split the rest among the ${n} chosen`,
    splitDone: (items: number, members: number) =>
      `${itemsPhrase(items)} split among ${members === 1 ? '1 member' : `${members} members`}.`,
    clearMine: 'Clear my items',
    clearFor: (name: string) => `Clear ${name}'s items`,
    clearSeveral: (n: number) => `Clear ${n} people's items`,
    clearDone: (name: string, n: number) => `${name} was removed from ${itemsPhrase(n)}.`,
    clearSeveralDone: (people: number, n: number) =>
      `${people} people were removed from ${itemsPhrase(n)}.`,
    tapFailed: 'A tap could not be saved. Check the list and tap again.',
    editFailed: 'The change was not saved. Use Edit on the expense.',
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
