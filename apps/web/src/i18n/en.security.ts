import { MAX_PIN_LENGTH, MIN_PIN_LENGTH } from '@balance/schema';

/**
 * Strings for the group PIN, link rotation, and leaving a group. Merged into `en` as
 * `security`. Honest wording: a PIN is a guard, not encryption.
 */
export const security = {
  pin: {
    about:
      'A PIN is an extra check. A new device must enter it before it can open the group. ' +
      'The PIN does not encrypt your data. Anyone with the link and the PIN can open the group.',
    aboutSet:
      'This group has a PIN. A new device must enter it before it can open the group. ' +
      'The PIN does not encrypt your data.',
    aboutRemove: 'Removing the PIN means the link alone opens the group again.',
    stateUnknown: 'Connect to the internet to see the PIN setting.',
    format: `Use ${MIN_PIN_LENGTH} to ${MAX_PIN_LENGTH} digits.`,
    current: 'Current PIN',
    new: 'New PIN',
    again: 'Type it again',
    digits: `${MIN_PIN_LENGTH} to ${MAX_PIN_LENGTH} digits`,
    setHeading: 'Set a PIN',
    set: 'Set PIN',
    change: 'Change PIN',
    remove: 'Remove PIN',
    errorFormat: `Use ${MIN_PIN_LENGTH} to ${MAX_PIN_LENGTH} digits, with no letters or spaces.`,
    errorMatch: 'The two PINs are not the same.',
    errorIncorrect: 'That PIN is not right. Try again.',
    errorTooMany: 'Too many wrong PINs. Wait a few minutes and try again.',
    errorUnreachable: 'No signal, or the server is busy. Try again.',
    errorLink: 'This link no longer works. Ask a member for the new link.',
    errorNeedsPin: 'Enter the group PIN on this device first.',
    errorFailed: 'That did not work. Try again.',
    doneSet: 'PIN set. Other devices must enter it the next time they connect.',
    doneChanged: 'PIN changed. Other devices must enter the new PIN.',
    doneRemoved: 'PIN removed. The link alone opens the group again.',
  },
  unlock: {
    title: 'Enter the group PIN',
    body: 'This group has a PIN. Enter it to open the group on this device.',
    again: 'The group PIN changed. Enter the new PIN to keep syncing.',
    submit: 'Open group',
    checking: 'Checking',
    noAccount: 'Only this device remembers that you entered the PIN.',
    banner: 'The group PIN changed. Enter it to keep syncing. Your changes stay on this device.',
    bannerAction: 'Enter PIN',
  },
  link: {
    title: 'Group link',
    scanTitle: 'Scan to join',
    qrLabel: 'QR code of the group link',
    getNew: 'Get a new link',
    rotateAbout:
      'Get a new link if the link reached someone who should not have it. The old link stops ' +
      'working at once on every device. Members must open the new link.',
    rotateWithPin: 'Because the group has a PIN, members must also enter the PIN again.',
    confirmTitle: 'Get a new link?',
    confirm: 'Yes, get a new link',
    working: 'Making a new link',
    done: 'New link ready. The old link no longer works. Share this link with members only.',
    newLinkLabel: 'New group link',
    copy: 'Copy new group link',
    copyFailed: 'Could not copy. Select the link and copy it by hand.',
    errorUnreachable: 'No signal, or the server is busy. Try again.',
  },
  paste: {
    label: 'Paste the new link',
    hint: 'Your changes on this device stay and sync after you open the new link.',
    errorInvalid: 'This is not a group link. Copy the whole link and try again.',
    errorOtherGroup: 'This link is for another group. Open it in the browser instead.',
  },
  leave: {
    title: 'Leave group on this device',
    about:
      'This removes the group, its link, and its data from this device only. The group stays ' +
      'on the server for the other members. You can join again with the link.',
    confirmTitle: 'Leave the group on this device?',
    confirmSynced: 'All your changes are on the server.',
    confirmUnsynced: (n: number) =>
      n === 1
        ? '1 change on this device is not sent yet. It will be lost.'
        : `${n} changes on this device are not sent yet. They will be lost.`,
    confirm: 'Leave and remove data',
    errorFailed: 'Could not remove the data. Try again.',
  },
} as const;
