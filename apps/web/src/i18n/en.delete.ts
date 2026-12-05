/**
 * Strings of group delete (D27) and of the inactive group warning (O3). Plain text only: React
 * escapes every value.
 */
export const groupDelete = {
  section: {
    title: 'Delete group',
    about:
      'This deletes the group for every member: all expenses, payments, photos, and the history. ' +
      'It cannot be undone. Other devices remove the group the next time they connect.',
    exportFirst: 'Export the data first',
    action: 'Delete group',
  },
  confirm: {
    title: 'Delete this group for everyone?',
    body: (name: string) => `Type the group name "${name}" to confirm.`,
    label: 'Group name',
    unsynced: (n: number) =>
      n === 1
        ? '1 change on this device is not sent yet. It will be lost.'
        : `${n} changes on this device are not sent yet. They will be lost.`,
    submit: 'Delete for everyone',
    cancel: 'Cancel',
    busy: 'Deleting…',
  },
  errors: {
    mismatch: 'The name does not match the group name.',
    offline: 'No connection. Deleting a group needs a connection.',
    access: 'This device cannot delete the group now. Check the link or enter the PIN.',
    busy: 'Too many tries. Wait a while and try again.',
    failed: 'The group could not be deleted. Try again.',
  },
  deleted: {
    title: 'This group was deleted',
    body:
      'A member deleted the group, or it was deleted after a long time with no new entries. ' +
      'Its data is gone from the server and from this device.',
    home: 'OK',
  },
  retention: {
    label: 'Group will be deleted',
    body: (date: string) => `This group will be deleted on ${date} unless someone adds an entry.`,
    keep: 'Keep group',
    keeping: 'Keeping…',
    kept: 'The group is kept.',
    failed: 'Could not keep the group. Try again when online.',
  },
} as const;
