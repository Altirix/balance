/**
 * Strings of the public demo group (D36). Plain text only: React escapes every value. The reasons
 * are short: they replace an action that the demo group does not offer.
 */
export const demo = {
  landing: {
    open: 'Try the demo',
    hint: 'A public sample group. Anyone can see and change it.',
    opening: 'Opening the demo…',
    failed: 'The demo could not be opened. Try again later.',
  },
  notice: {
    label: 'Public demo group',
    body: (hours: number, at: string) =>
      `This is a public demo. Anyone can see and change it. It resets every ${hours} hours. ` +
      `Next reset: ${at}.`,
  },
  reset: {
    title: 'The demo was reset',
    body:
      'The demo group starts again from fresh sample data every few hours, so the changes made ' +
      'in it are gone. Open the demo again from the start page.',
  },
  refused: {
    photos: 'The demo group takes no photos.',
    pictures: 'The demo group keeps no receipt pictures. Reading on this device still works.',
    serverReader: 'The demo group reads receipts on this device only.',
    security: 'The demo group has no PIN, and its link cannot be changed.',
    delete: 'The demo group cannot be deleted. It resets by itself.',
    import: 'The demo group takes no imports. Create your own group to import.',
    restore: 'The demo group takes no backups. Restore yours into your own group.',
    paymentDetails: 'The demo group takes no payment details.',
  },
} as const;
