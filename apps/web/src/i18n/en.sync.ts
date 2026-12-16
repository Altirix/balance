/** Strings for sync notices. Merged into `en` as `syncNotices`. */
export const syncNotices = {
  label: 'Sync notices',
  someone: 'Someone',
  anEntry: 'an entry',
  aPayment: 'a payment',
  /** This device edited an expense that another device had deleted first. */
  editedDeleted: (deleter: string, title: string) =>
    `${deleter} deleted ${title} before your change arrived. Your change is saved, but ${title} stays deleted.`,
  // Boards ExpenseDetailConflict, ExpenseDetailConflictBoth (B15, B16).
  /** The entry named on its own page, in place of its title. */
  thisEntry: 'this',
  lostTitle: (author: string, title: string) => `${author} changed ${title} after you`,
  wonTitle: (other: string, title: string) => `${other} also changed ${title}`,
  lostBody: 'Their version is now shown. No data is lost: both versions stay in Activity.',
  wonBody: 'Your version is now shown. No data is lost: both versions stay in Activity.',
  sheetTitle: 'Both versions',
  sheetLead: (title: string) => `${title} · changed on two devices`,
  colNowBy: (name: string) => `Shown now · ${name}`,
  you: 'you',
  keepShown: 'Keep shown',
  useMine: 'Use mine',
  useMineLabel: (title: string) => `Use my version of ${title}`,
  close: 'Close',
  versionsCaption: (title: string) => `Both versions of ${title}`,
  colField: 'What',
  colYours: 'Yours',
  colOther: 'Theirs',
  seeBoth: 'See both versions',
  restoreDeleted: 'Restore with my change',
  restoreDeletedLabel: (title: string) => `Restore ${title} with my change`,
  okLabel: (title: string) => `OK, close the notice about ${title}`,
  moreConflicts: (n: number) =>
    n === 1
      ? '1 more entry was changed on two devices.'
      : `${n} more entries were changed on two devices.`,
  dismissAll: 'Close all conflict notices',
  openActivity: 'Open the activity log',
  rejectedDeleted: (title: string) =>
    `${title} was deleted on another device. Your change was not saved.`,
  ok: 'OK',
  rejected: (title: string) => `${title} was not saved. The server did not accept this change.`,
  rejectedTooLarge: (title: string) => `${title} was not saved. It is too large for the server.`,
  rejectedData: (title: string) =>
    `${title} was not saved. The server cannot store a value in it. Check the text and try again.`,
  rejectedRate: (title: string) =>
    `${title} was not saved. The rate for this date is not ready on the server. Try again later, or enter your own rate.`,
  rejectedLocked: (title: string) =>
    `${title} was not saved. This member is linked to an account, so only that person can change it.`,
  accountRequired:
    'Your member is linked to an account. Sign in on this device to send your changes.',
  accountRequiredAction: 'Sign in',
  discard: 'Discard',
  discardLabel: (title: string) => `Discard the change to ${title}`,
  quotaFull: 'This group is full. New changes stay on this device and are not sent.',
  instanceFull:
    'The server is full. Your changes stay on this device. Balance will try again later.',
  clockAhead: 'The clock on this device looks wrong.',
  clockAheadHint: 'Check the date and time in your device settings.',
  linkInvalid: 'This link no longer works. Ask a member for the new link.',
} as const;
