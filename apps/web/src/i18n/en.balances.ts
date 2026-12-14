/** Strings for the balances and settle up screens. Merged into `en` as `balances`. */

const home = {
  // Board Main: the hero greets the member and says where they stand.
  meta: (people: number, currency: string, since: string) =>
    `${people === 1 ? '1 person' : `${people} people`} · ${currency} · ${since}`,
  metaSince: (date: string) => `since ${date}`,
  greeting: 'Hi, ',
  heroOwes: 'you owe the group',
  heroOwed: 'the group owes you',
  heroSquare: 'you are square',
  heroAllSquare: 'you’re all square',
  heroEmpty: 'no expenses yet',
  shareGroupLink: 'Share group link',
  // The card of your transfers (boards Main, BalancesOwed, BalancesSquare).
  yourTransfers: 'Your transfers',
  youPay: (n: number) => (n === 1 ? 'You pay · 1 transfer' : `You pay · ${n} transfers`),
  youGet: (n: number) => (n === 1 ? 'You get · 1 transfer' : `You get · ${n} transfers`),
  nothingForYou: 'Nothing for you to pay',
  routeFromYou: (to: string) => `You → ${to}`,
  routeToYou: (from: string) => `${from} → You`,
  payLabel: (to: string, amount: string) => `Pay ${to} ${amount}`,
  receiveLabel: (amount: string, from: string) => `Mark ${amount} from ${from} as received`,
  others: (from: string, to: string, amount: string) => `Others: ${from} → ${to} ${amount}`,
  othersMore: (n: number) => `and ${n} more · see all in Settle up`,
  // Board Settled.
  nothingToSettle: 'Nothing to settle',
  everyoneEven: 'Everyone is even.',
  lastPayment: (from: string, to: string, amount: string, date: string) =>
    `Last payment: ${from} → ${to}, ${amount} on ${date}.`,
  // Board NewGroup.
  inviteTitle: 'Invite the others',
  inviteBody: 'Anyone with the link can join from their browser. No account needed.',
  copyLinkLabel: (link: string) => `Copy group link, ${link}`,
  copyHint: 'Tap the link to copy it',
  shareMessage: (group: string) => `Join ${group} on Balance`,
  shareFailed: 'Could not share the link. Open More to copy it.',
  isOwed: 'is owed',
  owes: 'owes',
  settled: 'settled',
  transferText: (from: string, to: string) => `${from} pays ${to}`,
  greedyNote: (limit: number) =>
    `This group has more than ${limit} members with a balance. The transfers are good but not always the fewest.`,
  latest: (title: string, amount: string, payer: string) => `Latest: ${title} ${amount} (${payer})`,
  latestPayer: (payer: string, more: number) => `${payer} +${more}`,
  showAll: (n: number) => `Show all ${n}`,
  showFewer: 'Show fewer',
  allPayments: (n: number) => `All payments (${n})`,
  paymentsBack: 'Back to payments',
  paymentMissing: 'This payment no longer exists.',
  openPayment: (line: string) => `Open ${line}`,
  loading: 'Loading balances',
  noPayments: 'No payments yet.',
  paymentLine: (from: string, to: string, amount: string) => `${from} paid ${to} ${amount}`,
  editLabel: (line: string) => `Edit ${line}`,
  deleteLabel: (line: string) => `Delete ${line}`,
  deleteTitle: 'Delete this payment?',
  deleteBody: 'Balances change. The change stays in the activity log.',
  deleteConfirm: 'Yes, delete',
} as const;

/** Settle up screen. */
const settle = {
  settledTitle: 'Everyone is settled',
  settledBody: 'There is nothing left to pay.',
  viewPayments: 'View payments',
  noOthers: 'You are the only member. Add another member to settle up.',
  chooseTitle: 'Who pays whom',
  payer: 'Payer',
  receiver: 'Receiver',
  pays: (from: string, to: string) => `${from} pays ${to}`,
  suggested: (amount: string) => `Suggested transfer: ${amount}`,
  amountLabel: 'Amount to pay',
  amountEdit: 'edit',
  amountErrorPrecision: (decimals: number) =>
    decimals === 0
      ? 'Amount: use whole numbers only.'
      : `Amount: use at most ${decimals} decimal places.`,
  amountErrorTooLarge: 'Amount: this number is too large.',
  sameMember: 'Choose two different members.',
  previewTitle: 'After this payment',
  remaining: (n: number) =>
    n === 0 ? 'Transfers left: none' : n === 1 ? 'Transfers left: 1' : `Transfers left: ${n}`,
  saveFailed: 'The payment was not saved. Your amount stays here. Try again.',
  // Boards SettleUp, SettleUpPartial, SettleUpPick
  paysWord: 'pays',
  changeHint: 'Change it for a part payment.',
  partOf: 'Part payment of',
  payAll: 'pay it all',
  position: (index: number, count: number) => `${index} of ${count}`,
  positionLabel: (position: string) => `Choose a payment, now ${position}`,
  transfersLeft: (n: number) =>
    n === 0 ? 'No transfers left' : n === 1 ? '1 transfer left' : `${n} transfers left`,
  arrow: (from: string, to: string) => `${from} \u2192 ${to}`,
  restOfThis: 'rest of this one',
  // Boards SettleUpSettled .. SettleUpNoAmount (B1-B7)
  lastPayment: 'Last payment',
  lastPaymentLine: (from: string, to: string, date: string) => `${from} \u2192 ${to} · ${date}`,
  overToPill: (name: string, owed: string, more: string) =>
    `${name} is owed ${owed}. This is ${more} more.`,
  overToZeroPill: (name: string, more: string) => `${name} is owed nothing. This is ${more} more.`,
  overFromPill: (name: string, owes: string, more: string) =>
    `${name} owes ${owes}. This is ${more} more.`,
  overFromZeroPill: (name: string, more: string) => `${name} owes nothing. This is ${more} more.`,
  overSheetTitle: 'Pay more than owed?',
  overSheetClose: 'Close, change the amount',
  overSheetTo: (name: string, owed: string, after: string) =>
    `${name} is owed ${owed}. After this, ${name} owes ${after} to the group.`,
  overSheetFrom: (name: string, owes: string, after: string) =>
    `${name} owes ${owes}. After this, the group owes ${name} ${after}.`,
  overSheetYes: (amount: string) => `Yes, record ${amount}`,
  previewNeedsAmount: 'Enter an amount to see the balances after it.',
  previewNeedsRate: 'Enter the rate to see the balances after it.',
  before: (amount: string) => `before ${amount}`,
  pickTitle: 'Choose a payment',
  pickSuggested: 'Suggested · fewest transfers',
  youPay: 'you pay',
  paysYou: 'pays you',
  pickOther: 'Or record another payment',
  from: 'From',
  to: 'To',
  pickOtherHint:
    'Any member can pay any member. You set the amount on the next screen, so it can be part of what they owe.',
  pickWith: 'With the payment',
  addPhoto: 'Add a photo',
  addPhotoHint: 'A receipt or bank screenshot',
  otherCurrency: 'Paid in another currency',
  otherCurrencyHint: 'The rate shows under the amount',
  usePayment: 'Use this payment',
} as const;

export const balances = { ...home, settle } as const;
