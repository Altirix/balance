/** Strings of the member screen (D46): one member's balance and what you share. */
export const member = {
  back: 'Back to balances',
  notFound: 'This member is not in the group.',
  since: (date: string) => `Member since ${date}`,
  isOwed: 'is owed overall',
  owes: 'owes overall',
  settled: 'is settled up',
  youAreOwed: 'you are owed overall',
  youOwe: 'you owe overall',
  youAreSettled: 'you are settled up',
  /** Button text: "Pay Ines €188.01". The words "Pay Ines" start its name. */
  pay: (name: string, amount: string) => `Pay ${name} ${amount}`,
  transfersTitle: 'In the fewest transfers',
  /** The transfer card (board Person): "You pay Ines €188.01", the amount in bold. */
  youPay: (name: string) => `You pay ${name}`,
  /** Board PersonPaysYou: "Jonas pays you €40.00", then a hint to record it. */
  paysYou: (name: string) => `${name} pays you`,
  paysYouLabel: (name: string, amount: string) => `${name} pays you ${amount}, record it`,
  recordHint: 'Got it? Record the payment.',
  /** Board PersonSeveral: "Transfers with Tiago · 2", the others' lines muted. */
  transfersWith: (name: string) => `Transfers with ${name}`,
  transfersWithCount: (name: string, n: number) => `Transfers with ${name} · ${n}`,
  notYours: (from: string, to: string, amount: string) =>
    `${from} → ${to} ${amount} · not yours to pay`,
  noTransfers: 'No transfers to make.',
  sharedTitle: (name: string, n: number) => `Shared with ${name} · ${n}`,
  noShared: (name: string) => `No expenses moved money between you and ${name}.`,
  /** Second line of a shared expense: "Ines paid €72.00 · 8 Jun". */
  paidLine: (payer: string, amount: string, date: string) => `${payer} paid ${amount} · ${date}`,
  you: 'you',
  note: 'Amounts show what each expense moved between you. Transfers are worked out for the whole group, so they can differ.',
} as const;
