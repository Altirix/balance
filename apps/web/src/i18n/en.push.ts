/** Notifications on this device, and reminders to pay (D61). */
export const push = {
  kinds: {
    expenses: { label: 'Expenses and comments', sub: 'When you share or paid them' },
    payments: { label: 'Payments', sub: 'When someone records one with you' },
    reminders: { label: 'Reminders to pay', sub: 'When you owe someone' },
  },
  group: {
    heading: 'For everyone in the group',
    label: 'Weekly reminders',
    sub: 'For whoever owes, if they take reminders',
  },
  install:
    'On an iPhone or iPad, notifications work once Balance is on the Home Screen. Tap Share, then Add to Home Screen, and open Balance from there.',
  blocked: 'Notifications are blocked for Balance. Allow them in the settings of your browser.',
  none: 'This browser cannot show notifications.',
  failed: 'This was not saved. Check your connection and try again.',
  remind: {
    title: (name: string) => `Remind ${name}`,
    owes: (name: string) => `${name} owes you`,
    noDevice: (name: string) =>
      `${name} has not turned on reminders in Balance. You can send a message instead.`,
    send: 'Send notification',
    share: 'Share a message',
    message: (amount: string, group: string, link: string) =>
      `A reminder from Balance: you owe me ${amount} in ${group}. ${link}`,
    sent: (name: string) => `${name} gets a notification.`,
    recent: (name: string) => `${name} already got a reminder in the last day.`,
    copied: 'Message copied.',
    failed: 'The reminder was not sent. Check your connection and try again.',
  },
};
