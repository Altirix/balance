/** Strings for sync notices (unit M1-12). Merged into `en` as `syncNotices`. */
export const syncNotices = {
  label: 'Sync notices',
  someone: 'Someone',
  anEntry: 'an entry',
  aPayment: 'a payment',
  /** This device made the conflicting change; it is the version shown (05 User flows 3l). */
  ownWins: (other: string, title: string) =>
    `${other} also changed ${title}. Your version is now shown.`,
  /** Another device changed an entry after this device did. */
  theirsAfterYou: (author: string, title: string) =>
    `${author} changed ${title} after you. Their version is now shown.`,
  /** Two other devices changed the same entry. */
  otherConflict: (author: string, title: string) =>
    `${author} changed ${title} at the same time as another change. Their version is now shown.`,
  conflictHint: 'No data is lost. Both versions stay in the activity log.',
  ok: 'OK',
  rejected: (title: string) => `${title} was not saved. The server did not accept this change.`,
  rejectedTooLarge: (title: string) => `${title} was not saved. It is too large for the server.`,
  rejectedData: (title: string) =>
    `${title} was not saved. The server cannot store a value in it. Check the text and try again.`,
  discard: 'Discard',
  discardLabel: (title: string) => `Discard the change to ${title}`,
  quotaFull: 'This group is full. New changes stay on this device and are not sent.',
  instanceFull:
    'The server is full. Your changes stay on this device. Balance will try again later.',
  clockAhead: 'The clock on this device looks wrong.',
  clockAheadHint: 'Check the date and time in your device settings.',
  linkInvalid: 'This link does not work any more. Ask a member for a new group link.',
} as const;
