/** Strings for payment details and the Pay screen (F11). Merged into `en` as `pay`. */

const providers = {
  monzo: 'Monzo',
  revolut: 'Revolut',
  paypal: 'PayPal',
  venmo: 'Venmo',
  uk_bank: 'UK bank transfer',
  iban: 'IBAN',
  bank: 'Bank details',
} as const;

/** The Pay screen. */
const screen = {
  title: 'Pay',
  noTransfer: 'There is nothing to pay between these members.',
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
  copyIban: 'Copy IBAN',
  copyDetails: 'Copy bank details',
  copyEpc: 'Copy SEPA QR text',
  copied: 'Copied.',
  tapToCopy: 'Tap to copy.',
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
  promptTitle: 'Mark as paid?',
  promptHint: 'Change the amount if you paid less. The rest stays as a smaller transfer.',
  paidLabel: 'Amount paid',
  yes: 'Yes, mark as paid',
  notYet: 'Not yet',
  overTitle: 'This payment is more than the balance. Record it anyway?',
  overYes: 'Yes, record it',
} as const;

export const pay = {
  providers,
  screen,
} as const;
