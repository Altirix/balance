/** Strings for payment details and the Pay screen (F11). Merged into `en` as `pay`. */

const providers = {
  monzo: 'Monzo',
  revolut: 'Revolut',
  paypal: 'PayPal',
  venmo: 'Venmo',
  iban: 'IBAN',
  bank: 'Bank details',
} as const;

/** The section of the member screen where a member saves payment details. */
const handles = {
  heading: 'Payment details',
  hint: 'Other members use these to pay this member. Everyone in the group can see them. Leave a field empty to remove it.',
  fields: {
    monzo: 'Monzo.me name',
    revolut: 'Revolut.me tag',
    paypal: 'PayPal.me name',
    venmo: 'Venmo username',
    iban: 'IBAN',
    bank: 'Other bank details',
  },
  examples: {
    monzo: 'Example: anna-lee',
    revolut: 'Example: annalee',
    paypal: 'Example: AnnaLee',
    venmo: 'Example: anna-lee. Venmo takes US dollars only.',
    iban: 'Example: GB29 NWBK 6016 1331 9268 19',
    bank: 'Example: Sort code 12-34-56, account 12345678',
  },
  errors: {
    empty: 'Enter a value or leave the field empty.',
    too_long: (max: number) => `Use at most ${max} characters.`,
    invalid: 'This is not a valid value. Enter the name only, not a link.',
    iban: 'This IBAN is not valid. Check the digits.',
  },
  /** Shown when a member edits the details of another member (security review T2). */
  otherWarning: (name: string) => `You are changing the payment details of ${name}.`,
  otherHint: 'Money is sent to these details. Only change them if this member asked you to.',
  otherQuestion: (name: string) => `Save these changes to the payment details of ${name}?`,
  otherConfirm: 'Yes, change them',
  otherCancel: 'Cancel',
  save: 'Save payment details',
  saved: 'Payment details saved.',
  noneLocked: 'No payment details yet.',
  saveFailed: 'The details were not saved. Try again.',
  none: 'No payment details yet.',
} as const;

/** The Pay screen. */
const screen = {
  title: 'Pay',
  back: 'Back to balances',
  loading: 'Loading',
  noTransfer: 'There is nothing to pay between these members.',
  pays: (from: string, to: string) => `${from} pays ${to}`,
  suggested: (amount: string) => `Suggested transfer: ${amount}`,
  amountLabel: 'Amount to send',
  amountHint: 'Edit the amount to pay part of it.',
  waysTitle: (name: string) => `Pay ${name} with`,
  noHandles: (name: string) =>
    `${name} has not saved payment details. Pay in another way, then mark it as paid.`,
  handlesChangedLabel: 'Check first.',
  handlesChanged: (author: string, date: string, payee: string) =>
    `Payment details changed by ${author} on ${date}. Check them with ${payee} before you pay.`,
  handlesChangedUnknown: 'a member',
  handlesLastChanged: (author: string, date: string) =>
    `Payment details last changed by ${author} on ${date}.`,
  open: (provider: string) => `Pay with ${provider}`,
  openHint: (provider: string) => `Opens ${provider} in a new tab.`,
  copy: 'Copy',
  copyIban: 'Copy IBAN',
  copyDetails: 'Copy bank details',
  copyEpc: 'Copy SEPA QR text',
  copied: 'Copied.',
  copyFailed: 'Could not copy. Select the text and copy it.',
  epcHint: 'The SEPA QR text works in banking apps that scan a payment code.',
  refusal: {
    currency_not_supported: (provider: string, currency: string) =>
      `${provider} cannot take ${currency}. Change the currency or use another way.`,
    handle_invalid: (provider: string) =>
      `The ${provider} detail is not valid. Ask the member to save it again.`,
    currency_unknown: 'This currency is not known.',
    amount_invalid: 'Enter an amount above 0 to get the payment links.',
  },
  /** Note in the link. It never names the group or a member. */
  linkNote: 'Settling up',
  afterOpen: 'Come back here after you pay. The app will ask if you want to mark it as paid.',
  markPaid: 'Mark as paid',
  promptTitle: 'Mark as paid?',
  promptHint: 'Change the amount if you paid less. The rest stays as a smaller transfer.',
  paidLabel: 'Amount paid',
  yes: 'Yes, mark as paid',
  notYet: 'Not yet',
  overTitle: 'This payment is more than the balance. Record it anyway?',
  overYes: 'Yes, record it',
  saveFailed: 'The payment was not saved. Your amount stays here. Try again.',
} as const;

export const pay = {
  providers,
  handles,
  screen,
} as const;
