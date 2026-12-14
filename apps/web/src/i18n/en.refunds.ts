/**
 * Strings of refunds linked to an expense (D39): the Refund step, the state of a refunded
 * expense, and the refund entry itself. Plain text only: React escapes every value.
 */
export const refunds = {
  /** Expense actions: opens the Refund step. */
  action: 'Refund',
  /** Small text tag on the expense list row and the detail. */
  tagFull: 'Refunded',
  tagPartial: 'Partly refunded',
  /** "Partly refunded: £20.00 of £60.00". */
  partly: (refunded: string, total: string) => `Partly refunded: ${refunded} of ${total}`,
  full: 'Refunded',
  /** Heading of the linked refunds on the original. */
  listTitle: 'Refunds',
  /** One linked refund: "5 Jan, £20.00, Wine". The note is left out when there is none. */
  row: (date: string, amount: string, note: string | null) =>
    note === null ? `${date}, ${amount}` : `${date}, ${amount}, ${note}`,
  /** On the refund entry: a link back to the original. */
  refundOfLabel: 'Refund of',
  refundOf: (title: string) => `Refund of ${title}`,
  originalDeleted: (title: string) => `${title} (deleted)`,
  /** Why a linked refund has no Edit action. */
  noEdit: 'To change a refund, delete it and refund again.',
  step: {
    title: 'Refund',
    /** "Dinner, £60.00. £40.00 can be refunded." */
    context: (title: string, total: string, left: string) =>
      `${title}, ${total}. ${left} can be refunded.`,
    amount: 'Amount refunded',
    amountHint: 'All that is left by default. Lower it for a partial refund.',
    date: 'Date',
    note: 'Note',
    noteHint: 'Optional',
    backTo: 'Money back to',
    /** One receiver line: "Ana £12.00". */
    receiver: (name: string, amount: string) => `${name} ${amount}`,
    change: 'Change who got it',
    sameAsPaid: 'Back to the payers',
    save: 'Save refund',
    saving: 'Saving',
    failed: 'The refund was not saved. Try again.',
    errors: {
      amount: (left: string) => `Amount: enter a number above 0, at most ${left}.`,
      date: 'Date: enter a valid date.',
      note: (max: number) => `Note: use ${max} characters or fewer.`,
    },
    notRefundable: 'Nothing is left to refund on this expense.',
  },
  /** The edit form of a free-standing refund (no More options any more). */
  formNote: 'Refund: the amount counts as money back.',
  /** The amber note at the top of Edit expense (board EditExpenseRefunded). */
  formRefunded: (amount: string, count: number, date: string) =>
    `${amount} of this expense was refunded (${
      count === 1 ? `1 refund, ${date}` : `${count} refunds, last ${date}`
    }). Lowering the amount below ${amount} is not possible.`,
  /** Delete of an expense with refunds: the refunds go too, in the same step. */
  confirmAlso: (n: number) =>
    n === 1 ? 'Its refund is deleted too.' : `Its ${n} refunds are deleted too.`,
  /** Activity log: a new linked refund. */
  activity: (who: string, title: string) => `${who} recorded a refund of ${title}`,
} as const;
